/* v2 – 3D card orbit: layout, idle drift, spin physics, settle */
(function () {
  'use strict';

  const mod = (a, n) => ((a % n) + n) % n;

  class Orbit {
    /**
     * @param {object} o
     * @param {HTMLElement} o.ring        element rotated around Y every frame
     * @param {HTMLElement[]} o.cards     card elements (placed around the ring)
     * @param {HTMLElement[]} o.shades    per-card darkening overlay (opacity driven by angle)
     * @param {string[]} o.order          combo id of each card
     * @param {HTMLElement[]} [o.foils]   per-card light reflection (moves with the card's angle)
     * @param {{logo: HTMLElement, shirt: HTMLElement}[]} [o.depth]  per-card parallax layers
     * @param {boolean} [o.spotlight]     lift + enlarge the card facing the camera (v3)
     * @param {HTMLElement[]} [o.holos]   per-card holographic layer shifted by the card's angle (v3)
     * @param {number} [o.spacing]         ring circumference per card, in card widths (default 1.62)
     */
    constructor(o) {
      this.ring = o.ring;
      this.cards = o.cards;
      this.shades = o.shades;
      this.foils = o.foils || null;
      this.depth = o.depth || null;
      this.spotlight = !!o.spotlight;
      this.spacing = o.spacing || 1.62;
      this.holos = o.holos || null;
      this.spotAmt = 0;
      this.spotOn = true; // can be switched off temporarily (e.g. while dealing the cards in)
      this.liftVals = new Array(o.cards.length).fill(null);
      this.cw = 200;
      this.awayVals = new Array(o.cards.length).fill(null);
      this.fxVals = o.cards.map(() => ({ fx: null, fo: null, sx: null, lx: null, hx: null }));
      this.order = o.order;
      this.n = this.cards.length;
      this.step = 360 / this.n;
      this.R = 300;
      this.angle = 0;
      this.vel = 0;
      this.idleVel = 7;
      this.mode = 'idle'; // idle | accel | cruise | decel | settle | stopped | hold
      this.shadeVals = new Array(this.n).fill(-1);
      this.lastBoundary = this.boundaryAt(this.angle);
      this.front = this.frontAt(this.angle);
      this.onTick = null;
      this.onFront = null;
      this.onFrame = null;
      this.running = false;
      this.frame = this.frame.bind(this);
    }

    /* ---------- geometry ---------- */
    frontAt(a) {
      return mod(Math.round(-a / this.step), this.n);
    }
    boundaryAt(a) {
      return Math.floor((a + this.step / 2) / this.step);
    }
    relOf(i, angle = this.angle) {
      return mod(i * this.step + angle + 180, 360) - 180; // 0 = facing the camera
    }

    /** 0..1 – how much card `i` is presented (spotlight) */
    liftOf(i) {
      if (!this.spotlight) return 0;
      const c = Math.max(0, Math.cos((this.relOf(i) * Math.PI) / 180));
      return Math.round(Math.pow(c, 6) * this.spotAmt * 250) / 250;
    }

    cardTransform(i, extraZ = 0, extra = '') {
      const base = `rotateY(${i * this.step}deg)`;
      if (!this.spotlight) return `${base} translateZ(${(this.R + extraZ).toFixed(1)}px)${extra ? ' ' + extra : ''}`;
      // always the same function list, so keyframes interpolate per function (no matrix decomposition)
      const f = this.liftOf(i);
      const z = this.R + extraZ + f * 0.2 * this.cw;
      return `${base} translateZ(${z.toFixed(1)}px) translateY(${(-f * 0.05 * this.cw).toFixed(1)}px) scale(${(1 + f * 0.09).toFixed(4)})${extra ? ' ' + extra : ''}`;
    }

    layout(cardWidth) {
      // a wide ring: the cards behind stay visible between / above the front ones
      this.cw = cardWidth;
      this.R = (cardWidth * this.spacing * this.n) / (2 * Math.PI);
      this.cards.forEach((c, i) => (c.style.transform = this.cardTransform(i)));
      this.apply(true);
    }

    apply(force) {
      this.ring.style.transform = `translateZ(${(-this.R).toFixed(1)}px) rotateY(${this.angle.toFixed(3)}deg)`;
      for (let i = 0; i < this.n; i++) {
        const rel = this.relOf(i);

        if (this.spotlight) {
          const f = this.liftOf(i);
          if (force || f !== this.liftVals[i]) {
            this.liftVals[i] = f;
            this.cards[i].style.transform = this.cardTransform(i);
          }
        }
        const c = Math.cos((rel * Math.PI) / 180);
        const v = Math.round(Math.min(0.8, (1 - c) * 0.46) * 40) / 40;
        if (force || v !== this.shadeVals[i]) {
          this.shadeVals[i] = v;
          this.shades[i].style.opacity = v;
        }

        // cards facing away: pause their animations (they can't be seen)
        const away = Math.abs(rel) > 100;
        if (away !== this.awayVals[i]) {
          this.awayVals[i] = away;
          this.cards[i].classList.toggle('away', away);
        }
        if (away && !force) continue;
        const st = this.fxVals[i];

        // specular highlight: a light just right of the camera sweeps across the face as it turns
        if (this.foils) {
          const d = rel - 22;
          const x = Math.round(Math.max(-1.6, Math.min(1.6, d / 34)) * this.cw);
          const o = Math.round(Math.max(0, 1 - Math.abs(d) / 48) * 0.85 * 50) / 50;
          if (force || x !== st.fx) {
            st.fx = x;
            this.foils[i].style.transform = `translateX(${x}px) skewX(-14deg)`;
          }
          if (force || o !== st.fo) {
            st.fo = o;
            this.foils[i].style.opacity = o;
          }
        }

        // holographic foil: the rainbow slides as the card turns
        if (this.holos) {
          const hx = Math.round((-rel / 90) * 0.9 * this.cw);
          if (force || hx !== st.hx) {
            st.hx = hx;
            this.holos[i].style.transform = `translateX(${hx}px)`;
          }
        }

        // parallax: shirt and logo sit at different depths inside the card
        if (this.depth) {
          const sn = Math.sin((rel * Math.PI) / 180);
          const sx = Math.round(-sn * 0.075 * this.cw * 2) / 2;
          const lx = Math.round(sn * 0.04 * this.cw * 2) / 2;
          if (force || sx !== st.sx) {
            st.sx = sx;
            this.depth[i].shirt.style.transform = `translateX(${sx}px)`;
          }
          if (force || lx !== st.lx) {
            st.lx = lx;
            this.depth[i].logo.style.transform = `translateX(${lx}px)`;
          }
        }
      }
    }

    /** put card `i` in front immediately */
    snapTo(i) {
      this.angle = -i * this.step;
      this.vel = 0;
      this.mode = 'hold';
      this.lastBoundary = this.boundaryAt(this.angle);
      this.apply(true);
      this.setFront(i);
    }

    setFront(i) {
      if (i === this.front) return;
      this.front = i;
      this.onFront && this.onFront(i, this.mode);
    }

    /* ---------- loop ---------- */
    start() {
      if (this.running) return;
      this.running = true;
      this.last = performance.now();
      requestAnimationFrame(this.frame);
    }
    stopLoop() {
      this.running = false;
    }

    reset() {
      this.mode = 'idle';
      this.decel = null;
      this.settle = null;
      this._resolve = null;
      this._afterAccel = null;
    }

    hold() {
      this.mode = 'hold';
      this.vel = 0;
    }

    spin() {
      this._afterAccel = null;
      this._resolve = null;
      this.mode = 'accel';
      this.accelFrom = Math.max(0, this.vel);
      this.accelT = 0;
      // angular speed is kept moderate: with a wide ring the cards already travel fast on screen
      this.maxVel = 255 + Math.random() * 30;
    }

    /** decelerate so a card of `comboId` stops dead centre; resolves with its index */
    land(comboId) {
      const choices = [];
      this.order.forEach((id, i) => id === comboId && choices.push(i));
      const target = choices[(Math.random() * choices.length) | 0];
      const targetMod = mod(-target * this.step, 360);
      return new Promise((resolve) => {
        const begin = () => {
          const v0 = Math.max(this.vel, 120);
          const Tmin = 4.2;
          let D = mod(targetMod - this.angle, 360);
          while (D < (v0 * Tmin) / 3) D += 360;
          const over = 3.2; // run slightly past, then spring back: a soft "click" into place
          const Dt = D + over;
          // duration: as short as a smooth stop allows (keeps every spin between ~4 and ~6.5 s)
          const T = Math.min((3 * Dt) / v0, Math.max(Tmin, Dt / (0.42 * v0)));
          this.decel = this.makeDecel(v0, Dt, T, this.angle + D);
          this.mode = 'decel';
          this._resolve = () => resolve(target);
        };
        if (this.mode === 'accel') this._afterAccel = begin;
        else begin();
      });
    }

    /** stop on the nearest card ahead without a result (errors) */
    abort() {
      return new Promise((resolve) => {
        this._afterAccel = null;
        const v0 = Math.max(this.vel, 60);
        const Dmin = (v0 * 0.9) / 3;
        const target = Math.ceil((this.angle + Dmin) / this.step) * this.step;
        const D = target - this.angle;
        this.decel = this.makeDecel(v0, D, Math.max(0.4, (3 * D) / v0), target);
        this.mode = 'decel';
        this._resolve = () => resolve(null);
      });
    }

    /** cubic x(t) = v0·t + a·t² + b·t³ with x(T) = D and x'(T) = 0 (continuous speed, chosen duration) */
    makeDecel(v0, D, T, target) {
      const a = (3 * D - 2 * v0 * T) / (T * T);
      const b = (v0 * T - 2 * D) / (T * T * T);
      return { from: this.angle, v0, a, b, T, t: 0, target };
    }

    frame(now) {
      if (!this.running) return;
      const rawDt = Math.max(0, (now - this.last) / 1000);
      const dt = Math.min(0.1, rawDt);
      this.last = now;

      switch (this.mode) {
        case 'idle':
          this.vel += (this.idleVel - this.vel) * Math.min(1, dt * 1.5);
          this.angle += this.vel * dt;
          break;
        case 'accel': {
          this.accelT += rawDt;
          const k = Math.min(1, this.accelT / 0.85);
          // smoothstep keeps acceleration continuous at both ends
          const e = k * k * (3 - 2 * k);
          this.vel = this.accelFrom + (this.maxVel - this.accelFrom) * e;
          this.angle += this.vel * dt;
          if (k >= 1) {
            this.mode = 'cruise';
            this.cruiseT = 0;
          }
          break;
        }
        case 'cruise':
          this.cruiseT += dt;
          this.angle += this.vel * dt;
          if (this._afterAccel && this.cruiseT > 0.3) {
            const fn = this._afterAccel;
            this._afterAccel = null;
            fn();
          }
          break;
        case 'decel': {
          const d = this.decel;
          d.t += Math.min(rawDt, 0.25);
          const t = Math.min(d.t, d.T);
          this.angle = d.from + d.v0 * t + d.a * t * t + d.b * t * t * t;
          this.vel = Math.max(0, d.v0 + 2 * d.a * t + 3 * d.b * t * t);
          if (d.t >= d.T) {
            this.vel = 0;
            this.settle = { target: d.target, v: 0 };
            this.mode = 'settle';
          }
          break;
        }
        case 'settle': {
          const st = this.settle;
          const steps = Math.max(1, Math.ceil(dt / 0.008));
          const h = dt / steps;
          for (let i = 0; i < steps; i++) {
            const a = -70 * (this.angle - st.target) - 11 * st.v;
            st.v += a * h;
            this.angle += st.v * h;
          }
          this.vel = Math.abs(st.v);
          if (Math.abs(this.angle - st.target) < 0.03 && Math.abs(st.v) < 0.08) {
            this.angle = st.target;
            this.vel = 0;
            this.mode = 'stopped';
            const r = this._resolve;
            this._resolve = null;
            r && r();
          }
          break;
        }
        default:
          break;
      }

      // spotlight fades out while spinning fast and comes back as the ring slows down,
      // so the winning card rises into the light as it settles
      if (this.spotlight) {
        const target = !this.spotOn || this.mode === 'accel' || this.mode === 'cruise' || this.vel > 55 ? 0 : 1;
        this.spotAmt += (target - this.spotAmt) * Math.min(1, dt * 4);
        if (Math.abs(target - this.spotAmt) < 0.002) this.spotAmt = target;
      }

      this.apply();

      const b = this.boundaryAt(this.angle);
      if (b !== this.lastBoundary) {
        this.lastBoundary = b;
        if (this.mode !== 'idle' && this.mode !== 'hold') this.onTick && this.onTick(Math.min(1, this.vel / 270));
      }
      this.setFront(this.frontAt(this.angle));
      this.onFrame && this.onFrame(this.vel, this.mode);
      requestAnimationFrame(this.frame);
    }
  }

  window.Orbit = Orbit;
})();
