/* Shared helpers for station + admin pages */
(function () {
  'use strict';

  const COMBOS = {
    heartsteel: {
      id: 'heartsteel',
      name: 'HEARTSTEEL',
      shirt: 'Áo Tank Top',
      colors: { a: '#a9d4ff', b: '#4d8fe0', c: '#ffffff', ink: '#0d2a52', glow: '#7cc0ff' },
      confetti: ['#ffffff', '#bfe2ff', '#6fb2ff', '#ffd1ec', '#fff3a8'],
    },
    'ionic-spark': {
      id: 'ionic-spark',
      name: 'IONIC SPARK',
      shirt: 'Áo Jersey',
      colors: { a: '#e6dbff', b: '#8c7cf0', c: '#ffc4e6', ink: '#3b2c8c', glow: '#b9a6ff' },
      confetti: ['#ffffff', '#cbbcff', '#9e8cff', '#ffc4e6', '#bff3ff'],
    },
    kda: {
      id: 'kda',
      name: 'K/DA',
      shirt: 'Áo khoác',
      colors: { a: '#ff2e63', b: '#8c0628', c: '#16030a', ink: '#ffffff', glow: '#ff2e63' },
      confetti: ['#ffffff', '#ff2e63', '#ff7a9c', '#d9d9e3', '#1a0008'],
    },
    'true-damage': {
      id: 'true-damage',
      name: 'TRUE DAMAGE',
      shirt: 'Áo Hoodie',
      colors: { a: '#3a63ff', b: '#0b1a9e', c: '#e6ff2b', ink: '#ffffff', glow: '#3f6bff' },
      confetti: ['#ffffff', '#e6ff2b', '#3a63ff', '#25e0c8', '#0b1a9e'],
    },
  };

  // order of segments around the wheel (repeated twice)
  const WHEEL_ORDER = ['heartsteel', 'kda', 'ionic-spark', 'true-damage'];

  const asset = (id, file) => `assets/${id}/${file}`;

  function items(id) {
    const c = COMBOS[id];
    return [
      { key: 'shirt', label: c.shirt, src: asset(id, 'shirt.webp') },
      { key: 'bag', label: 'Túi Tote', src: asset(id, 'bag.webp') },
      { key: 'lanyard', label: 'Dây đeo', src: asset(id, 'lanyard.webp') },
      { key: 'keychain', label: 'Móc chìa khóa', src: 'assets/keychain.webp' },
    ];
  }

  async function api(path, opts = {}) {
    const init = {
      method: opts.method || (opts.body !== undefined ? 'POST' : 'GET'),
      credentials: 'same-origin',
      headers: {},
    };
    if (opts.body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(opts.body);
    }
    let res;
    let timer;
    if (opts.timeout) {
      const ctl = new AbortController();
      init.signal = ctl.signal;
      timer = setTimeout(() => ctl.abort(), opts.timeout);
    }
    try {
      res = await fetch(path, init);
    } catch (e) {
      const err = new Error('Không kết nối được máy chủ.');
      err.code = 'NETWORK';
      throw err;
    } finally {
      clearTimeout(timer);
    }
    let data = {};
    try {
      data = await res.json();
    } catch (_) { /* not json */ }
    if (!res.ok || data.ok === false) {
      const err = new Error(data.message || `Lỗi ${res.status}`);
      err.code = data.error || res.status;
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  const esc = (s) =>
    String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  function fmtTime(t, withDate) {
    if (!t) return '—';
    const d = new Date(t);
    const hm = d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
    if (!withDate) return hm;
    return `${hm} ${d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' })}`;
  }

  function ago(t) {
    if (!t) return '—';
    const s = Math.max(0, Math.round((Date.now() - t) / 1000));
    if (s < 60) return `${s}s trước`;
    if (s < 3600) return `${Math.floor(s / 60)} phút trước`;
    if (s < 86400) return `${Math.floor(s / 3600)} giờ trước`;
    return fmtTime(t, true);
  }

  let toastTimer;
  function toast(msg, type = 'info', ms = 3200) {
    let el = document.getElementById('toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'toast';
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.className = `toast show ${type}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (el.className = `toast ${type}`), ms);
  }

  /** Server-Sent Events with auto reconnect + status callback */
  function stream(url, handlers) {
    let es;
    let closed = false;
    let retry;
    const open = () => {
      es = new EventSource(url);
      es.addEventListener('open', () => handlers.status && handlers.status(true));
      es.addEventListener('error', () => {
        handlers.status && handlers.status(false);
        if (es.readyState === EventSource.CLOSED && !closed) {
          clearTimeout(retry);
          retry = setTimeout(async () => {
            // the browser gave up (e.g. 401) – let the page decide
            if (handlers.closed) {
              const keep = await handlers.closed();
              if (keep === false) return;
            }
            open();
          }, 2500);
        }
      });
      for (const [ev, fn] of Object.entries(handlers)) {
        if (ev === 'status' || ev === 'closed') continue;
        es.addEventListener(ev, (e) => {
          let data = null;
          try { data = JSON.parse(e.data); } catch (_) { /* ignore */ }
          fn(data);
        });
      }
    };
    open();
    return {
      close() {
        closed = true;
        clearTimeout(retry);
        es && es.close();
      },
    };
  }

  const preload = (srcs) =>
    Promise.all(
      srcs.map(
        (src) =>
          new Promise((resolve) => {
            const img = new Image();
            img.decoding = 'async';
            img.onload = () => {
              // decode now so the first paint of this image never blocks an animation
              if (img.decode) img.decode().then(() => resolve(img), () => resolve(img));
              else resolve(img);
            };
            img.onerror = () => resolve(null);
            img.src = src;
          })
      )
    );

  window.LW = { COMBOS, WHEEL_ORDER, items, asset, api, esc, fmtTime, ago, toast, stream, preload };
})();
