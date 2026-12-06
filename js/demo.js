/*
 * Static demo of the v3 station ("Vòng quay Challenger") – no server, no database.
 *
 * Loaded right after common.js and before station-v3.js. It swaps the network layer
 * (window.LW.api / window.LW.stream) for an in-browser imitation of the server, so the
 * unchanged station-v3.js runs exactly as on the event machines: same cards, spin, reveal,
 * sold-out stamp and KV idle screen. Nothing is saved; reloading starts over.
 *
 * It also adds a small review panel (pick the result, stamp a combo as sold out, open the
 * KV idle screen right away). Built into demo/ by tools/build_demo.mjs.
 */
(function () {
  'use strict';

  const LW = window.LW;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const STOCK = 50; // per combo, demo only

  /* ------------------------------------------------------------ */
  /* In-browser "server"                                           */
  /* ------------------------------------------------------------ */

  const station = { id: 'demo', name: 'Máy demo' };
  const combos = ['ionic-spark', 'kda', 'true-damage'].map((id) => ({
    id,
    name: LW.COMBOS[id].name,
    remaining: STOCK,
    out: false, // forced "sold out" from the review panel
  }));
  let pending = null;
  let seq = 0;
  let force = ''; // '' = random
  const listeners = new Set();

  const left = (c) => (c.out ? 0 : c.remaining);

  function snapshot() {
    return JSON.parse(
      JSON.stringify({
        station,
        paused: false,
        combos: combos.map((c) => ({ id: c.id, name: c.name, remaining: left(c), available: left(c) > 0 })),
        totalRemaining: combos.reduce((a, c) => a + left(c), 0),
        pending,
        serverTime: Date.now(),
      })
    );
  }

  function push() {
    const snap = snapshot();
    listeners.forEach((h) => h.state && h.state(snap));
  }

  function fail(status, code, message, data) {
    const err = new Error(message);
    err.status = status;
    err.code = code;
    err.data = data || {};
    return err;
  }

  /** same rule as the server: chance = remaining stock of a combo / total remaining */
  function pick() {
    const pool = combos.filter((c) => left(c) > 0);
    if (!pool.length) return null;
    const forced = pool.find((c) => c.id === force);
    if (forced) return forced;
    let r = Math.random() * pool.reduce((a, c) => a + left(c), 0);
    for (const c of pool) {
      r -= left(c);
      if (r < 0) return c;
    }
    return pool[pool.length - 1];
  }

  async function api(path) {
    await sleep(path === '/api/station/draw' ? 320 : 40); // a touch of network latency
    if (path === '/api/station/me') return snapshot();
    if (path === '/api/station/login') return { ok: true, station };
    if (path === '/api/station/logout') return { ok: true };
    if (path === '/api/station/draw') {
      if (pending) throw fail(409, 'PENDING', 'Máy này còn một lượt chưa hoàn tất.', { draw: pending });
      const c = pick();
      if (!c) throw fail(410, 'EMPTY', 'Đã hết quà trong kho.');
      c.remaining -= 1;
      seq += 1;
      pending = {
        id: (0x100000 + seq).toString(16),
        code: 'PL' + String(seq).padStart(4, '0'),
        comboId: c.id,
        stationId: station.id,
        stationName: station.name,
        status: 'pending',
        createdAt: Date.now(),
        ackAt: null,
        voidAt: null,
      };
      const draw = JSON.parse(JSON.stringify(pending));
      setTimeout(push, 0);
      return { ok: true, draw };
    }
    const ack = path.match(/^\/api\/station\/draws\/([a-f0-9]+)\/ack$/);
    if (ack) {
      if (!pending || pending.id !== ack[1]) throw fail(404, 'NOT_FOUND', 'Không tìm thấy lượt quay.');
      pending = null;
      setTimeout(push, 0);
      return { ok: true };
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
  /* KV idle screen on demand                                      */
  /* ------------------------------------------------------------ */

  // The station shows the KV after 3 minutes without a spin. Keep the latest idle callback
  // so the review panel can open that screen right away (it re-checks the state itself).
  const IDLE_MS = 3 * 60 * 1000;
  let idleFn = null;
  const nativeSetTimeout = window.setTimeout.bind(window);
  window.setTimeout = function (fn, ms, ...args) {
    if (ms === IDLE_MS && typeof fn === 'function') idleFn = fn;
    return nativeSetTimeout(fn, ms, ...args);
  };

  /* ------------------------------------------------------------ */
  /* Review panel                                                  */
  /* ------------------------------------------------------------ */

  const ids = combos.map((c) => c.id);
  const chip = (attr, id, label) => `<button type="button" ${attr}="${id}">${label}</button>`;

  function buildPanel() {
    const panel = document.createElement('aside');
    panel.className = 'demo-panel';
    panel.innerHTML = `
      <div class="dp-head">
        <div>
          <b>BẢN DEMO</b>
          <span>Duyệt asset &amp; hiệu ứng · không cần server</span>
        </div>
        <button type="button" class="dp-min" aria-label="Thu gọn bảng">–</button>
      </div>
      <div class="dp-group">
        <p>Kết quả khi bấm QUAY</p>
        <div class="dp-seg" data-group="force">
          ${chip('data-force', '', 'Ngẫu nhiên')}
          ${ids.map((id) => chip('data-force', id, LW.COMBOS[id].name)).join('')}
        </div>
      </div>
      <div class="dp-group">
        <p>Đánh dấu hết quà (tem “HẾT QUÀ”)</p>
        <div class="dp-seg" data-group="out">
          ${ids.map((id) => chip('data-out', id, LW.COMBOS[id].name)).join('')}
        </div>
      </div>
      <button type="button" class="dp-kv">Xem màn chờ KV</button>
      <p class="dp-tip">Màn chờ KV tự hiện sau 3 phút không quay, chạm để quay lại.
        <kbd>Space</kbd> quay · <kbd>F</kbd> toàn màn hình · <kbd>M</kbd> tắt tiếng</p>`;
    const pill = document.createElement('button');
    pill.type = 'button';
    pill.className = 'demo-pill';
    pill.textContent = 'Bảng duyệt';
    document.body.append(panel, pill);
    // small windows: start folded so the panel never hides the ring
    if (window.innerWidth < 1100 || window.innerHeight < 700) document.body.classList.add('demo-min');

    const render = () => {
      panel.querySelectorAll('[data-force]').forEach((b) => {
        const c = combos.find((x) => x.id === b.dataset.force);
        b.classList.toggle('on', b.dataset.force === force);
        b.disabled = !!c && left(c) <= 0;
      });
      panel.querySelectorAll('[data-out]').forEach((b) => {
        b.classList.toggle('on', combos.find((x) => x.id === b.dataset.out).out);
      });
    };

    panel.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      b.blur(); // keep Space/Enter for the station
      if (b.classList.contains('dp-min')) {
        document.body.classList.add('demo-min');
        return;
      }
      if (b.classList.contains('dp-kv')) {
        if (idleFn) idleFn();
        return;
      }
      if (b.hasAttribute('data-force')) {
        force = b.dataset.force;
      } else if (b.hasAttribute('data-out')) {
        const c = combos.find((x) => x.id === b.dataset.out);
        c.out = !c.out;
        if (c.out && force === c.id) force = '';
        push();
      }
      render();
    });
    pill.addEventListener('click', () => {
      pill.blur();
      document.body.classList.remove('demo-min');
    });

    // the panel only shows while the ring is waiting for a spin – never over a reveal or the KV
    const app = document.getElementById('app');
    const sync = () => document.body.classList.toggle('demo-idle', app.dataset.state === 'idle');
    new MutationObserver(sync).observe(app, { attributes: true, attributeFilter: ['data-state'] });
    sync();
    render();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', buildPanel);
  else buildPanel();
})();
