/* Synthesized sound effects (Web Audio) – no audio files needed */
(function () {
  'use strict';

  let ctx = null;
  let master = null;
  let noiseBuf = null;
  let muted = false;
  let lastTick = 0;

  try { muted = localStorage.getItem('lw_muted') === '1'; } catch (_) { /* ignore */ }

  function ensure() {
    if (ctx) {
      if (ctx.state === 'suspended') ctx.resume();
      return ctx;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.8;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    master.connect(comp).connect(ctx.destination);
    // 2s white noise buffer
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return ctx;
  }

  function env(g, t, a, peak, decay, sustain = 0.0001) {
    g.gain.cancelScheduledValues(t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(sustain, t + a + decay);
  }

  function osc(type, freq, t, dur, peak, dest, attack = 0.005) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    env(g, t, attack, peak, dur);
    o.connect(g).connect(dest || master);
    o.start(t);
    o.stop(t + attack + dur + 0.05);
    return o;
  }

  function noise(t, dur, peak, filterType, f0, f1, q = 1) {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = filterType;
    f.Q.value = q;
    f.frequency.setValueAtTime(f0, t);
    if (f1) f.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = ctx.createGain();
    env(g, t, Math.min(0.05, dur / 3), peak, dur);
    src.connect(f).connect(g).connect(master);
    src.start(t, Math.random());
    src.stop(t + dur + 0.1);
  }

  const SFX = {
    unlock() { ensure(); },
    get muted() { return muted; },
    setMuted(v) {
      muted = !!v;
      try { localStorage.setItem('lw_muted', muted ? '1' : '0'); } catch (_) { /* ignore */ }
      if (master) master.gain.value = muted ? 0 : 0.8;
    },

    tick(speed = 1) {
      if (!ensure() || muted) return;
      const t = ctx.currentTime;
      if (t - lastTick < 0.03) return;
      lastTick = t;
      const g = 0.18 + 0.12 * Math.min(1, speed);
      osc('square', 2100 + Math.random() * 300, t, 0.025, g * 0.35);
      noise(t, 0.03, g * 0.6, 'bandpass', 3800, null, 2.5);
    },

    press() {
      if (!ensure() || muted) return;
      const t = ctx.currentTime;
      const o = osc('sine', 520, t, 0.16, 0.35);
      o.frequency.exponentialRampToValueAtTime(1040, t + 0.12);
      osc('triangle', 1560, t + 0.04, 0.12, 0.12);
    },

    whoosh() {
      if (!ensure() || muted) return;
      const t = ctx.currentTime;
      noise(t, 0.9, 0.5, 'bandpass', 300, 2600, 1.4);
      const o = osc('sawtooth', 80, t, 0.8, 0.12);
      o.frequency.exponentialRampToValueAtTime(320, t + 0.8);
    },

    stop() {
      if (!ensure() || muted) return;
      const t = ctx.currentTime;
      const o = osc('sine', 180, t, 0.5, 0.7);
      o.frequency.exponentialRampToValueAtTime(55, t + 0.45);
      noise(t, 0.25, 0.4, 'lowpass', 1800, 300);
      [880, 1318.5, 1760].forEach((f, i) => osc('triangle', f, t + 0.05 + i * 0.06, 0.6, 0.12));
    },

    riser(dur = 1.2) {
      if (!ensure() || muted) return;
      const t = ctx.currentTime;
      const o = ctx.createOscillator();
      const f = ctx.createBiquadFilter();
      const g = ctx.createGain();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(140, t);
      o.frequency.exponentialRampToValueAtTime(1100, t + dur);
      f.type = 'lowpass';
      f.frequency.setValueAtTime(400, t);
      f.frequency.exponentialRampToValueAtTime(6000, t + dur);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.16, t + dur * 0.9);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.05);
      o.connect(f).connect(g).connect(master);
      o.start(t);
      o.stop(t + dur + 0.1);
      noise(t, dur, 0.25, 'highpass', 800, 7000, 0.7);
    },

    win() {
      if (!ensure() || muted) return;
      const t = ctx.currentTime;
      // impact
      const k = osc('sine', 120, t, 0.7, 0.9);
      k.frequency.exponentialRampToValueAtTime(40, t + 0.6);
      noise(t, 0.6, 0.5, 'lowpass', 4000, 200);
      // chord stab + arpeggio
      const chord = [523.25, 659.25, 783.99, 1046.5];
      chord.forEach((f) => {
        osc('sawtooth', f, t + 0.02, 1.1, 0.06);
        osc('triangle', f * 2, t + 0.02, 0.9, 0.05);
      });
      const arp = [1046.5, 1318.5, 1568, 2093, 2637, 3136];
      arp.forEach((f, i) => osc('triangle', f, t + 0.18 + i * 0.07, 0.5, 0.12));
      // sparkles
      for (let i = 0; i < 14; i++) {
        osc('sine', 2500 + Math.random() * 3500, t + 0.4 + Math.random() * 1.4, 0.18, 0.05);
      }
    },

    /** short card swish (dealing / fanning out) */
    deal(k = 0) {
      if (!ensure() || muted) return;
      const t = ctx.currentTime;
      noise(t, 0.13, 0.32, 'bandpass', 1800 + k * 220, 5200, 1.8);
      osc('triangle', 900 + k * 60, t + 0.02, 0.05, 0.05);
    },

    /** bright chime for revealing the k-th gift card – pitch rises with each card */
    flip(k = 0) {
      if (!ensure() || muted) return;
      const t = ctx.currentTime;
      const base = 659.25 * Math.pow(2, (k * 4) / 12);
      noise(t, 0.18, 0.28, 'highpass', 2500, 8000, 0.8);
      osc('sine', base / 2, t, 0.35, 0.22);
      [1, 1.25, 1.5, 2].forEach((m, i) => osc('triangle', base * m, t + 0.015 + i * 0.035, 0.55, 0.1));
      for (let i = 0; i < 5; i++) osc('sine', 3000 + Math.random() * 3000, t + 0.08 + Math.random() * 0.4, 0.15, 0.04);
    },

    /** heavy impact when the winning card locks in */
    lock() {
      if (!ensure() || muted) return;
      const t = ctx.currentTime;
      const o = osc('sine', 150, t, 0.6, 0.85);
      o.frequency.exponentialRampToValueAtTime(42, t + 0.55);
      noise(t, 0.35, 0.45, 'lowpass', 2400, 180);
      [523.25, 783.99].forEach((f, i) => osc('triangle', f, t + 0.04 + i * 0.05, 0.7, 0.09));
    },

    error() {
      if (!ensure() || muted) return;
      const t = ctx.currentTime;
      osc('square', 220, t, 0.18, 0.15);
      osc('square', 165, t + 0.16, 0.25, 0.15);
    },
  };

  window.SFX = SFX;
})();
