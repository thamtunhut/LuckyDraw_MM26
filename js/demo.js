/*
 * OFFLINE station of v3 ("Vòng quay Challenger") – the backup plan if the LAN server fails.
 * Every machine runs on its own: no server, no network, no database.
 *
 * Loaded right after common.js and before station-v3.js. It swaps the network layer
 * (window.LW.api / window.LW.stream) for an in-browser stand-in of the server, so the
 * unchanged station-v3.js runs exactly as on the event machines.
 *
 * - This machine's stock and every draw are kept in the browser (localStorage), so they
 *   survive reloads, closing Chrome and restarts – until "Xóa dữ liệu" is pressed.
 * - The draw is saved BEFORE the reveal starts; a reload mid-reveal resumes it.
 * - Odds follow the server: chance of a combo = its remaining stock / total remaining.
 *   Random numbers come from crypto.getRandomValues. Nobody can pick the result.
 * - Operator menu (gear, top-right): set this machine's stock, download the history (CSV),
 *   clear the data.
 * Built into demo/ by tools/build_demo.mjs.
 */
(function () {
  'use strict';

  const LW = window.LW;
  const KEY = 'lw-offline-v1';
  const RING = ['ionic-spark', 'kda', 'true-damage'];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (s, el = document) => el.querySelector(s);

  /* ------------------------------------------------------------ */
  /* Storage                                                       */
  /* ------------------------------------------------------------ */

  function blank() {
    return {
      v: 1,
      configured: false,
      station: { id: 'offline', name: 'Máy dự phòng' },
      combos: RING.map((id) => ({ id, name: LW.COMBOS[id].name, remaining: 0 })),
      draws: [],
      seq: 0,
    };
  }

  /** always read fresh, so two tabs on the same machine never overwrite each other's draws */
  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return blank();
      const st = JSON.parse(raw);
      const base = blank();
      st.station = st.station || base.station;
      st.draws = Array.isArray(st.draws) ? st.draws : [];
      st.seq = st.seq || 0;
      // keep the three combos in play, in ring order, even if the stored list differs
      st.combos = base.combos.map((c) => {
        const old = (st.combos || []).find((x) => x.id === c.id);
        return { ...c, remaining: old ? Math.max(0, Math.floor(old.remaining) || 0) : 0 };
      });
      return st;
    } catch (_) {
      return blank();
    }
  }

  function save(st) {
    try {
      localStorage.setItem(KEY, JSON.stringify(st));
    } catch (e) {
      const err = new Error('Không lưu được dữ liệu trên trình duyệt này (bộ nhớ đầy hoặc đang ở chế độ ẩn danh).');
      err.code = 'STORAGE';
      throw err;
    }
  }

  const pendingOf = (st) => st.draws.find((d) => d.status === 'pending') || null;

  function snapshot(st = load()) {
    const pend = pendingOf(st);
    return {
      station: { ...st.station },
      paused: false,
      combos: st.combos.map((c) => ({ id: c.id, name: c.name, remaining: c.remaining, available: c.remaining > 0 })),
      totalRemaining: st.combos.reduce((a, c) => a + c.remaining, 0),
      pending: pend ? { ...pend } : null,
      serverTime: Date.now(),
    };
  }

  /* ------------------------------------------------------------ */
  /* In-browser "server"                                           */
  /* ------------------------------------------------------------ */

  const listeners = new Set();
  function push() {
    const snap = snapshot();
    listeners.forEach((h) => h.state && h.state(snap));
  }
  // another tab of this machine changed the data
  window.addEventListener('storage', (e) => e.key === KEY && push());

  function fail(status, code, message, data) {
    const err = new Error(message);
    err.status = status;
    err.code = code;
    err.data = data || {};
    return err;
  }

  /** unbiased random integer in [0, n) */
  function randInt(n) {
    const lim = Math.floor(0x100000000 / n) * n;
    const buf = new Uint32Array(1);
    do crypto.getRandomValues(buf);
    while (buf[0] >= lim);
    return buf[0] % n;
  }

  /** chance of a combo = its remaining stock / total remaining (same rule as the server) */
  function pick(st) {
    const pool = st.combos.filter((c) => c.remaining > 0);
    const total = pool.reduce((a, c) => a + c.remaining, 0);
    if (!total) return null;
    let r = randInt(total);
    for (const c of pool) {
      if (r < c.remaining) return c;
      r -= c.remaining;
    }
    return pool[pool.length - 1];
  }

  const hexId = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, '0')).join('');

  async function api(path) {
    await sleep(path === '/api/station/draw' ? 250 : 20);
    if (path === '/api/station/me') return snapshot();
    if (path === '/api/station/login') return { ok: true, station: load().station };
    if (path === '/api/station/logout') return { ok: true };

    if (path === '/api/station/draw') {
      const st = load();
      if (!st.configured) throw fail(409, 'SETUP', 'Máy chưa được thiết lập kho quà.');
      const pend = pendingOf(st);
      if (pend) throw fail(409, 'PENDING', 'Máy này còn một lượt chưa hoàn tất.', { draw: { ...pend } });
      const c = pick(st);
      if (!c) throw fail(410, 'EMPTY', 'Đã hết quà trong kho.');
      c.remaining -= 1;
      st.seq += 1;
      const draw = {
        id: hexId(),
        seq: st.seq,
        code: 'OFF' + String(st.seq).padStart(4, '0'),
        comboId: c.id,
        stationId: st.station.id,
        stationName: st.station.name,
        status: 'pending',
        createdAt: Date.now(),
        ackAt: null,
        voidAt: null,
      };
      st.draws.push(draw);
      save(st); // stored before the station is told what it won
      setTimeout(push, 0);
      return { ok: true, draw: { ...draw } };
    }

    const ack = path.match(/^\/api\/station\/draws\/([a-f0-9]+)\/ack$/);
    if (ack) {
      const st = load();
      const d = st.draws.find((x) => x.id === ack[1]);
      if (!d) throw fail(404, 'NOT_FOUND', 'Không tìm thấy lượt quay.');
      if (d.status === 'pending') {
        d.status = 'done';
        d.ackAt = Date.now();
        save(st);
      }
      setTimeout(push, 0);
      return { ok: true, draw: { ...d } };
    }
    throw fail(404, 'NOT_FOUND', 'API không tồn tại.');
  }

  function stream(url, handlers) {
    listeners.add(handlers);
    setTimeout(() => {
      handlers.status && handlers.status(true);
      handlers.state && handlers.state(snapshot());
    }, 0);
    return { close: () => listeners.delete(handlers) };
  }

  LW.api = api;
  LW.stream = stream;

  /* ------------------------------------------------------------ */
  /* Operator tools: stock setup, history, clear data              */
  /* ------------------------------------------------------------ */

  const fmt = (t) => (t ? new Date(t).toLocaleString('vi-VN', { hour12: false }) : '');

  function downloadCsv() {
    const st = load();
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = [['STT', 'Mã lượt', 'Combo', 'Máy', 'Thời gian quay', 'Trạng thái', 'Thời gian xác nhận']];
    st.draws.forEach((d, i) =>
      rows.push([i + 1, d.code, LW.COMBOS[d.comboId] ? LW.COMBOS[d.comboId].name : d.comboId, d.stationName, fmt(d.createdAt), d.status === 'done' ? 'Đã trao' : 'Đang chờ trao', fmt(d.ackAt)])
    );
    rows.push([]);
    rows.push(['Còn lại trong kho máy này']);
    st.combos.forEach((c) => rows.push([c.name, c.remaining]));
    const csv = '﻿' + rows.map((r) => r.map(esc).join(',')).join('\r\n');
    const d = new Date();
    const p2 = (n) => String(n).padStart(2, '0');
    const stamp = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}_${p2(d.getHours())}h${p2(d.getMinutes())}`; // local time
    const name = `vong-quay-offline_${st.station.name.replace(/[^\p{L}\p{N}]+/gu, '-')}_${stamp}.csv`;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      URL.revokeObjectURL(a.href);
      a.remove();
    }, 1000);
  }

  function clearData() {
    const st = load();
    const n = st.draws.length;
    const msg =
      'XÓA TOÀN BỘ DỮ LIỆU của máy này?\n\n' +
      `• ${n} lượt quay đã lưu và số lượng kho sẽ bị xóa vĩnh viễn.\n` +
      '• Nên bấm "Tải lịch sử (CSV)" trước khi xóa.\n\n' +
      'Bấm OK để xóa.';
    if (!confirm(msg)) return;
    localStorage.removeItem(KEY);
    location.reload();
  }

  /* ---- stock setup dialog ---- */
  let setupOpen = false;
  function openSetup(first) {
    const st = load();
    const pend = pendingOf(st);
    const wrap = document.createElement('div');
    wrap.className = 'off-setup';
    wrap.innerHTML = `
      <form class="login-card glass off-form" autocomplete="off" novalidate>
        <img class="login-logo" src="assets/pl-logo.webp" alt="Play League">
        <h1 class="login-title">${first ? 'Thiết lập máy' : 'Kho quà máy này'}</h1>
        <p class="login-sub">Chế độ dự phòng – máy tự vận hành, không cần server.<br>Dữ liệu lưu trên trình duyệt của máy này.</p>
        <label class="field"><span>Tên máy</span><input name="name" maxlength="40" value="${LW.esc(st.station.name)}"></label>
        <div class="off-stock">
          ${st.combos
            .map(
              (c) => `<label class="field off-row" style="--c:${LW.COMBOS[c.id].colors.glow}">
                <span>${LW.esc(c.name)}</span>
                <input name="${c.id}" type="number" inputmode="numeric" min="0" max="100000" step="1" value="${c.remaining}">
              </label>`
            )
            .join('')}
        </div>
        <p class="off-note">Nhập <b>số combo còn lại</b> đang có tại máy này.${pend ? ' Máy đang có 1 lượt chưa trao xong (đã trừ kho).' : ''}</p>
        <p class="login-err off-err"></p>
        <div class="off-btns">
          ${first ? '' : '<button type="button" class="off-cancel">Hủy</button>'}
          <button class="btn-neon" type="submit"><span>Lưu</span></button>
        </div>
      </form>`;
    document.body.appendChild(wrap);
    setupOpen = true;
    const form = $('form', wrap);
    const field = (n) => form.elements.namedItem(n);
    const close = () => {
      setupOpen = false;
      wrap.remove();
    };
    const cancel = $('.off-cancel', wrap);
    if (cancel) cancel.addEventListener('click', close);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const cur = load();
      const name = field('name').value.trim() || 'Máy dự phòng';
      const vals = {};
      for (const c of cur.combos) {
        const v = Number(field(c.id).value);
        if (!Number.isInteger(v) || v < 0 || v > 100000) {
          $('.off-err', wrap).textContent = `Số lượng ${c.name} không hợp lệ.`;
          field(c.id).focus();
          return;
        }
        vals[c.id] = v;
      }
      cur.station.name = name;
      cur.combos.forEach((c) => (c.remaining = vals[c.id]));
      cur.configured = true;
      try {
        save(cur);
      } catch (err) {
        $('.off-err', wrap).textContent = err.message;
        return;
      }
      close();
      push();
      LW.toast(first ? 'Đã thiết lập xong. Sẵn sàng quay!' : 'Đã cập nhật kho quà.');
    });
    setTimeout(() => field(first ? RING[0] : 'name').focus(), 50);
  }

  // while the setup dialog is open, keys belong to it (Space/Enter must not spin the ring)
  window.addEventListener('keydown', (e) => {
    if (setupOpen) e.stopPropagation();
  }, true);

  function addMenuTools() {
    const panel = $('#menu .menu-panel');
    if (!panel) return;
    const box = document.createElement('div');
    box.className = 'off-tools';
    box.innerHTML = `
      <p class="off-tools-title">Chế độ dự phòng · dữ liệu lưu trên trình duyệt này</p>
      <p class="off-tools-stats" id="offStats"></p>
      <div class="menu-actions">
        <button type="button" id="offSetup"><svg aria-hidden="true"><use href="#i-gift"/></svg><span>Thiết lập kho quà máy này</span></button>
        <button type="button" id="offCsv"><svg viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M7 10l5 5 5-5M4 21h16"/></g></svg><span>Tải lịch sử (CSV)</span></button>
        <button type="button" id="offClear" class="danger"><svg viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13M9 7V4h6v3"/></g></svg><span>Xóa dữ liệu (Clear data)</span></button>
      </div>`;
    panel.insertBefore(box, $('.menu-tip', panel));
    const stats = () => {
      const st = load();
      const done = st.draws.filter((d) => d.status === 'done').length;
      $('#offStats').textContent = `Đã quay ${st.draws.length} lượt · đã trao ${done} combo.`;
    };
    $('#menuBtn').addEventListener('click', stats);
    $('#offSetup').addEventListener('click', () => {
      if (isBusy()) return LW.toast('Hãy hoàn tất lượt quay hiện tại trước.', 'error');
      $('#menu').hidden = true;
      openSetup(false);
    });
    $('#offCsv').addEventListener('click', downloadCsv);
    $('#offClear').addEventListener('click', clearData);
  }

  // a round is running when the app is not resting on the ring or the KV
  function isBusy() {
    const s = document.getElementById('app').dataset.state;
    return !(s === 'idle' || s === 'attract' || s === 'boot');
  }

  function init() {
    addMenuTools();
    if (!load().configured) openSetup(true);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
