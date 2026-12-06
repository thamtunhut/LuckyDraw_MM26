/* Station v3 "Collector" controller – v2 stage, collectible cards, card-flip gift reveal */
(function () {
  'use strict';

  const { COMBOS, WHEEL_ORDER, items, asset, api, esc, toast, stream, preload } = window.LW;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const app = $('#app');
  // combos in play (HEARTSTEEL retired 2026-12) – three of each around the ring
  const RING = ['ionic-spark', 'kda', 'true-damage'];
  const ORDER = [...RING, ...RING, ...RING];
  const IDLE_TO_ATTRACT_MS = 3 * 60 * 1000;
  const CAM_IDLE = 'rotateX(-12deg)';
  const CAM_SPIN = 'translateZ(50px) rotateX(-14deg)';
  const EASE = {
    out: 'cubic-bezier(.16,1,.3,1)',
    inOut: 'cubic-bezier(.65,0,.35,1)',
    in: 'cubic-bezier(.55,0,.75,.2)',
    pop: 'cubic-bezier(.2,1.25,.35,1)',
  };

  const S = {
    state: 'boot',
    snap: null,
    online: false,
    busy: false,
    current: null,
    acking: false,
    es: null,
    idleTimer: null,
    winner: -1,
    bloomS0: 0.1,
    revealReady: null,
  };

  /* ------------------------------------------------------------ */
  /* Helpers                                                       */
  /* ------------------------------------------------------------ */

  const anim = (el, keyframes, opts) => el.animate(keyframes, { fill: 'both', easing: EASE.out, ...opts });
  const settle = (...els) => els.forEach((el) => el && el.getAnimations().forEach((a) => a.cancel()));

  /**
   * Spring easing (Apple-style fluid motion): simulate a damped spring once and hand it to
   * WAAPI as a linear() curve. Returns the natural duration of the spring and the moment it
   * first crosses the half-way point (used to sync flashes with a card turning edge-on).
   */
  const springCache = {};
  const LINEAR_OK = window.CSS && CSS.supports && CSS.supports('animation-timing-function', 'linear(0, 1)');
  function spring(stiffness = 170, damping = 17) {
    const key = `${stiffness}/${damping}`;
    if (springCache[key]) return springCache[key];
    const dt = 1 / 600;
    const xs = [];
    let x = 0;
    let v = 0;
    let t = 0;
    while (t < 4) {
      v += (-stiffness * (x - 1) - damping * v) * dt;
      x += v * dt;
      t += dt;
      xs.push(x);
      if (t > 0.15 && Math.abs(x - 1) < 0.0015 && Math.abs(v) < 0.01) break;
    }
    const N = 56;
    const pts = [];
    for (let k = 0; k <= N; k++) pts.push(xs[Math.min(xs.length - 1, Math.round((k / N) * (xs.length - 1)))].toFixed(4));
    pts[0] = '0';
    pts[N] = '1';
    const halfIdx = xs.findIndex((p) => p >= 0.5);
    return (springCache[key] = {
      easing: LINEAR_OK ? `linear(${pts.join(', ')})` : 'cubic-bezier(.2,1.3,.35,1)',
      duration: Math.round(t * 1000),
      half: halfIdx > 0 ? halfIdx / xs.length : 0.3,
    });
  }

  const PORTRAIT = window.matchMedia('(max-aspect-ratio: 5/4)');
  /** fan layout of the four gift cards: rotation (deg) + vertical offset (vh) */
  const fan = () =>
    PORTRAIT.matches
      ? [{ rot: -3, dy: 0 }, { rot: 3, dy: 0 }, { rot: -3, dy: 0 }, { rot: 3, dy: 0 }]
      : [{ rot: -6.5, dy: 2.6 }, { rot: -2.2, dy: 0 }, { rot: 2.2, dy: 0 }, { rot: 6.5, dy: 2.6 }];
  const vh = (n) => (window.innerHeight * n) / 100;

  // card thickness: thin rounded layers stacked between the two faces, so the rim follows the rounded corners
  const SLABS = [-0.7, -0.35, 0, 0.35, 0.7].map((z) => `<div class="card-slab" style="--z:${z}"></div>`).join('');

  /* ------------------------------------------------------------ */
  /* Build the orbit                                               */
  /* ------------------------------------------------------------ */

  // floating particles per combo: hearts, stars, embers, X marks
  const SPARK = { heartsteel: '♥', 'ionic-spark': '✦', kda: '●', 'true-damage': '✕' };
  const sparksHtml = (id, i) =>
    Array.from({ length: 6 }, (_, k) => {
      const x = (12 + ((k * 37 + i * 23) % 76)).toFixed(0);
      const s = (0.05 + ((k * 13 + i * 7) % 5) * 0.012).toFixed(3);
      const t = (3.6 + ((k * 7 + i) % 5) * 0.55).toFixed(2);
      const dl = (-((k * 1.1 + i * 0.7) % 5)).toFixed(2);
      const r = ((k % 2 ? 1 : -1) * (20 + k * 9)).toFixed(0);
      return `<i style="--x:${x}%;--s:${s};--t:${t}s;--dl:${dl}s;--r:${r}deg">${SPARK[id]}</i>`;
    }).join('');

  const ring = $('#ring');
  ring.innerHTML = ORDER.map((id, i) => {
    const c = COMBOS[id];
    return `
      <div class="card" data-combo="${id}" data-i="${i}" style="--d:${i}">
        <div class="card-glow"></div>
        ${SLABS}
        <div class="face front">
          <div class="cf-edge"></div>
          <div class="cf-bg">
            <div class="cf-depth cf-depth-art"><img class="cf-art" src="${asset(id, 'art.jpg')}" alt="" draggable="false"></div>
            <div class="cf-scrim"></div>
          </div>
          <div class="cf-holo"></div>
          <div class="cf-sparks">${sparksHtml(id, i)}</div>
          <div class="cf-depth cf-depth-logo"><img class="cf-logo" src="${asset(id, 'logo.png')}" alt="${esc(c.name)}" draggable="false"></div>
          <div class="cf-out">HẾT QUÀ</div>
          <div class="cf-foil"></div>
          <div class="cf-shine"></div>
          <div class="cf-shade"></div>
        </div>
        <div class="face back"><img src="assets/playleague.png" alt="" draggable="false"></div>
      </div>`;
  }).join('');
  const cards = [...ring.children];

  const orbit = new window.Orbit({
    ring,
    cards,
    shades: cards.map((c) => $('.cf-shade', c)),
    foils: cards.map((c) => $('.cf-foil', c)),
    // parallax: the art slides behind the card window, the logo floats the other way
    depth: cards.map((c) => ({ logo: $('.cf-depth-logo', c), shirt: $('.cf-depth-art', c) })),
    holos: cards.map((c) => $('.cf-holo', c)),
    spotlight: true,
    spacing: 1.5,
    order: ORDER,
  });

  orbit.onTick = (speed) => window.SFX.tick(speed);
  orbit.onFront = (i) => {
    if (S.state === 'win' || S.state === 'reveal' || S.state === 'returning') return;
    cards.forEach((c, j) => c.classList.toggle('front', j === i));
  };

  const streaks = $('#streaks');
  let streakVal = -1;
  const floorRings = () => [...document.querySelectorAll('.st-floor i')].flatMap((el) => el.getAnimations());
  orbit.onFrame = (vel) => {
    const v = Math.round(Math.max(0, Math.min(1, (vel - 80) / 170)) * 0.75 * 20) / 20;
    if (v !== streakVal) {
      streakVal = v;
      streaks.style.opacity = v;
    }
  };

  function layoutOrbit() {
    orbit.layout(cards[0].offsetWidth);
    // keep the colour fill covering the screen if the window changes during a reveal
    if (S.state === 'reveal') placeBloom(window.innerWidth / 2, window.innerHeight / 2);
  }
  layoutOrbit();
  let resizeT;
  window.addEventListener('resize', () => {
    clearTimeout(resizeT);
    resizeT = setTimeout(layoutOrbit, 120);
  });

  const dust = new window.FX.Dust($('#dust'), 46);
  const confetti = new window.FX.Confetti($('#confetti'));

  // decode everything up front so no animation ever waits on an image
  const assetsReady = (async () => {
    const all = ['assets/kv-v3.jpg', 'assets/playleague.png'];
    for (const id of RING) for (const it of items(id)) all.push(it.src);
    for (const id of RING) all.push(asset(id, 'logo.png'), asset(id, 'art.jpg'));
    await preload([...new Set(all)]);
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
  })();

  /* ------------------------------------------------------------ */
  /* State                                                         */
  /* ------------------------------------------------------------ */

  function setState(name) {
    S.state = name;
    app.dataset.state = name;
    updateBlocker();
  }

  function armIdle() {
    clearTimeout(S.idleTimer);
    S.idleTimer = setTimeout(() => {
      if (S.state === 'idle' && !S.busy) toAttract();
    }, IDLE_TO_ATTRACT_MS);
  }

  function setFloorSpeed(rate) {
    for (const a of floorRings()) {
      if (a.updatePlaybackRate) a.updatePlaybackRate(rate);
      else a.playbackRate = rate;
    }
  }

  /* ------------------------------------------------------------ */
  /* Intro (after login / reload)                                  */
  /* ------------------------------------------------------------ */

  async function intro() {
    setState('idle');
    orbit.reset();
    orbit.hold();
    orbit.spotOn = false; // keep every card at rest while dealing
    orbit.spotAmt = 0;
    orbit.start();
    dust.start();
    const sc = $('#scene3d');
    anim(sc, [{ opacity: 0 }, { opacity: 1 }], { duration: 500 });
    anim($('#top'), [{ opacity: 0, transform: 'translateY(-24px)' }, { opacity: 1, transform: 'none' }], { duration: 900, delay: 200 });
    anim($('#dock'), [{ opacity: 0, transform: 'translateY(24px)' }, { opacity: 1, transform: 'none' }], { duration: 900, delay: 900 });

    // deal the cards out of a deck in the middle of the ring – the presented card lands last
    const n = cards.length;
    // farthest cards first, the front card last
    const offsets = Array.from({ length: n }, (_, o) => o).sort((a, b) => Math.min(b, n - b) - Math.min(a, n - a) || a - b);
    const sp = spring(110, 13);
    let lastEnd = 0;
    offsets.forEach((off, k) => {
      const i = (orbit.front + off) % n;
      const delay = 250 + k * 95;
      anim(cards[i], [
        { transform: `rotateY(${i * orbit.step}deg) translateZ(0px) translateY(0px) scale(0.3) rotateY(180deg)` },
        { transform: orbit.cardTransform(i, 0, 'rotateY(0deg)') },
      ], { duration: sp.duration, delay, easing: sp.easing });
      setTimeout(() => window.SFX.deal(k), delay);
      lastEnd = Math.max(lastEnd, delay + sp.duration);
    });
    await sleep(lastEnd + 60);
    if (S.state !== 'idle') return;
    cards.forEach((c) => settle(c));
    settle(sc, $('#top'), $('#dock'));
    orbit.spotOn = true; // the front card now rises into the light
    orbit.reset();
    armIdle();
  }

  /* ------------------------------------------------------------ */
  /* Spin                                                          */
  /* ------------------------------------------------------------ */

  function canSpin() {
    const s = S.snap;
    return S.state === 'idle' && !S.busy && S.online && s && !s.paused && s.totalRemaining > 0;
  }

  async function spin() {
    if (!canSpin()) {
      if (S.state === 'idle' && !S.busy) updateBlocker(true);
      return;
    }
    S.busy = true;
    clearTimeout(S.idleTimer);
    setState('spinning');
    window.SFX.unlock();
    window.SFX.press();
    setTimeout(() => window.SFX.whoosh(), 100);
    $('#spinBtn').disabled = true;
    orbit.spin();
    setFloorSpeed(2.6);
    anim($('#camera'), [{ transform: CAM_IDLE }, { transform: CAM_SPIN }], { duration: 1200, easing: EASE.inOut });

    let draw = null;
    try {
      const res = await api('/api/station/draw', { body: {}, timeout: 12000 });
      draw = res.draw;
    } catch (err) {
      if (err.code === 'PENDING' && err.data && err.data.draw) {
        draw = err.data.draw;
      } else {
        await orbit.abort();
        window.SFX.error();
        setFloorSpeed(1);
        anim($('#camera'), [{ transform: CAM_SPIN }, { transform: CAM_IDLE }], { duration: 600 });
        if (err.code === 'NETWORK') {
          try {
            const me = await api('/api/station/me', { timeout: 5000 });
            applySnapshot(me);
            if (me.pending) {
              const idx = ORDER.indexOf(me.pending.comboId);
              buildReveal(me.pending);
              return winSequence(me.pending, idx, { restored: true });
            }
          } catch (_) { /* still offline */ }
        }
        toast(err.message || 'Không quay được, thử lại.', 'error', 4000);
        orbit.reset();
        S.busy = false;
        applyAvailability();
        $('#spinBtn').disabled = false;
        setState('idle');
        armIdle();
        return;
      }
    }

    // prepare the reveal while the ring is still turning
    S.revealReady = buildReveal(draw);
    const idx = await orbit.land(draw.comboId);
    setFloorSpeed(1);
    await Promise.race([S.revealReady, sleep(1200)]);
    winSequence(draw, idx);
  }

  /* ------------------------------------------------------------ */
  /* Reveal build                                                  */
  /* ------------------------------------------------------------ */

  function buildReveal(draw) {
    const combo = COMBOS[draw.comboId];
    const rv = $('#reveal');
    rv.dataset.combo = draw.comboId;
    $('#bloom').dataset.combo = draw.comboId;
    const logo = $('#rvLogo');
    logo.src = asset(draw.comboId, 'logo.png');
    logo.alt = combo.name;
    $('#lootRow').innerHTML = items(draw.comboId)
      .map(
        (it, k) => `
        <div class="loot-slot" data-key="${it.key}" style="--k:${k}">
          <div class="loot">
            <div class="loot-inner">
              <div class="loot-face loot-front">
                <div class="lf-edge"></div>
                <div class="lf-bg"><div class="lf-rays"></div></div>
                <div class="lf-holo"></div>
                <div class="lf-img"><img src="${it.src}" alt="${esc(it.label)}" decoding="async"></div>
                <div class="lf-name">${esc(it.label)}</div>
                <div class="lf-sub">Quà tặng độc quyền</div>
                <div class="lf-shine"></div>
              </div>
              <div class="loot-face loot-back"><img src="assets/playleague.png" alt="" draggable="false"></div>
            </div>
            <div class="loot-flash"></div>
          </div>
        </div>`
      )
      .join('');
    $$('#lootRow .loot').forEach((el) => (el.style.opacity = '0'));
    const imgs = [logo, ...$$('#lootRow img')];
    return Promise.all(imgs.map((img) => (img.decode ? img.decode().catch(() => {}) : null)));
  }

  /** size/position the bloom circle so that, at scale 1, it covers the screen from (cx, cy) */
  function placeBloom(cx, cy) {
    const vw = window.innerWidth;
    const vhh = window.innerHeight;
    const r = Math.hypot(Math.max(cx, vw - cx), Math.max(cy, vhh - cy)) + 4;
    Object.assign($('#bloom').style, { width: `${r * 2}px`, height: `${r * 2}px`, left: `${cx - r}px`, top: `${cy - r}px` });
    return r;
  }

  function rectCenter(el) {
    const r = el.getBoundingClientRect();
    return { r, cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
  }

  /** transform that puts a gift card (laid out in its slot) exactly on top of the deck */
  function deckPose(slot, deck, k) {
    const { r, cx, cy } = rectCenter(slot);
    const s = deck.w / r.width;
    const jitter = (k - 1.5) * 1.4;
    return `translate(${(deck.cx - cx).toFixed(1)}px, ${(deck.cy - cy).toFixed(1)}px) scale(${s.toFixed(4)}) rotate(${jitter.toFixed(2)}deg)`;
  }
  const fanPose = (f) => `translate(0px, ${vh(f.dy).toFixed(1)}px) scale(1) rotate(${f.rot}deg)`;

  function shockwave(card, combo) {
    const { r, cx, cy } = rectCenter($('.face.front', card));
    const size = r.height * 1.25;
    const el = $('#shock');
    Object.assign(el.style, {
      width: `${size}px`,
      height: `${size}px`,
      left: `${cx - size / 2}px`,
      top: `${cy - size / 2}px`,
      boxShadow: `0 0 30px ${combo.colors.glow}, inset 0 0 30px ${combo.colors.glow}`,
    });
    settle(el);
    anim(el, [
      { opacity: 1, transform: 'scale(0.35)' },
      { opacity: 0, transform: 'scale(2.6)' },
    ], { duration: 850, easing: 'cubic-bezier(.1,.7,.3,1)' });
  }

  function shake() {
    const sc = $('#scene3d');
    anim(sc, [
      { transform: 'translate(0px, 0px)' },
      { transform: 'translate(-7px, 3px)' },
      { transform: 'translate(6px, -4px)' },
      { transform: 'translate(-4px, 2px)' },
      { transform: 'translate(2px, -1px)' },
      { transform: 'translate(0px, 0px)' },
    ], { duration: 360, easing: 'linear' });
    setTimeout(() => settle(sc), 380);
  }

  /** turn one gift card face-up: lift → spring flip → flash, star burst, chime, name, shine */
  function flipCard(slot, k, combo, fast) {
    return new Promise((resolve) => {
      const inner = $('.loot-inner', slot);
      const lift = fast ? 0 : 160;
      const sp = spring(fast ? 260 : 165, fast ? 24 : 16);
      if (lift) {
        anim(inner, [
          { transform: 'rotateY(180deg) translateZ(0px) scale(1)' },
          { transform: 'rotateY(180deg) translateZ(46px) scale(1.05)' },
        ], { duration: lift, easing: 'cubic-bezier(.3,0,.3,1)' });
      }
      setTimeout(() => {
        anim(inner, [
          { transform: `rotateY(180deg) translateZ(${lift ? 46 : 0}px) scale(${lift ? 1.05 : 1})` },
          { transform: 'rotateY(0deg) translateZ(0px) scale(1)' },
        ], { duration: sp.duration, easing: sp.easing });
        const edgeOn = Math.round(sp.duration * sp.half);
        setTimeout(() => {
          slot.classList.add('shown');
          anim($('.loot-flash', slot), [
            { opacity: 0, transform: 'translateZ(60px) scale(.45)' },
            { opacity: 1, transform: 'translateZ(60px) scale(1)', offset: 0.22 },
            { opacity: 0, transform: 'translateZ(60px) scale(1.3)' },
          ], { duration: 700, easing: 'ease-out' });
          const { cx, cy } = rectCenter(slot);
          confetti.burst({
            x: cx / window.innerWidth,
            y: cy / window.innerHeight,
            angle: -90,
            spread: 360,
            count: fast ? 22 : 40,
            power: 0.62,
            colors: combo.confetti,
            shapes: ['star', 'star', 'rect', 'ribbon'],
          });
          window.SFX.flip(k);
          anim($('.lf-name', slot), [
            { opacity: 0, transform: 'translateY(14px) scale(.75)' },
            { opacity: 1, transform: 'none' },
          ], { duration: 520, delay: 90, easing: EASE.pop });
          anim($('.lf-shine', slot), [
            { opacity: 1, transform: 'translateX(0)' },
            { opacity: 1, transform: 'translateX(330%)' },
          ], { duration: 750, delay: 140, easing: 'cubic-bezier(.3,.6,.3,1)' });
        }, edgeOn);
        setTimeout(resolve, edgeOn + (fast ? 40 : 160));
      }, lift);
    });
  }

  /* ------------------------------------------------------------ */
  /* Win: the card turns into a deck and deals the four gifts       */
  /* ------------------------------------------------------------ */

  async function winSequence(draw, idx, opts = {}) {
    // a draw of a retired combo (e.g. an old HEARTSTEEL draw still pending) has no card on the ring:
    // use the card in front as the vessel – it turns to its back before the gifts appear anyway
    if (idx < 0) idx = orbit.front;
    S.busy = true;
    S.current = draw;
    S.winner = idx;
    S.skip = false;
    setState('win');
    orbit.hold();
    if (opts.restored) orbit.snapTo(idx);
    const card = cards[idx];
    const combo = COMBOS[draw.comboId];
    cards.forEach((c, j) => c.classList.toggle('front', j === idx));
    card.classList.add('winner');
    $('#doneBtn').disabled = true;
    if (!opts.restored) {
      window.SFX.lock();
      shockwave(card, combo);
      shake();
    }
    await sleep(opts.restored ? 150 : 620);

    // 1) the ring opens; the winner comes forward with a one-and-a-half turn and shows its back
    const pull = orbit.R * 0.55;
    const T1 = 1150;
    cards.forEach((c, i) => {
      if (i === idx) {
        anim(c, [
          { transform: orbit.cardTransform(i, 0, 'rotateY(0deg)') },
          { transform: orbit.cardTransform(i, pull, 'rotateY(540deg)') },
        ], { duration: T1, easing: 'cubic-bezier(.45,0,.15,1)' });
      } else {
        anim(c, [{ transform: orbit.cardTransform(i) }, { transform: orbit.cardTransform(i, orbit.R * 0.8) }], { duration: 900, easing: EASE.inOut });
        c.querySelectorAll('.face, .card-slab').forEach((f) => anim(f, [{ opacity: 1 }, { opacity: 0 }], { duration: 650, easing: 'ease-in' }));
      }
    });
    anim($('#top'), [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-30px)' }], { duration: 450, easing: EASE.in });
    anim($('#dock'), [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(30px)' }], { duration: 450, easing: EASE.in });
    anim($('#floor'), [{ opacity: 1 }, { opacity: 0 }], { duration: 700 });
    window.SFX.riser(1.1);
    setTimeout(() => window.SFX.whoosh(), 250);
    await sleep(T1 + 40);

    // 2) the colour blooms out of the card; header comes in; the card back becomes a deck of four
    const back = rectCenter($('.face.back', card));
    const deck = { cx: back.cx, cy: back.cy, w: back.r.width };
    S.deck = deck;
    const r = placeBloom(deck.cx, deck.cy);
    const bloom = $('#bloom');
    S.bloomS0 = (deck.w * 0.92) / (2 * r);
    settle(bloom);
    anim(bloom, [
      { transform: `scale(${S.bloomS0})`, opacity: 0 },
      { transform: `scale(${S.bloomS0 * 1.04})`, opacity: 1, offset: 0.08 },
      { transform: 'scale(1)', opacity: 1 },
    ], { duration: 1000, easing: EASE.inOut });

    const rv = $('#reveal');
    rv.classList.add('on');
    anim($('.rv-pattern'), [{ opacity: 0 }, { opacity: 1 }], { duration: 900, delay: 500 });
    anim($('.rv-rays'), [{ opacity: 0, transform: 'rotate(-25deg) scale(.7)' }, { opacity: 0.75, transform: 'none' }], { duration: 1500, delay: 400 });
    anim($('.rv-spot'), [{ opacity: 0 }, { opacity: 1 }], { duration: 900, delay: 600 });
    anim($('.rv-kicker'), [{ opacity: 0, transform: 'translateY(-24px)' }, { opacity: 1, transform: 'none' }], { duration: 700, delay: 350 });
    const logoSp = spring(150, 14);
    anim($('.rv-logo-slot'), [{ opacity: 0, transform: 'scale(2.2)' }, { opacity: 1, transform: 'none' }], { duration: logoSp.duration, delay: 550, easing: logoSp.easing });
    anim($('.rv-logo-flare'), [
      { opacity: 0, transform: 'scale(.3)' },
      { opacity: 0.9, transform: 'scale(1)', offset: 0.25 },
      { opacity: 0, transform: 'scale(1.5)' },
    ], { duration: 1100, delay: 650, easing: 'ease-out' });

    const slots = $$('#lootRow .loot-slot');
    const f = fan();
    slots.forEach((slot, k) => {
      const loot = $('.loot', slot);
      loot.style.opacity = '';
      const from = deckPose(slot, deck, k);
      // the stack appears exactly over the card back…
      anim(loot, [{ opacity: 0, transform: from }, { opacity: 1, transform: from }], { duration: 120 });
    });
    // …then fans out, card by card, on a spring
    const fanSp = spring(125, 14);
    slots.forEach((slot, k) => {
      const delay = 380 + k * 95;
      anim($('.loot', slot), [{ transform: deckPose(slot, deck, k) }, { transform: fanPose(f[k]) }], {
        duration: fanSp.duration,
        delay,
        easing: fanSp.easing,
        composite: 'replace',
      });
      setTimeout(() => window.SFX.deal(k), delay);
    });
    await sleep(380 + 3 * 95 + Math.round(fanSp.duration * 0.75));

    // 3) turn the gifts face-up one by one (tap anywhere to speed it up)
    anim($('#rvSkip'), [{ opacity: 0 }, { opacity: 0.85 }], { duration: 400 });
    for (let k = 0; k < slots.length; k++) {
      await flipCard(slots[k], k, combo, S.skip);
      await sleep(S.skip ? 40 : 260);
    }
    anim($('#rvSkip'), [{ opacity: 0.85 }, { opacity: 0 }], { duration: 250 });

    // 4) finale
    window.SFX.win();
    const pal = combo.confetti;
    confetti.burst({ x: 0.02, y: 1.02, angle: -62, spread: 40, count: 110, power: 1.35, colors: pal });
    confetti.burst({ x: 0.98, y: 1.02, angle: -118, spread: 40, count: 110, power: 1.35, colors: pal });
    setTimeout(() => confetti.rain(pal, 2.5), 500);
    slots.forEach((slot, k) => {
      const inner = $('.loot-inner', slot);
      settle(inner);
      anim(inner, [
        { transform: 'none' },
        { transform: 'translateZ(40px) scale(1.06)', offset: 0.4 },
        { transform: 'none' },
      ], { duration: 620, delay: k * 70, easing: 'cubic-bezier(.3,0,.3,1)' });
      setTimeout(() => {
        settle(inner);
        slot.classList.add('floating');
      }, 650 + k * 70);
    });
    anim($('.rv-rays'), [{ opacity: 0.75 }, { opacity: 1 }], { duration: 600 });
    const btnSp = spring(160, 15);
    anim($('#doneBtn'), [{ opacity: 0, transform: 'translateY(26px) scale(.9)' }, { opacity: 1, transform: 'none' }], {
      duration: btnSp.duration,
      delay: 450,
      easing: btnSp.easing,
    });
    await sleep(500);
    setState('reveal');
    if (opts.restored) toast('Khôi phục lượt quay chưa hoàn tất', 'info', 3500);
    setTimeout(() => ($('#doneBtn').disabled = false), 450);
  }

  /* ------------------------------------------------------------ */
  /* Continue: gifts fold back into the deck, the card rejoins      */
  /* the ring (faster than it came out)                             */
  /* ------------------------------------------------------------ */

  async function returnSequence() {
    setState('returning');
    const idx = S.winner;
    const card = cards[idx];
    const rv = $('#reveal');
    const bloom = $('#bloom');
    const slots = $$('#lootRow .loot-slot');
    const f = fan();

    anim($('#doneBtn'), [{ opacity: 1 }, { opacity: 0 }], { duration: 180 });
    ['.rv-kicker', '.rv-logo-slot'].forEach((s) => anim($(s), [{ opacity: 1 }, { opacity: 0 }], { duration: 260, easing: EASE.in }));
    ['.rv-pattern', '.rv-rays', '.rv-spot'].forEach((s) => anim($(s), [{ opacity: 1 }, { opacity: 0 }], { duration: 420 }));
    confetti.clear();
    window.SFX.whoosh();

    const back = rectCenter($('.face.back', card));
    const deck = { cx: back.cx, cy: back.cy, w: back.r.width };
    slots.forEach((slot, k) => {
      const inner = $('.loot-inner', slot);
      const loot = $('.loot', slot);
      // start from the current sway pose so nothing jumps
      const cur = getComputedStyle(inner).transform;
      slot.classList.remove('floating');
      settle(inner);
      const to = deckPose(slot, deck, k);
      anim(inner, [{ transform: !cur || cur === 'none' ? 'rotateY(0deg)' : cur }, { transform: 'rotateY(180deg)' }], { duration: 380, delay: k * 40, easing: EASE.inOut });
      anim(loot, [
        { opacity: 1, transform: fanPose(f[k]) },
        { opacity: 1, transform: to, offset: 0.85 },
        { opacity: 0, transform: to },
      ], { duration: 520, delay: k * 40, easing: EASE.in });
    });
    await sleep(520 + 3 * 40);

    // the colour folds back into the card
    const r = placeBloom(deck.cx, deck.cy);
    S.bloomS0 = (deck.w * 0.92) / (2 * r);
    settle(bloom);
    anim(bloom, [
      { transform: 'scale(1)', opacity: 1 },
      { transform: `scale(${S.bloomS0})`, opacity: 1, offset: 0.88 },
      { transform: `scale(${S.bloomS0 * 0.96})`, opacity: 0 },
    ], { duration: 760, easing: EASE.inOut });
    await sleep(720);
    rv.classList.remove('on');

    // the card turns face-up and rejoins the ring
    const pull = orbit.R * 0.55;
    cards.forEach((c, i) => {
      settle(c);
      if (i === idx) {
        anim(c, [
          { transform: orbit.cardTransform(i, pull, 'rotateY(180deg)') },
          { transform: orbit.cardTransform(i, 0, 'rotateY(360deg)') },
        ], { duration: 900, easing: EASE.inOut });
      } else {
        anim(c, [{ transform: orbit.cardTransform(i, orbit.R * 0.8) }, { transform: orbit.cardTransform(i) }], { duration: 950, easing: EASE.out });
        c.querySelectorAll('.face, .card-slab').forEach((el) => {
          settle(el);
          anim(el, [{ opacity: 0 }, { opacity: 1 }], { duration: 750, delay: 100 });
        });
      }
    });
    card.classList.remove('winner');
    anim($('#top'), [{ opacity: 0, transform: 'translateY(-30px)' }, { opacity: 1, transform: 'none' }], { duration: 700, delay: 250 });
    anim($('#dock'), [{ opacity: 0, transform: 'translateY(30px)' }, { opacity: 1, transform: 'none' }], { duration: 700, delay: 350 });
    anim($('#floor'), [{ opacity: 0 }, { opacity: 1 }], { duration: 800, delay: 200 });
    anim($('#camera'), [{ transform: CAM_SPIN }, { transform: CAM_IDLE }], { duration: 1000, easing: EASE.inOut });

    await sleep(1000);
    cards.forEach((c) => {
      settle(c);
      c.querySelectorAll('.face, .card-slab').forEach((el) => settle(el));
    });
    settle($('#top'), $('#dock'), $('#floor'), $('#camera'), bloom, $('#doneBtn'), $('#rvSkip'), $('#shock'));
    ['.rv-kicker', '.rv-logo-slot', '.rv-logo-flare', '.rv-pattern', '.rv-rays', '.rv-spot'].forEach((s) => settle($(s)));
    $('#lootRow').innerHTML = '';
    S.current = null;
    S.busy = false;
    orbit.reset();
    // the round is over: stamp any combo that just sold out
    setTimeout(applyAvailability, 150);
    $('#spinBtn').disabled = false;
    setState('idle');
    armIdle();
  }

  async function finishReveal() {
    if (S.state !== 'reveal' || S.acking) return;
    const done = $('#doneBtn');
    if (done.disabled) return;
    S.acking = true;
    done.disabled = true;
    window.SFX.press();
    try {
      if (S.current) await api(`/api/station/draws/${S.current.id}/ack`, { body: {}, timeout: 8000 });
    } catch (err) {
      if (err.status !== 404) {
        toast(err.message || 'Không xác nhận được, thử lại.', 'error');
        done.disabled = false;
        S.acking = false;
        return;
      }
    }
    S.acking = false;
    returnSequence();
  }

  /* ------------------------------------------------------------ */
  /* Attract (KV) – the ring sinks into the KV platform             */
  /* ------------------------------------------------------------ */

  const SUNK = 'translateY(27vh) scale(.3)'; // into the platform of the KV (~78% down)

  async function toAttract() {
    if (S.state !== 'idle' || S.busy) return;
    setState('to-attract');
    const at = $('#attract');
    at.classList.add('on');
    anim($('#scene3d'), [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: SUNK }], { duration: 1400, easing: EASE.inOut });
    anim($('#top'), [{ opacity: 1 }, { opacity: 0 }], { duration: 500 });
    anim($('#dock'), [{ opacity: 1 }, { opacity: 0 }], { duration: 500 });
    anim($('#kvImg'), [{ opacity: 0, transform: 'scale(1.45)' }, { opacity: 1, transform: 'none' }], { duration: 1700, delay: 200, easing: EASE.out });
    await sleep(1950);
    if (S.state !== 'to-attract') return;
    orbit.stopLoop();
    dust.stop();
    setState('attract');
  }

  async function fromAttract() {
    if (S.state !== 'attract') return;
    setState('from-attract');
    window.SFX.unlock();
    window.SFX.whoosh();
    orbit.reset();
    orbit.start();
    dust.start();
    anim($('#kvImg'), [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(1.5)' }], { duration: 1200, easing: EASE.in });
    anim($('#scene3d'), [{ opacity: 0, transform: SUNK }, { opacity: 1, transform: 'none' }], { duration: 1400, delay: 250, easing: EASE.out });
    anim($('#top'), [{ opacity: 0 }, { opacity: 1 }], { duration: 700, delay: 900 });
    anim($('#dock'), [{ opacity: 0 }, { opacity: 1 }], { duration: 700, delay: 1000 });
    await sleep(1750);
    $('#attract').classList.remove('on');
    settle($('#scene3d'), $('#top'), $('#dock'), $('#kvImg'));
    setState('idle');
    armIdle();
  }

  /* ------------------------------------------------------------ */
  /* Snapshot / blockers                                           */
  /* ------------------------------------------------------------ */

  /**
   * Stamp "HẾT QUÀ" on sold-out cards. Frozen while a round is in progress so the card
   * being won is never stamped mid-spin; applied (with a stamp animation) once it ends.
   */
  function applyAvailability() {
    const snap = S.snap;
    if (!snap || S.busy) return;
    const avail = Object.fromEntries(snap.combos.map((c) => [c.id, c.available]));
    cards.forEach((c) => c.classList.toggle('out', avail[c.dataset.combo] === false));
  }

  function applySnapshot(snap) {
    S.snap = snap;
    $('#hudName').textContent = snap.station ? snap.station.name : '—';
    applyAvailability();
    renderMenu();
    updateBlocker();

    if (snap.pending && !S.busy && (S.state === 'idle' || S.state === 'attract')) {
      const idx = ORDER.indexOf(snap.pending.comboId);
      S.busy = true;
      const go = async () => {
        if (S.state === 'attract') {
          $('#attract').classList.remove('on');
          settle($('#scene3d'), $('#top'), $('#dock'), $('#kvImg'));
          orbit.start();
          dust.start();
        }
        await Promise.race([buildReveal(snap.pending), sleep(1200)]);
        winSequence(snap.pending, idx, { restored: true });
      };
      go();
    }
    if (S.state === 'reveal' && S.current && !S.acking) {
      if (!snap.pending || snap.pending.id !== S.current.id) {
        S.current = null; // voided / confirmed from the dashboard
        $('#doneBtn').disabled = false;
      }
    }
  }

  function updateBlocker(force) {
    const b = $('#blocker');
    let kind = null;
    if ((S.state === 'idle' || S.state === 'attract') && !S.busy) {
      if (!S.online) kind = 'offline';
      else if (S.snap && S.snap.paused) kind = 'paused';
      else if (S.snap && S.snap.totalRemaining <= 0) kind = 'empty';
    }
    if (!S.busy) $('#spinBtn').disabled = !!kind;
    if (!kind) {
      b.hidden = true;
      return;
    }
    const msg = {
      offline: ['i-wifi-off', 'Mất kết nối', 'Đang kết nối lại máy chủ… Vui lòng chờ.'],
      paused: ['i-pause', 'Tạm dừng quay', 'Vui lòng chờ trong giây lát, chương trình sẽ tiếp tục ngay.'],
      empty: ['i-gift', 'Đã hết quà', 'Toàn bộ combo quà đã được trao. Cảm ơn bạn đã tham gia!'],
    }[kind];
    $('#blockerIcon').innerHTML = `<use href="#${msg[0]}"/>`;
    $('#blockerTitle').textContent = msg[1];
    $('#blockerText').textContent = msg[2];
    if (b.hidden || force) {
      b.hidden = false;
      const card = b.firstElementChild;
      card.style.animation = 'none';
      void card.offsetWidth;
      card.style.animation = '';
    }
  }

  function setOnline(on) {
    S.online = on;
    $('#hudDot').classList.toggle('on', on);
    $('#connBanner').hidden = on || S.state === 'login' || S.state === 'boot';
    updateBlocker();
  }

  /* ------------------------------------------------------------ */
  /* Session                                                       */
  /* ------------------------------------------------------------ */

  function connect() {
    if (S.es) S.es.close();
    S.es = stream('/api/station/stream', {
      state: applySnapshot,
      revoked: (d) => logoutLocal(d && d.reason),
      status: setOnline,
      closed: async () => {
        try {
          await api('/api/station/me', { timeout: 5000 });
          return true;
        } catch (err) {
          if (err.status === 401) {
            logoutLocal('Phiên đăng nhập đã hết hạn hoặc bị thu hồi.');
            return false;
          }
          return true;
        }
      },
    });
  }

  function resetStage() {
    document.getAnimations().forEach((a) => {
      if (a.effect && a.effect.target && a.effect.target.closest && a.effect.target.closest('#app')) {
        // keep the CSS keyframe loops, drop the scripted transitions
        if (!(a instanceof CSSAnimation)) a.cancel();
      }
    });
    $('#lootRow').innerHTML = '';
    $('#reveal').classList.remove('on');
    $('#attract').classList.remove('on');
    cards.forEach((c) => {
      c.classList.remove('winner');
    });
    S.skip = false;
    orbit.spotOn = true;
    confetti.clear();
    orbit.reset();
  }

  function logoutLocal(reason) {
    if (S.es) {
      S.es.close();
      S.es = null;
    }
    clearTimeout(S.idleTimer);
    S.busy = false;
    S.current = null;
    S.snap = null;
    resetStage();
    setOnline(false);
    $('#connBanner').hidden = true;
    $('#menu').hidden = true;
    setState('login');
    if (reason) {
      $('#loginErr').textContent = reason;
      toast(reason, 'error', 5000);
    }
  }

  async function boot() {
    try {
      const me = await api('/api/station/me', { timeout: 8000 });
      S.online = true;
      await Promise.race([assetsReady, sleep(3000)]);
      layoutOrbit();
      if (me.pending) {
        // straight back into the unfinished reveal
        S.snap = me;
        orbit.start();
        dust.start();
        S.busy = true;
        setState('idle');
        applySnapshot(me);
        await Promise.race([buildReveal(me.pending), sleep(1200)]);
        winSequence(me.pending, ORDER.indexOf(me.pending.comboId), { restored: true });
      } else {
        applySnapshot(me);
        intro();
      }
      connect();
    } catch (err) {
      setState('login');
      if (err.status !== 401) {
        $('#loginErr').textContent = 'Không kết nối được máy chủ. Kiểm tra mạng rồi tải lại trang.';
        setTimeout(boot, 4000);
      }
    }
  }

  $('#loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    const btn = f.querySelector('button');
    $('#loginErr').textContent = '';
    btn.disabled = true;
    try {
      await api('/api/station/login', { body: { username: f.username.value.trim(), password: f.password.value } });
      f.password.value = '';
      window.SFX.unlock();
      window.SFX.press();
      await boot();
    } catch (err) {
      $('#loginErr').textContent = err.message;
      window.SFX.error();
    } finally {
      btn.disabled = false;
    }
  });

  /* ------------------------------------------------------------ */
  /* Operator menu                                                 */
  /* ------------------------------------------------------------ */

  function renderMenu() {
    const s = S.snap;
    if (!s) return;
    $('#menuStation').innerHTML = `Máy: <b>${esc(s.station ? s.station.name : '')}</b> · ${S.online ? 'Đang kết nối' : 'Mất kết nối'}${s.paused ? ' · <b style="color:var(--warn)">ĐANG TẠM DỪNG</b>' : ''}`;
    $('#menuStock').innerHTML =
      s.combos
        .map((c) => `<div class="row" style="--c:${COMBOS[c.id] ? COMBOS[c.id].colors.glow : '#fff'}"><span>${esc(c.name)}</span><b>${c.remaining}</b></div>`)
        .join('') + `<div class="row total"><span>Tổng còn lại</span><b>${s.totalRemaining}</b></div>`;
    $('#soundBtn').innerHTML = window.SFX.muted
      ? '<svg aria-hidden="true"><use href="#i-mute"/></svg><span>Âm thanh: Tắt</span>'
      : '<svg aria-hidden="true"><use href="#i-sound"/></svg><span>Âm thanh: Bật</span>';
  }

  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {});
  }

  function toggleMute() {
    window.SFX.setMuted(!window.SFX.muted);
    renderMenu();
    toast(window.SFX.muted ? 'Đã tắt âm thanh' : 'Đã bật âm thanh');
  }

  $('#menuBtn').addEventListener('click', (e) => {
    e.stopPropagation();
    renderMenu();
    $('#menu').hidden = false;
  });
  $('#menuClose').addEventListener('click', () => ($('#menu').hidden = true));
  $('#menu').addEventListener('click', (e) => {
    if (e.target.id === 'menu') $('#menu').hidden = true;
  });
  $('#fsBtn').addEventListener('click', toggleFullscreen);
  $('#soundBtn').addEventListener('click', toggleMute);
  $('#logoutBtn').addEventListener('click', async () => {
    if (S.busy) return toast('Hãy hoàn tất lượt quay hiện tại trước khi đăng xuất.', 'error');
    if (!confirm('Đăng xuất máy quay này?')) return;
    try { await api('/api/station/logout', { body: {} }); } catch (_) { /* ignore */ }
    logoutLocal();
  });

  /* ------------------------------------------------------------ */
  /* Input                                                         */
  /* ------------------------------------------------------------ */

  $('#spinBtn').addEventListener('click', spin);
  // tap anywhere while the gift cards are being turned over → turn the rest quickly
  $('#reveal').addEventListener('click', () => {
    if (S.state === 'win') S.skip = true;
  });
  $('#doneBtn').addEventListener('click', finishReveal);
  $('#attract').addEventListener('click', fromAttract);

  document.addEventListener('keydown', (e) => {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
    if (!$('#menu').hidden) {
      if (e.key === 'Escape') $('#menu').hidden = true;
      return;
    }
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      if (e.repeat) return;
      if (S.state === 'attract') fromAttract();
      else if (S.state === 'idle') spin();
      else if (S.state === 'reveal') finishReveal();
      else if (S.state === 'win') S.skip = true;
    } else if (e.key === 'f' || e.key === 'F') {
      toggleFullscreen();
    } else if (e.key === 'm' || e.key === 'M') {
      toggleMute();
    }
  });

  document.addEventListener('contextmenu', (e) => e.preventDefault());
  document.addEventListener('gesturestart', (e) => e.preventDefault());

  async function wakeLock() {
    try {
      if ('wakeLock' in navigator) await navigator.wakeLock.request('screen');
    } catch (_) { /* needs https */ }
  }
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && wakeLock());
  wakeLock();

  boot();
})();
