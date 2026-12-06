/* Visual effects: confetti bursts + ambient floating particles */
(function () {
  'use strict';

  // effects canvases don't need retina resolution; capping it saves a lot of fill-rate
  const DPR = (cap) => Math.min(window.devicePixelRatio || 1, cap);

  function fitCanvas(cv, cap = 1.25) {
    const r = cv.getBoundingClientRect();
    const d = DPR(cap);
    const w = Math.max(1, Math.round(r.width * d));
    const h = Math.max(1, Math.round(r.height * d));
    if (cv.width !== w || cv.height !== h) {
      cv.width = w;
      cv.height = h;
    }
    return { w, h, d };
  }

  /* ---------------- Confetti ---------------- */
  class Confetti {
    constructor(canvas) {
      this.cv = canvas;
      this.ctx = canvas.getContext('2d');
      this.parts = [];
      this.running = false;
      this.loop = this.loop.bind(this);
      window.addEventListener('resize', () => fitCanvas(this.cv));
    }

    burst({ x = 0.5, y = 0.5, angle = -90, spread = 70, count = 120, power = 1, colors, shapes }) {
      const { w, h, d } = fitCanvas(this.cv);
      const pal = colors || ['#fff', '#ffd400', '#ff3d7f', '#3dd5ff'];
      for (let i = 0; i < count; i++) {
        const a = ((angle + (Math.random() - 0.5) * spread) * Math.PI) / 180;
        const v = (9 + Math.random() * 13) * power * d;
        const kind = shapes ? shapes[i % shapes.length] : Math.random() < 0.18 ? 'star' : Math.random() < 0.5 ? 'ribbon' : 'rect';
        this.parts.push({
          x: x * w,
          y: y * h,
          vx: Math.cos(a) * v,
          vy: Math.sin(a) * v,
          size: (kind === 'star' ? 7 : 6 + Math.random() * 7) * d,
          color: pal[(Math.random() * pal.length) | 0],
          rot: Math.random() * Math.PI * 2,
          vr: (Math.random() - 0.5) * 0.4,
          flip: Math.random() * Math.PI * 2,
          vf: 0.08 + Math.random() * 0.18,
          life: 0,
          max: 160 + Math.random() * 120,
          kind,
          drag: 0.965 + Math.random() * 0.02,
        });
      }
      if (!this.running) {
        this.running = true;
        requestAnimationFrame(this.loop);
      }
    }

    rain(colors, seconds = 3) {
      const end = performance.now() + seconds * 1000;
      const tick = () => {
        if (performance.now() > end || !this.running) return;
        this.burst({ x: Math.random(), y: -0.05, angle: 90, spread: 30, count: 2, power: 0.25, colors });
        setTimeout(tick, 70);
      };
      tick();
    }

    clear() {
      this.parts = [];
    }

    loop() {
      const { w, h, d } = fitCanvas(this.cv);
      const c = this.ctx;
      c.clearRect(0, 0, w, h);
      const g = 0.32 * d;
      const next = [];
      for (const p of this.parts) {
        p.life++;
        p.vx *= p.drag;
        p.vy = p.vy * p.drag + g;
        p.x += p.vx + Math.sin(p.life * 0.05 + p.flip) * 0.6 * d;
        p.y += p.vy;
        p.rot += p.vr;
        p.flip += p.vf;
        if (p.life > p.max || p.y > h + 40 * d) continue;
        next.push(p);
        const fade = p.life > p.max - 40 ? (p.max - p.life) / 40 : 1;
        c.save();
        c.globalAlpha = Math.max(0, fade);
        c.translate(p.x, p.y);
        c.rotate(p.rot);
        c.fillStyle = p.color;
        if (p.kind === 'star') {
          const s = p.size * (0.7 + 0.3 * Math.abs(Math.cos(p.flip)));
          c.beginPath();
          for (let i = 0; i < 8; i++) {
            const r = i % 2 ? s * 0.35 : s;
            const a = (i * Math.PI) / 4;
            c.lineTo(Math.cos(a) * r, Math.sin(a) * r);
          }
          c.closePath();
          c.fill();
        } else if (p.kind === 'ribbon') {
          c.scale(1, Math.cos(p.flip));
          c.fillRect(-p.size * 0.25, -p.size, p.size * 0.5, p.size * 2);
        } else {
          c.scale(Math.cos(p.flip), 1);
          c.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.7);
        }
        c.restore();
      }
      this.parts = next;
      if (this.parts.length) requestAnimationFrame(this.loop);
      else {
        this.running = false;
        c.clearRect(0, 0, w, h);
      }
    }
  }

  /* ---------------- Ambient dust ---------------- */
  class Dust {
    constructor(canvas, count = 70) {
      this.cv = canvas;
      this.ctx = canvas.getContext('2d');
      this.count = count;
      this.parts = [];
      this.on = false;
      this.color = '170, 190, 255';
      this.loop = this.loop.bind(this);
      window.addEventListener('resize', () => this.seed());
    }
    seed() {
      const { w, h, d } = fitCanvas(this.cv, 1);
      this.parts = Array.from({ length: this.count }, () => ({
        x: Math.random() * w,
        y: Math.random() * h,
        r: (0.6 + Math.random() * 2.2) * d,
        vx: (Math.random() - 0.5) * 0.15 * d,
        vy: -(0.15 + Math.random() * 0.5) * d,
        tw: Math.random() * Math.PI * 2,
      }));
    }
    start() {
      if (this.on) return;
      this.on = true;
      if (!this.parts.length) this.seed();
      requestAnimationFrame(this.loop);
    }
    stop() {
      this.on = false;
    }
    loop() {
      if (!this.on) return;
      const { w, h } = fitCanvas(this.cv, 1);
      const c = this.ctx;
      c.clearRect(0, 0, w, h);
      for (const p of this.parts) {
        p.x += p.vx;
        p.y += p.vy;
        p.tw += 0.03;
        if (p.y < -10) {
          p.y = h + 10;
          p.x = Math.random() * w;
        }
        const a = 0.25 + 0.35 * (0.5 + 0.5 * Math.sin(p.tw));
        c.beginPath();
        c.fillStyle = `rgba(${this.color}, ${a})`;
        c.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        c.fill();
      }
      requestAnimationFrame(this.loop);
    }
  }

  window.FX = { Confetti, Dust, fitCanvas };
})();
