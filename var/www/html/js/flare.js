/*
 * Weather flare (work item 9): subtle frost / rain / snow / leaves drawn on canvases BEHIND all content.
 *
 * - #flare-frost: static frost image at the screen edges (img/flare/frost.png, 1360x768, transparent centre). Only its
 *   opacity changes, from the temperature: 0 above 0 C, 0.15 at 0 C up to 0.5 at -10 C, faded over FROST_FADE_S.
 * - #flare-fx:    rain / snow / leaves, timer-paced (default 24 fps), half resolution, scaled up by CSS. The buffer is
 *   sized from the canvas's own on-screen box (ResizeObserver + resize), drawn with the exact buffer/box scale and
 *   cleared in buffer pixels, so a fractional size (odd CSS height, devicePixelRatio 1.25) leaves no uncleared row.
 * - No loop at all when nothing animated is active, when the page is hidden, or while the night shade is on.
 * - Off switches: php/flare.local.json ("enabled": false, re-read every 5 min) and ?flare=off.
 * - Self-throttle: if frames run long or late in two 5-s windows in a row, halve the frame rate; below 6 fps switch the
 *   animation off. Windows with a pause (hidden/occluded tab, gap > 0.5 s) or an unfocused window are not judged.
 * - #flare-front (clock interaction, see below): rain beads and packed snow caps on the clock digits, drawn just over
 *   the clock (z-index 50: under the night shade and alerts). Off switch: "effects": { "clock": false }.
 *
 * Test mode (prototype / measurements): ?flare=test&effect=rain|snow|leaves|frost|all&fps=24&res=0.5&intensity=1
 * forces the effect(s) at the given intensity and ignores the weather data; &temp=-3 sets the frost level from a
 * temperature instead (no fade in test mode). Clock interaction is on in test mode too (&clockfx=0 switches it off).
 */
(function () {
  'use strict';

  const DEFAULTS = {
    enabled: true, max_fps: 24, resolution: 0.5, intensity: 1,
    effects: { frost: true, rain: true, snow: true, leaves: true, clock: true },
  };
  // Thresholds (approved): frost at <= 0 C; leaves at >= 36 km/h sustained or >= 54 km/h gusts (10 / 15 m/s).
  const FROST_C = 0, FROST_FULL_C = -10, LEAF_WIND = 10, LEAF_GUST = 15, LEAF_FULL = 20;
  const RAIN_ICONS = /^(09|10|11)/, SNOW_ICONS = /^13/, RAIN_DESC = /rain|drizzle|shower|thunder/i, SNOW_DESC = /snow|sleet/i;
  const MAX_DRAWN_ALPHA = { leaves: 0.35 };
  // Rain look (rain only; the global intensity knob scales count/speed, not this). Widths are CSS px: the canvas is
  // drawn at half resolution, so width 1 is a 0.5-px canvas line, i.e. a faint 2-px smear on screen after scaling.
  // alpha: [lo, hi] per streak, drawn in 3 buckets (3 strokes per frame); len: [lo, hi] px before the speed factor.
  const RAIN = { width: 2, alpha: [0.17, 0.26], len: [10, 20], rgb: '190,205,225' };  // 3x (2026-12-14); 1x was width 1, alpha .10-.18, len 8-16, 170,190,215
  // Snow look (snow only; count and fall speed are not set here). r: [lo, hi] flake radius in CSS px; alpha: [lo, hi] per
  // flake, drawn in 3 buckets (3 fills per frame). Keep alpha[1] <= 0.46: a flake then never gets brighter than the
  // #777 text.
  const SNOW = { r: [1.3, 2.4], alpha: [0.34, 0.42], rgb: '230,236,244' };  // 2x (2026-12-26, measured 2.0x flake contrast); 1x was r .9-1.8, alpha .28, 225,232,240
  // Frost image opacity: FROST_MIN at 0 C .. FROST_MAX at FROST_FULL_C; changes fade over FROST_FADE_S seconds and are
  // ignored below FROST_STEP (so a 0.1 C wobble doesn't start a new fade every 5 min).
  const FROST_MIN = 0.15, FROST_MAX = 0.5, FROST_FADE_S = 180, FROST_STEP = 0.02;

  const qs = new URLSearchParams(location.search);
  const mode = (qs.get('flare') || '').toLowerCase();               // '', 'off', 'test'
  const test = mode === 'test';

  let cfg = DEFAULTS;
  let want = { frost: 0, rain: 0, snow: 0, leaves: 0, windX: 0, windSpeed: 0 }; // 0..1 levels
  let fx, fctx, frost, W = 0, H = 0, res = 0.5;
  let fps = 24, timer = null, lastT = 0, disabled = false;
  let drops = [], flakes = [], leaves = [];
  const stats = { frames: 0, drawMs: [], gaps: [], since: performance.now(), throttled: [] };

  // ---------- helpers ----------
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const rnd = (a, b) => a + Math.random() * (b - a);

  function shadeOn() {
    const s = document.querySelector('.shade');
    return !!s && s.style.display === 'block' && s.style.opacity === '1';
  }

  // ---------- data ----------
  function levelsFromWeather(c) {
    // currently.json (call.sh): top-level "icon" (OWM code, e.g. "10d"), "weather" = description ("Light rain"),
    // "rain"/"snow" = OWM {"1h": mm} or null
    const icon = String(c.icon || (c.weather && c.weather.icon) || ''), desc = typeof c.weather === 'string' ? c.weather : '';
    const rain = Number((c.rain && c.rain['1h']) || 0), snow = Number((c.snow && c.snow['1h']) || 0);
    const wind = Number(c.wind_speed || 0), gust = Number(c.wind_gust || 0), deg = Number(c.wind_deg || 0);
    const temp = Number(c.temp);
    const l = { frost: 0, rain: 0, snow: 0, leaves: 0 };
    if (Number.isFinite(temp) && temp <= FROST_C) l.frost = clamp((FROST_C - temp) / (FROST_C - FROST_FULL_C), 0, 1) || 0.001;
    // 40 streaks + 60 per mm/h (max 300) -> level 0..1 over 0..4.33 mm/h; icon alone = light rain
    if (rain > 0 || RAIN_ICONS.test(icon) || RAIN_DESC.test(desc)) l.rain = clamp(Math.max(rain, 0.2) / 4.33, 0.001, 1);
    if (snow > 0 || SNOW_ICONS.test(icon) || SNOW_DESC.test(desc)) l.snow = clamp(Math.max(snow, 0.2) / 4.33, 0.001, 1);
    if (wind >= LEAF_WIND || gust >= LEAF_GUST) {
      l.leaves = clamp((Math.max(wind, gust - (LEAF_GUST - LEAF_WIND)) - LEAF_WIND) / (LEAF_FULL - LEAF_WIND), 0, 1) || 0.001;
    }
    // wind_deg is where the wind comes FROM; motion goes the other way. East = right, like the vane.
    return Object.assign(l, { windX: -Math.sin(deg * Math.PI / 180), windSpeed: wind, temp: Number.isFinite(temp) ? temp : null });
  }

  function testLevels() {
    const e = (qs.get('effect') || 'all').split(','), lvl = clamp(Number(qs.get('intensity') || 1), 0, 1);
    const on = k => (e.includes(k) || e.includes('all')) ? lvl : 0;
    const frostLvl = qs.has('temp') ? levelsFromWeather({ temp: Number(qs.get('temp')) }).frost : on('frost');
    return { frost: frostLvl, rain: on('rain'), snow: on('snow'), leaves: on('leaves'),
             windX: Number(qs.get('windx') || 0.6), windSpeed: Number(qs.get('wind') || 12),
             temp: qs.has('temp') ? Number(qs.get('temp')) : null };
  }

  async function refresh() {
    try {
      const r = await fetch('php/flare.php', { cache: 'no-store' });
      cfg = r.ok ? Object.assign({}, DEFAULTS, await r.json()) : DEFAULTS;
    } catch (_) { cfg = DEFAULTS; }
    cfg.effects = Object.assign({}, DEFAULTS.effects, cfg.effects || {});
    const cfx = CFX_OK && (test || cfg.enabled !== false) && cfg.effects.clock !== false;
    if (CFX_ON && !cfx) cfxReset();
    CFX_ON = cfx;
    if (test) {
      cfg.enabled = true;
      if (qs.has('fps')) cfg.max_fps = Number(qs.get('fps'));
      if (qs.has('res')) cfg.resolution = Number(qs.get('res'));
      want = testLevels();
    } else {
      try {
        const r = await fetch('json/currently.json', { cache: 'no-store' });
        if (r.ok) want = levelsFromWeather(await r.json());
      } catch (_) { /* keep last levels */ }
    }
    const k = clamp(Number(cfg.intensity) || 0, 0, 1);
    for (const e of ['frost', 'rain', 'snow', 'leaves']) {
      if (!cfg.enabled || mode === 'off' || !cfg.effects[e]) want[e] = 0; else if (!test) want[e] *= k;
    }
    apply();
  }

  // ---------- setup ----------
  // the canvas's own box (CSS px, may be fractional), not innerWidth/innerHeight (which include scrollbars)
  function boxSize() { const b = fx.getBoundingClientRect(); return [b.width || window.innerWidth, b.height || window.innerHeight]; }
  let SX = 0.5, SY = 0.5;
  function sizeCanvases() {
    res = clamp(Number(cfg.resolution) || 0.5, 0.25, 1);
    [W, H] = boxSize();
    fx.width = Math.max(1, Math.round(W * res)); fx.height = Math.max(1, Math.round(H * res));
    SX = fx.width / W; SY = fx.height / H;                   // exact buffer/box scale (draw in CSS pixels)
    fctx.setTransform(SX, 0, 0, SY, 0, 0);
  }
  function sizeChanged() {
    const [w, h] = boxSize();
    return Math.abs(w - W) > 0.5 || Math.abs(h - H) > 0.5 || res !== clamp(Number(cfg.resolution) || 0.5, 0.25, 1);
  }
  function clearFx() {                                       // whole buffer, in buffer pixels
    fctx.setTransform(1, 0, 0, 1, 0, 0); fctx.clearRect(0, 0, fx.width, fx.height); fctx.setTransform(SX, 0, 0, SY, 0, 0);
  }
  function onResize() {
    if (!sizeChanged()) return;
    sizeCanvases(); apply(); clockText = '';                // clock mask/front canvas re-measured on the next step
    if (timer === null) stop();                              // loop stopped: clear the old picture, repaint caps
  }

  function apply() {
    if (sizeChanged()) sizeCanvases();
    setFrost(want.frost);
    const nRain = want.rain ? Math.round(40 + 260 * want.rain) : 0;      // 40 .. 300
    const nSnow = want.snow ? Math.round(40 + 260 * want.snow) : 0;
    const nLeaf = want.leaves ? Math.round(3 + 9 * want.leaves) : 0;     // 3 .. 12
    resize(drops, nRain, newDrop); resize(flakes, nSnow, newFlake); resize(leaves, nLeaf, newLeaf);
    fps = clamp(Number(cfg.max_fps) || 24, 1, 60);
    animate();
  }

  function resize(arr, n, make) {
    while (arr.length > n) arr.pop();
    while (arr.length < n) arr.push(make(true));
  }

  // ---------- frost (static image, opacity only) ----------
  let frostOpacity = -1;
  function setFrost(level) {
    const o = level > 0 ? FROST_MIN + (FROST_MAX - FROST_MIN) * clamp(level, 0, 1) : 0;
    if (frostOpacity >= 0 && Math.abs(o - frostOpacity) < FROST_STEP && (o > 0) === (frostOpacity > 0)) return;
    // first value after page load (and test mode): set at once; later changes fade slowly
    frost.style.transition = (frostOpacity < 0 || test) ? 'none' : `opacity ${FROST_FADE_S}s linear`;
    if (o > 0) frost.classList.add('loaded');                // the 1.2 MB image is only fetched once frost is needed
    frostOpacity = o;
    frost.style.opacity = o.toFixed(3);
  }

  // ---------- particles ----------
  function newDrop(anywhere) {
    const sp = 0.6 + want.rain * 0.6;
    return { x: rnd(-W * 0.2, W * 1.2), y: anywhere ? rnd(-H, H) : rnd(-60, -10),
             v: rnd(420, 700) * sp, len: rnd(RAIN.len[0], RAIN.len[1]) * sp, a: rnd(0, 1) };
  }
  function newFlake(anywhere) {
    return { x: rnd(0, W), y: anywhere ? rnd(-H, H) : rnd(-20, -4), v: rnd(25, 60), r: rnd(SNOW.r[0], SNOW.r[1]),
             ph: rnd(0, 6.28), a: rnd(0, 1) };
  }
  const LEAF_COLOURS = ['107,90,58', '90,74,46', '79,90,52', '110,70,48'];
  function newLeaf(anywhere) {
    const dir = want.windX >= 0 ? 1 : -1;
    return { x: anywhere ? rnd(0, W) : (dir > 0 ? rnd(-60, -20) : rnd(W + 20, W + 60)), y: rnd(0, H),
             vx: dir * rnd(60, 140) * (0.7 + 0.6 * want.leaves), vy: rnd(-8, 18), rot: rnd(0, 6.28), vr: rnd(-1.5, 1.5),
             s: rnd(5, 8), ph: rnd(0, 6.28), c: LEAF_COLOURS[Math.floor(Math.random() * LEAF_COLOURS.length)],
             a: rnd(0.22, MAX_DRAWN_ALPHA.leaves) };
  }

  function step(dt) {
    const tilt = clamp(want.windX * want.windSpeed / 15, -1, 1) * (35 * Math.PI / 180);   // up to +/-35 deg
    const tx = Math.tan(tilt);
    for (let i = 0; i < drops.length; i++) {
      const d = drops[i], px = d.x, py = d.y; d.y += d.v * dt; d.x += d.v * tx * dt;
      if ((CFX_ON && rainHit(px, py, d.x, d.y)) || d.y - d.len > H + 2 || d.x < -W * 0.3 || d.x > W * 1.3) drops[i] = newDrop(false);
    }
    const drift = want.windX * Math.min(want.windSpeed, 15) * 4;
    for (let i = 0; i < flakes.length; i++) {
      const f = flakes[i], px = f.x, py = f.y; f.ph += dt * 1.3; f.y += f.v * dt; f.x += (drift + Math.sin(f.ph) * 12) * dt;
      if (f.y - f.r > H + 1 || (CFX_ON && snowLand(f, px, py))) flakes[i] = newFlake(false);
      else if (f.x < -5) f.x += W + 10; else if (f.x > W + 5) f.x -= W + 10;
    }
    for (let i = 0; i < leaves.length; i++) {
      const l = leaves[i]; l.ph += dt * 2; l.x += l.vx * dt; l.y += (l.vy + Math.sin(l.ph) * 25) * dt; l.rot += l.vr * dt;
      if (l.x < -80 || l.x > W + 80 || l.y < -40 || l.y > H + 40) leaves[i] = newLeaf(false);
    }
    cfxStep(dt);
    return tx;
  }

  function draw(tx) {
    clearFx();
    if (drops.length) {                                     // all streaks in 3 alpha buckets = 3 strokes per frame
      fctx.lineWidth = RAIN.width;
      for (let b = 0; b < 3; b++) {
        const lo = b / 3, hi = b === 2 ? 2 : (b + 1) / 3;              // d.a is 0..1: the streak's place in RAIN.alpha
        fctx.strokeStyle = `rgba(${RAIN.rgb},${(RAIN.alpha[0] + (RAIN.alpha[1] - RAIN.alpha[0]) * (b + 0.5) / 3).toFixed(3)})`;
        fctx.beginPath();
        for (const d of drops) if (d.a >= lo && d.a < hi) { fctx.moveTo(d.x, d.y); fctx.lineTo(d.x - d.len * tx, d.y - d.len); }
        fctx.stroke();
      }
    }
    if (flakes.length) {
      for (let b = 0; b < 3; b++) {
        const lo = b / 3, hi = b === 2 ? 2 : (b + 1) / 3;              // f.a is 0..1: the flake's place in SNOW.alpha
        fctx.fillStyle = `rgba(${WHITE && CFX_ON ? SNOW_WHITE[b] : SNOW.rgb},${(SNOW.alpha[0] + (SNOW.alpha[1] - SNOW.alpha[0]) * (b + 0.5) / 3).toFixed(3)})`;
        fctx.beginPath();
        for (const f of flakes) if (f.a >= lo && f.a < hi) { fctx.moveTo(f.x + f.r, f.y); fctx.arc(f.x, f.y, f.r, 0, 6.2832); }
        fctx.fill();
      }
    }
    for (const l of leaves) {
      fctx.save(); fctx.translate(l.x, l.y); fctx.rotate(l.rot); fctx.scale(1, 0.55 + 0.45 * Math.cos(l.ph));
      fctx.fillStyle = `rgba(${l.c},${l.a.toFixed(2)})`;
      fctx.beginPath(); fctx.moveTo(-l.s, 0);
      fctx.quadraticCurveTo(0, -l.s * 0.7, l.s, 0); fctx.quadraticCurveTo(0, l.s * 0.7, -l.s, 0);
      fctx.fill(); fctx.restore();
    }
    cfxDrawBack();
    cfxDrawFront();
  }

  // ---------- clock interaction (rain beads, snow caps and sloughs on the clock digits) ----------
  // Collision mask: the clock's characters ("HH:MM:SS") drawn with the page's own font at their on-screen positions into a
  // grid of CELL-px cells; rebuilt only when the clock text changes. The units-of-seconds digit is left out of the mask:
  // rain and snow pass behind it. Enclosed counters (0 6 8 9 ...) are found by a flood fill of the empty cells from the
  // grid border; empty cells it doesn't reach are counters, and a floor under a counter is never a surface.
  // Surfaces: every solid cell with open (non-counter) air above it, per digit, linked to its left/right neighbours when
  //   they are within 2 rows. A surface holds snow only if it is flatter than the angle of repose (REPOSE_TAN, ~37 deg).
  // Snow: each flake's actual path (fall + drift + wobble) is tested against the mask. A flake that reaches the top of a
  //   surface (or of the snow on it) adds depth there if it holds snow, or is shed as a grain sliding off the slope if
  //   not; a flake that hits a glyph from the side just ends. Caps settle to the angle of repose, ends are rounded off
  //   (EDGE px max at a cap end), depth is capped per digit (CAP.max; tens-of-seconds: thin, SEC10.max, built faster).
  // Slough: when a digit changes, its cap is cut into chunks of 2-3 columns that fall straight down under GRAV. A chunk
  //   that starts inside the new glyph or a counter passes through unseen until it is clear (drawn, it would show
  //   through the counter as a slab stuck inside the 0). A chunk that hits a surface: flat
  //   enough -> deposits into that surface's snow (up to the cap; the rest breaks off as grains); too steep -> breaks
  //   into grains that leave along the slope (inelastic: only part of the speed, a short sideways spray, no bounce).
  //   Nothing stays in the air longer than AIR_MAX s.
  // Rain: a fraction of the drops that hit a digit become faint beads that slide along the top surface, drip off edges
  //   and fall straight down; a digit change drops unsupported beads. Slopes (beads and snow) come from the smoothed
  //   outline (slopeOf); on surfaces steeper than the angle of repose beads keep sliding down and speed up, never rest. Rain passes behind the units-of-seconds digit.
  // Night shade: the page doesn't draw, but snow keeps landing (10 steps of 0.1 s per second, nothing drawn), so the caps
  //   are there when the shade lifts.
  // After the snow stops: caps stay (no melting); a 1-s idle check still sloughs a cap when its digit changes, and the
  //   loop runs only while chunks/grains/beads are moving. Above 0 C they melt (MELT, below).
  // On unless php/flare.local.json has "effects": { "clock": false } (or flare is off); white flakes come with it.
  // Test knobs (test mode only): temp=C (temperature for melt and frost), melt=K (melt xK), beads=2|3 (bead
  //   variants), beaddebug=1 (rings: green resting, yellow moving, red sliding on steep), probe=1|N (every 20|N s: canvas size/scale + lit fraction of the last buffer rows; console + overlay),
  //   accel=N (snow build-up xN), prefill=1 (start with caps from simulated flake paths), seed=N (repeatable
  //   prefill/lumps/cuts), freeze=MS (stop all animation MS after a slough starts), clockdebug=1 (mask: red solid,
  //   blue counters, green snow-holding surfaces), white=0 (2x grey-blue flakes), shade=S (act as if the night shade
  //   were on for the first S seconds).
  const CFX_OK = mode !== 'off' && !(test && qs.get('clockfx') === '0');
  let CFX_ON = false;                                                   // set by refresh(): CFX_OK and the config switch
  const CELL = 4, GRAV = 1800, AIR_MAX = 3, REPOSE_TAN = Math.tan(37 * Math.PI / 180), EDGE = 5;
  const BEAD = { p: 0.12, max: 60, r: 1.8, alpha: 0.34, life: 4, slideG: 900, minSlide: 40 };   // minSlide: px/s on steep
  const BEAD_VARIANTS = { 2: { r: 2.1, alpha: 0.44 }, 3: { r: 2.4, alpha: 0.54 } };   // test: beads=2|3 (more visible)
  if (test && BEAD_VARIANTS[qs.get('beads')]) Object.assign(BEAD, BEAD_VARIANTS[qs.get('beads')]);
  // Melt: above 0 C caps shrink from the top and faster at their ends (no slough): a full CAP.max cap in about
  // MELT.fullS s, MELT.rainK x faster while it rains. At or below 0 C (or no temperature) they stay. Every MELT_EVERY_S s.
  const MELT = { fullS: 35 * 60, rainK: 3, endK: 1.5 }, MELT_EVERY_S = 5;
  const CAP = { max: 8, acc: 0.25 * (test ? Number(qs.get('accel') || 1) : 1), repose: CELL * REPOSE_TAN, overhang: 3 };
  const SEC10 = { max: 2.5, accMul: 15 };                              // tens of seconds: thin layer, sloughs every 10 s
  const UNITS_S = 7;                                                   // "HH:MM:SS" index of the units-of-seconds digit
  const WHITE = !(test && qs.get('white') === '0');                   // only while CFX_ON
  const SNOW_WHITE = ['232,236,240', '246,248,250', '255,255,255'];   // per alpha bucket: dimmer flakes slightly greyer
  const SHADE_TEST_UNTIL = test && qs.has('shade') ? performance.now() + 1000 * Number(qs.get('shade')) : 0;
  const rand = (() => {                                                // seeded for repeatable test shots
    if (!test || !qs.has('seed')) return Math.random;
    let a = Number(qs.get('seed')) >>> 0;
    return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  })();
  let grid = null, front = null, frctx = null, capLayer = null, capCtx = null, capsDirty = false, capsShown = false, capsVisible = false, capT = 0;
  let beads = [], chunks = [], grains = [], clockText = '', frozen = false, firstSlabT = 0;
  const cst = { masks: 0, capDraws: 0, frontMs: [], landed: 0, shed: 0, hits: 0, sloughs: 0, caught: 0, broke: 0, passed: 0,
                maxAir: 0, nightSteps: 0, restSteep: 0, restFlat: 0 };

  function readClockText() {
    const h = document.getElementById('hour'), m = document.getElementById('minute'), s = document.querySelector('.second');
    return h && m && s ? h.textContent + m.textContent + s.textContent : '';
  }

  function clockChars() {
    const out = [];
    for (const el of [document.getElementById('hour'), document.getElementById('minute'), document.querySelector('.second')]) {
      const node = el && el.firstChild;
      if (!node || node.nodeType !== 3) return [];
      const cs = getComputedStyle(el), font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      for (let k = 0; k < node.length; k++) {
        const r = document.createRange(); r.setStart(node, k); r.setEnd(node, k + 1);
        const b = r.getBoundingClientRect();
        out.push({ ch: node.data[k], font, x: b.left, y: b.top, w: b.width, h: b.height });
      }
    }
    return out;
  }

  function buildGrid(old) {
    const chars = clockChars();
    if (chars.length !== 8) return null;
    const x0 = Math.floor(Math.min(...chars.map(c => c.x)) / CELL) * CELL - 4 * CELL;
    const y0 = Math.floor(Math.min(...chars.map(c => c.y)) / CELL) * CELL - 2 * CELL;
    const x1 = Math.max(...chars.map(c => c.x + c.w)) + 4 * CELL, y1 = Math.max(...chars.map(c => c.y + c.h));
    const cols = Math.ceil((x1 - x0) / CELL), rows = Math.ceil((y1 - y0) / CELL);
    const oc = document.createElement('canvas'); oc.width = cols; oc.height = rows;
    const c = oc.getContext('2d', { willReadFrequently: true });
    const owner = new Int8Array(cols * rows).fill(-1), glyph = new Uint8Array(cols * rows), cov = new Uint8Array(cols * rows);
    chars.forEach((ch, i) => {
      if (ch.ch === ' ') return;
      c.clearRect(0, 0, cols, rows); c.save(); c.scale(1 / CELL, 1 / CELL);
      c.font = ch.font; c.fillStyle = '#fff'; c.textBaseline = 'alphabetic';
      const m = c.measureText(ch.ch), asc = m.fontBoundingBoxAscent, desc = m.fontBoundingBoxDescent;
      c.fillText(ch.ch, ch.x - x0, ch.y + (ch.h - (asc + desc)) / 2 + asc - y0);
      c.restore();
      const cl = Math.max(0, Math.floor((ch.x - x0) / CELL) - 1), cw = Math.min(cols - cl, Math.ceil(ch.w / CELL) + 2);
      const d = c.getImageData(cl, 0, cw, rows).data;
      if (i !== UNITS_S) for (let p = 0; p < cw * rows; p++) {       // anti-aliased coverage, for smoothed slopes
        const q = ((p / cw) | 0) * cols + cl + (p % cw), a = d[p * 4 + 3]; if (a > cov[q]) cov[q] = a;
      }
      for (let r = 0; r < rows; r++) for (let k = 0; k < cw; k++) if (d[(r * cw + k) * 4 + 3] >= 110) {
        glyph[r * cols + cl + k] = 1;
        if (i !== UNITS_S) owner[r * cols + cl + k] = i;           // units of seconds: not in the mask
      }
    });
    // counters: empty cells the border flood fill (4-neighbour, through non-glyph cells) doesn't reach
    const outside = new Uint8Array(cols * rows), stack = [];
    for (let k = 0; k < cols; k++) stack.push(k, (rows - 1) * cols + k);
    for (let r = 0; r < rows; r++) stack.push(r * cols, r * cols + cols - 1);
    while (stack.length) {
      const p = stack.pop();
      if (outside[p] || glyph[p]) continue;
      outside[p] = 1;
      const r = (p / cols) | 0, k = p - r * cols;
      if (k > 0) stack.push(p - 1); if (k < cols - 1) stack.push(p + 1); if (r > 0) stack.push(p - cols); if (r < rows - 1) stack.push(p + cols);
    }
    const counter = new Uint8Array(cols * rows);
    for (let p = 0; p < cols * rows; p++) counter[p] = !glyph[p] && !outside[p] ? 1 : 0;
    // surfaces per digit
    const surfAt = Array.from({ length: cols }, () => []);
    const digits = chars.map((ch, i) => {
      const prev = old && old.digits[i] && old.digits[i].ch === ch.ch ? old.digits[i] : null;
      const ph1 = rand() * 6.28, ph2 = rand() * 6.28;
      const D = { i, ch: ch.ch, acc: i !== UNITS_S, rain: i !== UNITS_S, max: i === 6 ? SEC10.max : CAP.max,
                  accMul: i === 6 ? SEC10.accMul : 1, ents: [], lumpPh: prev ? prev.lumpPh : [ph1, ph2] };
      if (i === UNITS_S) return D;
      const keep = new Map(); if (prev) for (const e of prev.ents) keep.set(e.col * 1000 + e.r, e);
      for (let col = 0; col < cols; col++) for (let r = 0; r < rows; r++) {
        if (owner[r * cols + col] !== i) continue;
        if (r > 0 && (owner[(r - 1) * cols + col] >= 0 || glyph[(r - 1) * cols + col] || counter[(r - 1) * cols + col])) continue;
        const pe = keep.get(col * 1000 + r);
        const e = { D, col, r, depth: pe ? pe.depth : 0, L: null, R: null, hold: false, slope: 0,
                    lump: 0.5 + 0.3 * Math.sin(col * 0.9 + D.lumpPh[0]) + 0.2 * Math.sin(col * 2.3 + D.lumpPh[1]) };
        D.ents.push(e); surfAt[col].push(e);
      }
      for (const e of D.ents) {                                    // right neighbour: same digit, next column, within 2 rows
        let best = 3;
        for (const f of surfAt[e.col + 1] || []) if (f.D === D && Math.abs(f.r - e.r) < best) { best = Math.abs(f.r - e.r); e.R = f; }
        if (e.R && (!e.R.L || Math.abs(e.R.L.r - e.R.r) > best)) e.R.L = e;
      }
      for (const e of D.ents) if (e.R && e.R.L !== e) e.R = null;     // keep links symmetric
      for (const e of D.ents) {                                    // glyph slope (rows per column, + = right side lower)
        const s = slopeOf(cov, cols, rows, e.col, e.r);          // smoothed outline, not the 4-px staircase
        e.slope = s.dir === 0 ? (s.tan === Infinity ? Infinity : 0) : s.dir * s.tan;
        e.hold = s.tan <= REPOSE_TAN;
        if (!e.hold) e.depth = 0;
      }
      return D;
    });
    cst.masks++;
    return { x0, y0, cols, rows, owner, counter, cov, digits, surfAt, yEnd: y0 + rows * CELL };
  }

  // Surface slope from the glyph's anti-aliased coverage over a 5x5-cell (20 px) window around a surface cell: a smoothed
  // outline, so a steep curve is steep (the 4-px cells alone make it a staircase of tiny flats). tan = |dy/dx| of the
  // surface (0 flat, Infinity vertical); dir = downhill side (+1 right, -1 left, 0 none).
  const SLOPE_W = [1, 4, 6, 4, 1];
  function slopeOf(cov, cols, rows, col, r) {
    let gx = 0, gy = 0;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const c = col + dx, rr = r + dy;
      if (c < 0 || rr < 0 || c >= cols || rr >= rows) continue;
      const w = SLOPE_W[dx + 2] * SLOPE_W[dy + 2] * cov[rr * cols + c];
      gx += w * dx; gy += w * dy;
    }
    return { tan: gy > 1e-6 ? Math.abs(gx) / gy : Infinity, dir: gx > 0 ? -1 : gx < 0 ? 1 : 0 };
  }
  const slopeAt = (col, r) => slopeOf(grid.cov, grid.cols, grid.rows, col, r);
  // next column while sliding: the surface nearest the bead's row, up to 8 rows lower (steep curves drop fast)
  const surfaceFollow = (col, r) => { let best = null; for (let k = r - 2; k <= r + 8; k++) if (isSurf(col, k) && (best === null || Math.abs(k - r) < Math.abs(best - r))) best = k; return best; };

  const cellIdx = (x, y) => {
    const c = Math.floor((x - grid.x0) / CELL), r = Math.floor((y - grid.y0) / CELL);
    return (c < 0 || r < 0 || c >= grid.cols || r >= grid.rows) ? -1 : r * grid.cols + c;
  };
  const ownerAt = (x, y) => { const p = cellIdx(x, y); return p < 0 ? -1 : grid.owner[p]; };
  const solidRC = (col, r) => col >= 0 && r >= 0 && col < grid.cols && r < grid.rows && grid.owner[r * grid.cols + col] >= 0;
  const counterRC = (col, r) => col >= 0 && r >= 0 && col < grid.cols && r < grid.rows && grid.counter[r * grid.cols + col] === 1;
  const isSurf = (col, r) => solidRC(col, r) && !solidRC(col, r - 1) && !counterRC(col, r - 1);
  const surfaceNear = (col, r) => { for (let k = r - 2; k <= r + 2; k++) if (isSurf(col, k)) return k; return null; };
  const surfY = e => grid.y0 + e.r * CELL;
  const topY = e => surfY(e) - e.depth;

  function sizeFront() {
    if (!front) {
      front = document.createElement('canvas'); front.id = 'flare-front'; front.setAttribute('aria-hidden', 'true');
      front.style.cssText = 'position:fixed;left:0;pointer-events:none;z-index:50';
      document.body.appendChild(front); frctx = front.getContext('2d');
      capLayer = document.createElement('canvas'); capCtx = capLayer.getContext('2d');
    }
    const top = grid.y0 - 40, h = grid.rows * CELL + 60;
    front.style.top = top + 'px'; front.style.width = W + 'px'; front.style.height = h + 'px';
    front.width = Math.round(W); front.height = h; capLayer.width = front.width; capLayer.height = h;
    front.dataset.top = top; capsDirty = true;
  }

  // rain drop moved from (px,py) to (x,y): returns true if it hit a digit (the caller respawns it)
  function rainHit(px, py, x, y) {
    if (!grid || y < grid.y0 || py > grid.yEnd) return false;
    const steps = Math.max(1, Math.ceil(Math.hypot(x - px, y - py) / CELL));
    let lx = px, ly = py;
    for (let s = 1; s <= steps; s++) {
      const sx = px + (x - px) * s / steps, sy = py + (y - py) * s / steps, o = ownerAt(sx, sy);
      if (o >= 0 && grid.digits[o].rain) {
        cst.hits++;
        if (Math.random() < BEAD.p) {
          if (beads.length >= BEAD.max) beads.shift();
          const col = Math.floor((lx - grid.x0) / CELL), r = surfaceNear(col, Math.floor((ly - grid.y0) / CELL) + 1);
          if (r !== null) beads.push({ x: lx, r, y: grid.y0 + r * CELL, vx: 0, vy: 0, fall: false, age: 0 });
          else beads.push({ x: lx, y: ly, vx: 0, vy: 0, fall: true, age: 0 });
        }
        return true;
      }
      lx = sx; ly = sy;
    }
    return false;
  }

  // grains: small bits of snow leaving a steep surface along the slope. dir = +1 right / -1 left, tan = slope (dy/dx)
  function spawnGrains(x, y, area, v, dir, tan, alpha) {
    const th = Math.atan(Math.min(Math.abs(tan), 12)), n = clamp(Math.round(area / 6), 1, 16);
    const vt = v * Math.sin(th);
    for (let k = 0; k < n; k++) {
      const big = k < (area > 30 ? 2 : 0), f = rnd(0.3, 0.6);
      grains.push({ x: x + rnd(-2, 2), y: y - rnd(0, 3), r: big ? rnd(2, 2.8) : rnd(0.9, 1.7), t: 0, a: alpha,
                    vx: dir * (vt * f * Math.cos(th) + v * rnd(0, 0.12)), vy: vt * f * Math.sin(th) + rnd(0, 20) });
    }
  }

  // snow flake moved from (px,py) to f: true if it ended on the clock (the caller respawns it)
  function snowLand(f, px, py, count) {
    if (!grid || f.y < grid.y0 - CAP.max - 4 || py > grid.yEnd) return false;
    const n = Math.max(1, Math.ceil(Math.hypot(f.x - px, f.y - py) / 2));
    let qy = py;
    for (let s = 1; s <= n; s++) {
      const sx = px + (f.x - px) * s / n, sy = py + (f.y - py) * s / n;
      const col = Math.floor((sx - grid.x0) / CELL);
      if (col >= 0 && col < grid.cols) {
        for (const e of grid.surfAt[col]) {
          const t = topY(e);
          if (qy <= t && sy > t) {
            if (count) { if (e.hold) count(e, f); return true; }
            if (e.hold && e.D.acc) {
              e.depth = Math.min(e.D.max, e.depth + CAP.acc * e.D.accMul * (f.r / 1.85) * (f.r / 1.85));
              capsDirty = true; cst.landed++;
            } else {                                                  // too steep: shed, slides off as a grain
              const dir = e.slope === Infinity ? (sx < grid.x0 + (e.col + 0.5) * CELL ? -1 : 1) : (e.slope >= 0 ? 1 : -1);
              if (grains.length < 400) spawnGrains(sx, t, 4, 120, dir, e.slope * 1, 0.6);
              cst.shed++;
            }
            return true;
          }
        }
        const o = ownerAt(sx, sy);
        if (o >= 0) return true;                                      // hit a glyph side: ends there
      }
      qy = sy;
    }
    return false;
  }

  // settle to the angle of repose; cap ends at most EDGE px deep (rounded), excess sheds off the end as grains
  function settle(D) {
    for (const e of D.ents) {
      if (!e.hold || e.depth <= 0) continue;
      for (const nb of [e.L, e.R]) {
        if (nb && nb.hold) {
          const diff = topY(nb) - topY(e);
          if (diff > CAP.repose) {
            const mv = Math.min(e.depth, (diff - CAP.repose) / 2, D.max - nb.depth);
            if (mv > 0) { e.depth -= mv; nb.depth += mv; }
          }
        } else if (e.depth > EDGE) {
          const mv = e.depth - EDGE; e.depth = EDGE;
          if (mv > 0.3 && grains.length < 400 && !shaded()) spawnGrains(grid.x0 + (e.col + (nb === e.L ? 0 : 1)) * CELL, topY(e), mv * CELL, 60, nb === e.L ? -1 : 1, 3, 0.6);
        }
      }
    }
  }

  // runs of connected snow-holding surfaces with snow on them
  function capRuns(D) {
    const runs = [];
    for (const e of D.ents) {
      if (!e.hold || e.depth < 0.4 || (e.L && e.L.hold && e.L.depth >= 0.4)) continue;
      const run = [e]; let n = e.R;
      while (n && n.hold && n.depth >= 0.4) { run.push(n); n = n.R; }
      runs.push(run);
    }
    return runs;
  }

  // draw one digit's cap into ctx (screen coords minus ox, oy). Returns its bbox in screen coords or null.
  function drawCap(ctx, D, ox, oy, runs) {
    let bb = null;
    const X = e => grid.x0 + e.col * CELL + CELL / 2 - ox, S = e => surfY(e) - oy;
    const T = e => S(e) - e.depth - (e.lump - 0.5) * Math.min(1.6, e.depth * 0.3);
    for (const run of runs || capRuns(D)) {
      const a = run[0], b = run[run.length - 1];
      const ohA = CAP.overhang * Math.min(1, a.depth / EDGE), ohB = CAP.overhang * Math.min(1, b.depth / EDGE);
      const xl = X(a) - CELL / 2 - ohA, xr = X(b) + CELL / 2 + ohB;
      ctx.beginPath();
      ctx.moveTo(xl, S(a) + ohA * 0.6);
      ctx.quadraticCurveTo(xl - ohA * 0.3, T(a), X(a), T(a));
      for (let k = 0; k < run.length - 1; k++) ctx.quadraticCurveTo(X(run[k]), T(run[k]), (X(run[k]) + X(run[k + 1])) / 2, (T(run[k]) + T(run[k + 1])) / 2);
      ctx.lineTo(X(b), T(b));
      ctx.quadraticCurveTo(xr + ohB * 0.3, T(b), xr, S(b) + ohB * 0.6);
      for (let k = run.length - 1; k >= 0; k--) ctx.lineTo(X(run[k]), S(run[k]) + 1);
      ctx.closePath();
      let top = Infinity, bot = -Infinity;
      for (const e of run) { top = Math.min(top, T(e)); bot = Math.max(bot, S(e) + 1); }
      const g = ctx.createLinearGradient(0, top, 0, bot + 1);
      g.addColorStop(0, 'rgba(238,241,244,0.93)'); g.addColorStop(1, 'rgba(196,204,213,0.93)');
      ctx.fillStyle = g; ctx.fill();
      ctx.save(); ctx.clip();
      for (let k = 0; k < run.length; k += 2) {                       // subtle shade variation (fixed per column)
        const e = run[k], v = e.lump;
        ctx.fillStyle = v > 0.55 ? 'rgba(255,255,255,0.16)' : 'rgba(150,160,175,0.14)';
        ctx.beginPath(); ctx.ellipse(X(e), T(e) + e.depth * (0.3 + 0.4 * v), CELL * (0.9 + v), CELL * 0.6, 0, 0, 6.2832); ctx.fill();
      }
      ctx.restore();
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(255,255,255,0.4)'; ctx.beginPath(); ctx.moveTo(X(a), T(a));
      for (let k = 0; k < run.length - 1; k++) ctx.quadraticCurveTo(X(run[k]), T(run[k]), (X(run[k]) + X(run[k + 1])) / 2, (T(run[k]) + T(run[k + 1])) / 2);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(70,76,86,0.35)'; ctx.beginPath(); ctx.moveTo(xl + ohA, S(a) + 1);
      for (const e of run) ctx.lineTo(X(e), S(e) + 1);
      ctx.stroke();
      const box = { x: xl - ohA + ox - 1, y: top + oy - 1, x2: xr + ohB + ox + 1, y2: bot + ohB + oy + 2 };
      bb = bb ? { x: Math.min(bb.x, box.x), y: Math.min(bb.y, box.y), x2: Math.max(bb.x2, box.x2), y2: Math.max(bb.y2, box.y2) } : box;
    }
    return bb;
  }

  // a changed digit's cap -> chunks of 2-3 columns, each a slice of its own run's image (a slice of the whole digit's
  // cap would carry pieces of other runs above or below it)
  function slough(D) {
    const runs = capRuns(D); if (!runs.length) return;
    const probe = document.createElement('canvas').getContext('2d'), light = D.i === 6;
    for (const run of runs) {
      const bb = drawCap(probe, D, 0, 0, [run]); if (!bb) continue;
      const w = Math.ceil(bb.x2 - bb.x), h = Math.ceil(bb.y2 - bb.y);
      const img = document.createElement('canvas'); img.width = w; img.height = h;
      drawCap(img.getContext('2d'), D, bb.x, bb.y, [run]);
      let k = 0;
      while (k < run.length) {
        let m = 2 + (rand() < 0.5 ? 1 : 0); if (run.length - (k + m) === 1) m++;
        const part = run.slice(k, k + m), first = k === 0, last = k + m >= run.length;
        const xa = first ? bb.x : grid.x0 + part[0].col * CELL;
        const xb = last ? bb.x2 : grid.x0 + (part[part.length - 1].col + 1) * CELL;
        const sx = Math.max(0, Math.floor(xa - bb.x)), sw = Math.min(w - sx, Math.ceil(xb - bb.x) - sx);
        if (sw > 0) chunks.push({ img, sx, sw, h, x: bb.x + sx, y: bb.y, dy: 0, vy: 0, t: 0, delay: rand() * 0.04, light,
                                  cols: part.map(e => ({ col: e.col, base: surfY(e), depth: e.depth })), ghost: null });
        k += m;
      }
    }
    if (!firstSlabT) firstSlabT = performance.now();
    cst.sloughs++;
  }

  // inside the new glyph, or a counter, anywhere in the chunk's cells?
  function chunkBlocked(ch) {
    for (const c of ch.cols) {
      const b = c.base + ch.dy;
      for (let y = b - c.depth + 0.5; y < b; y += CELL) {
        const p = cellIdx(grid.x0 + c.col * CELL + 1, y);
        if (p >= 0 && (grid.owner[p] >= 0 || grid.counter[p])) return true;
      }
    }
    return false;
  }

  function stepChunk(ch, dt) {
    ch.t += dt; if (ch.t < ch.delay) return true;
    if (ch.ghost === null) { ch.ghost = chunkBlocked(ch); if (ch.ghost) cst.passed++; }
    const dy0 = ch.dy; ch.vy += GRAV * dt; ch.dy += ch.vy * dt;
    if (ch.ghost) { if (!chunkBlocked(ch)) ch.ghost = false; return true; }
    // first surface top (incl. its snow) crossed by any of the chunk's columns this step
    let hit = null, hitDt = Infinity;
    for (const c of ch.cols) {
      const b0 = c.base + dy0, b1 = c.base + ch.dy;
      for (const e of (grid.surfAt[c.col] || [])) {
        const t = topY(e);
        if (t >= b0 - 1 && t <= b1 && t - b0 < hitDt) { hitDt = t - b0; hit = e; }
      }
    }
    if (!hit) return true;
    const v = ch.vy, cx = grid.x0 + hit.col * CELL + CELL / 2, ty = topY(hit), alpha = ch.light ? 0.55 : 0.85;
    if (hit.hold) {                                                   // flat enough: deposit, overflow breaks off
      let lost = 0;
      for (const c of ch.cols) {
        const e = (grid.surfAt[c.col] || []).find(f => f.D === hit.D && f.hold && Math.abs(topY(f) - ty) <= 2 * CELL);
        const add = c.depth * 0.85;
        if (e) { const room = e.D.max - e.depth, put = Math.min(room, add); e.depth += put; lost += (add - put) * CELL; }
        else lost += add * CELL;
      }
      capsDirty = true; capT = 0; cst.caught++;
      if (lost > 3) spawnGrains(cx, ty, lost, v * 0.5, rand() < 0.5 ? -1 : 1, 0.3, alpha);
    } else {                                                          // too steep: breaks up, leaves along the slope
      const dir = hit.slope === Infinity ? (ch.x + ch.sw / 2 < cx ? -1 : 1) : (hit.slope >= 0 ? 1 : -1);
      spawnGrains(cx, ty, ch.cols.reduce((s, c) => s + c.depth * CELL, 0), v, dir, hit.slope, alpha);
      cst.broke++;
    }
    cst.maxAir = Math.max(cst.maxAir, ch.t);
    return false;
  }

  function shaded() { return shadeOn() || performance.now() < SHADE_TEST_UNTIL; }

  function prefill() {                                                // caps from simulated flake paths (incl. drift)
    const cnt = new Map(), drift = want.windX * Math.min(want.windSpeed, 15) * 4, f = { x: 0, y: 0, r: 1.85 };
    const xa = grid.x0 - 150, xb = grid.x0 + grid.cols * CELL + 150;
    for (let k = 0; k < 8000; k++) {
      f.x = xa + rand() * (xb - xa); f.y = grid.y0 - 30; const v = 25 + rand() * 35; let ph = rand() * 6.28;
      while (f.y < grid.yEnd) {
        const px = f.x, py = f.y; ph += 0.05 * 1.3; f.y += v * 0.05; f.x += (drift + Math.sin(ph) * 12) * 0.05;
        if (snowLand(f, px, py, e => cnt.set(e, (cnt.get(e) || 0) + 1))) break;
      }
    }
    const top = Math.max(1, ...cnt.values());
    for (const [e, n] of cnt) if (e.D.acc) e.depth = Math.min(e.D.max, e.D.max * 2.5 * n / top);
    for (let k = 0; k < 10; k++) grid.digits.forEach(settle);
    grains = []; capsDirty = true;
  }

  function cfxStep(dt) {
    if (!CFX_ON) return;
    const t = readClockText();
    if (t !== clockText || !grid) {
      const old = grid, prevText = clockText;
      if (old && prevText.length === t.length) for (let i = 0; i < t.length; i++) if (t[i] !== prevText[i]) slough(old.digits[i]);
      clockText = t; grid = buildGrid(old);
      if (!grid) return;
      if (!old || old.x0 !== grid.x0 || old.y0 !== grid.y0 || old.rows !== grid.rows || front.width !== Math.round(W)) sizeFront();
      if (!old && test && qs.get('prefill') === '1') prefill();
      for (const b of beads) {                                  // shaken loose: beads the new mask doesn't support fall
        if (b.fall) continue;
        const col = Math.floor((b.x - grid.x0) / CELL);
        if (solidRC(col, b.r - 1)) { b.age = BEAD.life; continue; }   // now inside a glyph: gone
        if (!solidRC(col, b.r)) { b.fall = true; b.vy = 0; }
      }
      if (capsShown || grid.digits.some(D => D.ents.some(e => e.depth >= 0.4))) { capsDirty = true; capT = 0; }   // redraw now
    }
    // beads
    for (const b of beads) {
      if (b.fall) {
        const ny = b.y + (b.vy += GRAV * dt) * dt;
        const col = Math.floor((b.x - grid.x0) / CELL);
        let landed = false;
        for (let r = Math.floor((b.y - grid.y0) / CELL) + 1; r <= Math.floor((ny - grid.y0) / CELL); r++) {
          if (isSurf(col, r)) { b.fall = false; b.r = r; b.y = grid.y0 + r * CELL; b.vx = 0; landed = true; break; }
        }
        if (!landed) b.y = ny;
        continue;
      }
      // slide along the smoothed surface: steeper than the angle of repose -> always moving downhill and speeding up
      // (never resting); flatter -> may slow down and rest (flat tops, edges)
      const col = Math.floor((b.x - grid.x0) / CELL);
      const s = slopeAt(col, b.r), steep = s.tan > REPOSE_TAN;
      if (steep && s.dir === 0) { b.fall = true; b.vy = 0; b.vx = 0; continue; }
      const sin = s.tan === Infinity ? 1 : s.tan / Math.sqrt(1 + s.tan * s.tan);
      b.vx += s.dir * BEAD.slideG * sin * dt;
      b.vx *= Math.exp(-(steep ? 0.4 : s.tan < 0.1 ? 6 : 1.5) * dt);
      if (steep && b.vx * s.dir < BEAD.minSlide) b.vx = s.dir * BEAD.minSlide;
      if (s.tan < 0.1) b.vx += (Math.random() - 0.5) * 30 * dt;
      b.x += b.vx * dt;
      const nc = Math.floor((b.x - grid.x0) / CELL);
      if (nc !== col) { const rn = surfaceFollow(nc, b.r); if (rn === null) { b.fall = true; b.vy = 0; b.vx = 0; continue; } b.r = rn; }
      b.y = grid.y0 + b.r * CELL;
      b.steep = steep;
      if (Math.abs(b.vx) < 8) { if (steep) cst.restSteep++; else { cst.restFlat++; b.age += dt; } }
    }
    beads = beads.filter(b => b.age < BEAD.life && b.y - 20 < H);   // falling drips: streak up to 18 px above b.y
    // chunks and grains: hard timeout AIR_MAX s
    chunks = chunks.filter(ch => { const keep = stepChunk(ch, dt) && ch.t < AIR_MAX && ch.y + ch.dy < H; if (!keep) cst.maxAir = Math.max(cst.maxAir, ch.t); return keep; });
    for (const g of grains) { g.t += dt; g.vy += GRAV * dt; g.x += g.vx * dt; g.y += g.vy * dt; g.vx *= Math.exp(-1.5 * dt); }
    grains = grains.filter(g => { const keep = g.t < AIR_MAX && g.y - g.r < H; if (!keep) cst.maxAir = Math.max(cst.maxAir, g.t); return keep; });
    // caps: settle + redraw at most 2x per second, only when there is snow to draw (or to clear), not under the shade
    const now = performance.now();
    if (capsDirty && now - capT > 500 && !shaded()) redrawCaps(now);
    else if (capsDirty && shaded() && now - capT > 500) { grid.digits.forEach(settle); capT = now; }
  }

  function redrawCaps(now) {
    grid.digits.forEach(settle);
    const top = Number(front.dataset.top);
    capCtx.clearRect(0, 0, capLayer.width, capLayer.height);
    let any = false;
    for (const D of grid.digits) if (D.acc && drawCap(capCtx, D, 0, top)) any = true;
    capsShown = any; capsDirty = false; capT = now; cst.capDraws++;
  }

  const anyCaps = () => !!grid && grid.digits.some(D => D.ents.some(e => e.depth >= 0.4));
  const cfxMoving = () => CFX_ON && (chunks.length > 0 || grains.length > 0 || beads.length > 0);

  // switched off by the config: drop all state and clear the clock canvas
  function cfxReset() {
    grid = null; clockText = ''; beads = []; chunks = []; grains = []; capsShown = false; capsDirty = false; capsVisible = false;
    if (frctx) frctx.clearRect(0, 0, front.width, front.height);
  }

  const fadeLow = y => clamp((H - y) / (0.3 * H), 0, 1);
  const fadeAir = t => clamp((AIR_MAX - t) / 0.4, 0, 1);

  // grains in open air over the clock go on the front canvas; inside a glyph (passing behind it) or below it, the back one
  const grainFront = (g, fb) => g.y < fb && ownerAt(g.x, g.y) < 0;
  function drawGrains(ctx, oy, onFront) {
    if (!grains.length) return;
    const fb = Number(front.dataset.top) + front.height;
    ctx.fillStyle = 'rgb(236,240,244)';
    for (const g of grains) {
      if (grainFront(g, fb) !== onFront) continue;
      ctx.globalAlpha = g.a * fadeLow(g.y) * fadeAir(g.t);
      ctx.beginPath(); ctx.arc(g.x, g.y - oy, g.r, 0, 6.2832); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function cfxDrawBack() {                                      // drips, ghost chunks, chunks/grains below the clock
    if (!CFX_ON || !grid) return;
    const fallers = beads.filter(b => b.fall);
    if (fallers.length) {
      fctx.lineWidth = 1.5; fctx.strokeStyle = `rgba(${RAIN.rgb},${BEAD.alpha})`; fctx.beginPath();
      for (const b of fallers) { const L = clamp(b.vy * 0.03, 3, 18); fctx.moveTo(b.x, b.y); fctx.lineTo(b.x, b.y - L); }
      fctx.stroke();
    }
    const fb = Number(front.dataset.top) + front.height;
    for (const ch of chunks) {                                  // a chunk passing through a glyph/counter is not drawn
      const y = ch.y + ch.dy;
      if (ch.ghost !== false || y + ch.h < fb) continue;
      fctx.globalAlpha = fadeLow(y) * fadeAir(ch.t);
      fctx.drawImage(ch.img, ch.sx, 0, ch.sw, ch.h, ch.x, y, ch.sw, ch.h);
    }
    fctx.globalAlpha = 1;
    drawGrains(fctx, 0, false);
  }

  function cfxDrawFront() {                                     // caps, sliding beads, falling chunks/grains over the clock
    if (!CFX_ON || !front || !grid) return;
    const t0 = performance.now(), top = Number(front.dataset.top);
    frctx.clearRect(0, 0, front.width, front.height);
    if (capsShown) frctx.drawImage(capLayer, 0, 0);
    capsVisible = capsShown;
    const sliders = beads.filter(b => !b.fall);
    if (sliders.length) {
      frctx.beginPath();
      for (const b of sliders) {
        const a = BEAD.alpha * (1 - b.age / BEAD.life); if (a <= 0.01) continue;
        frctx.moveTo(b.x + BEAD.r, b.y - top - BEAD.r); frctx.arc(b.x, b.y - top - BEAD.r, BEAD.r, 0, 6.2832);   // sits on the edge, against the dark
      }
      frctx.fillStyle = `rgba(${RAIN.rgb},${BEAD.alpha})`; frctx.fill();
      if (test && qs.get('beaddebug') === '1') {                  // ring: green = resting (flat), red = sliding on steep
        frctx.lineWidth = 1.5;
        for (const b of sliders) {
          frctx.strokeStyle = b.steep ? 'rgba(255,60,60,0.95)' : Math.abs(b.vx) < 8 ? 'rgba(60,255,90,0.95)' : 'rgba(255,220,60,0.95)';
          frctx.beginPath(); frctx.arc(b.x, b.y - top - BEAD.r, BEAD.r + 2.5, 0, 6.2832); frctx.stroke();
        }
      }
    }
    for (const ch of chunks) {
      if (ch.ghost) continue;
      const y = ch.y + ch.dy - top; if (y > front.height) continue;
      frctx.globalAlpha = fadeAir(ch.t);
      frctx.drawImage(ch.img, ch.sx, 0, ch.sw, ch.h, ch.x, y, ch.sw, ch.h);
    }
    frctx.globalAlpha = 1;
    drawGrains(frctx, top, true);
    if (test && qs.get('clockdebug') === '1') {
      for (let r = 0; r < grid.rows; r++) for (let c = 0; c < grid.cols; c++) {
        const p = r * grid.cols + c;
        if (grid.owner[p] >= 0) frctx.fillStyle = 'rgba(255,0,0,0.35)'; else if (grid.counter[p]) frctx.fillStyle = 'rgba(60,120,255,0.45)'; else continue;
        frctx.fillRect(grid.x0 + c * CELL, grid.y0 - top + r * CELL, CELL - 1, CELL - 1);
      }
      frctx.fillStyle = 'rgba(0,255,80,0.9)';
      for (const D of grid.digits) for (const e of D.ents) if (e.hold) frctx.fillRect(grid.x0 + e.col * CELL, surfY(e) - top - 2, CELL - 1, 2);
    }
    cst.frontMs.push(performance.now() - t0);
  }

  function meltTick() {
    if (!CFX_ON || !grid || want.temp == null || !(want.temp > 0)) return;
    const k = (test ? Number(qs.get('melt') || 1) : 1) * (want.rain > 0 ? MELT.rainK : 1);
    const d = CAP.max / MELT.fullS * k * MELT_EVERY_S;
    let any = false;
    for (const D of grid.digits) for (const e of D.ents) {
      if (e.depth <= 0) continue;
      const ends = (e.L && e.L.hold && e.L.depth >= 0.4 ? 0 : 1) + (e.R && e.R.hold && e.R.depth >= 0.4 ? 0 : 1);
      e.depth = Math.max(0, e.depth - d * (1 + MELT.endK * ends));   // the cap's ends go first, so it shrinks inward
      any = true;
    }
    if (!any) return;
    capsDirty = true;
    if (timer === null && !shaded()) paintIdle();
  }

  // test probe: is anything left in the bottom rows of the fx buffer (a band) right after a frame?
  let probeBox = null;
  function probe() {
    const w = fx.width, h = fx.height, d = fctx.getImageData(0, 0, w, h).data, lit = new Float64Array(h);
    for (let y = 0; y < h; y++) { let n = 0; for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 8) n++; lit[y] = n / w; }
    const mean = lit.reduce((a, b) => a + b, 0) / h;
    const out = { inner: [window.innerWidth, window.innerHeight], dpr: window.devicePixelRatio, box: [+W.toFixed(2), +H.toFixed(2)],
                  buf: [w, h], scale: [+SX.toFixed(4), +SY.toFixed(4)], fps, throttled: stats.throttled.length,
                  rows_mean: +mean.toFixed(4), last4: Array.from(lit.slice(h - 4), v => +v.toFixed(4)),
                  band: lit[h - 1] > Math.max(3 * mean, 0.02) || lit[h - 2] > Math.max(3 * mean, 0.02) };
    console.log('flare probe', JSON.stringify(out));
    if (!probeBox) {
      probeBox = document.createElement('div');
      probeBox.style.cssText = 'position:fixed;left:4px;top:4px;z-index:99999;font:12px monospace;color:#ccc;background:rgba(0,0,0,.75);padding:4px;max-width:60vw';
      document.body.appendChild(probeBox);
    }
    probeBox.textContent = 'flare probe ' + new Date().toLocaleTimeString() + ': ' + JSON.stringify(out);
    if (qs.get('report') === '1') fetch('/flare-probe', { method: 'POST', body: JSON.stringify(out) }).catch(() => {});
    return out;
  }

  // every second while the loop is stopped:
  // - night shade: nothing drawn, but snow keeps landing and digits keep sloughing, so the caps are there at 06:00
  // - no weather left (caps only): watch the clock; a changed digit sloughs, and the loop runs while its chunks fall
  function cfxIdle() {
    if (!CFX_ON || timer !== null || frozen || disabled || document.hidden) return;
    if (shaded()) {
      if (!flakes.length && !drops.length && !cfxMoving() && !anyCaps()) return;
      for (let k = 0; k < 10; k++) step(0.1);
      cst.nightSteps += 10;
      return;
    }
    if (animating()) { animate(); return; }
    if (!grid) cfxStep(0);                                   // mask once (no weather since load)
    if (!grid || !anyCaps()) { if (capsVisible) paintIdle(); return; }
    if (readClockText() !== clockText) { cfxStep(0); if (cfxMoving()) { animate(); return; } }
    if (capsDirty || !capsVisible) paintIdle();
  }

  // loop stopped: the clock canvas shows just the caps (nothing under the night shade)
  function paintIdle() {
    if (!frctx) return;
    frctx.clearRect(0, 0, front.width, front.height); capsVisible = false;
    if (CFX_ON && grid && !shaded()) {
      if (capsDirty) redrawCaps(performance.now());
      if (capsShown) { frctx.drawImage(capLayer, 0, 0); capsVisible = true; }
    }
  }

  // ---------- loop ----------
  function animating() {
    return !disabled && (drops.length || flakes.length || leaves.length || cfxMoving()) && !document.hidden && !(CFX_ON ? shaded() : shadeOn());
  }

  function animate() {
    if (!animating()) { stop(); return; }
    if (timer === null) { lastT = performance.now(); resetStats(lastT); timer = setTimeout(tick, 0); }
  }
  function stop() {
    if (timer !== null) { clearTimeout(timer); timer = null; }
    if (frozen) return;                                     // test still frame (freeze=MS)
    if (fx.width) clearFx();
    paintIdle();                                            // caps stay on screen while the loop is stopped
  }

  function tick() {
    timer = null;
    if (frozen) return;
    if (!animating()) { stop(); return; }
    const t0 = performance.now();
    const dt = Math.min(0.1, (t0 - lastT) / 1000);
    if (t0 - lastT > PAUSE_MS) resetStats(t0);               // a pause (occluded/background, suspended): not judged
    else stats.gaps.push(t0 - lastT);
    lastT = t0;
    draw(step(dt));
    const t1 = performance.now();
    stats.drawMs.push(t1 - t0); stats.frames++;
    if (t1 - stats.since >= 5000) selfCheck(t1);
    if (CFX_ON && test && qs.has('freeze') && firstSlabT && t1 - firstSlabT >= Number(qs.get('freeze'))) { frozen = true; return; }
    timer = setTimeout(tick, Math.max(0, 1000 / fps - (performance.now() - t0)));
  }

  function summary(now) {
    const s = [...stats.drawMs].sort((a, b) => a - b), g = [...stats.gaps].sort((a, b) => a - b);
    const pct = (a, p) => a.length ? a[Math.min(a.length - 1, Math.floor(a.length * p))] : 0;
    return { fps_target: fps, fps_actual: stats.frames / ((now - stats.since) / 1000),
             draw_avg: s.reduce((a, b) => a + b, 0) / (s.length || 1), draw_p95: pct(s, 0.95), draw_max: pct(s, 1),
             gap_p95: pct(g, 0.95), gap_max: pct(g, 1), frames: stats.frames,
             drops: drops.length, flakes: flakes.length, leaves: leaves.length, res,
             cfx: CFX_ON ? { beads: beads.length, chunks: chunks.length, grains: grains.length, masks: cst.masks, capDraws: cst.capDraws,
                             hits: cst.hits, landed: cst.landed, shed: cst.shed, sloughs: cst.sloughs, caught: cst.caught, broke: cst.broke,
                             passed: cst.passed, maxAir: cst.maxAir, nightSteps: cst.nightSteps,
                             restSteep: cst.restSteep, restFlat: cst.restFlat, front_avg: cst.frontMs.reduce((a, b) => a + b, 0) / (cst.frontMs.length || 1),
                             front_max: Math.max(0, ...cst.frontMs) } : undefined };
  }

  // throttle bookkeeping: a 5-s window is judged only if the page was visible and focused all through it
  const PAUSE_MS = 500;
  let badWindows = 0, unfocused = false;
  function resetStats(now) {
    stats.frames = 0; stats.drawMs = []; stats.gaps = []; stats.since = now; cst.frontMs = []; unfocused = !document.hasFocus();
  }
  function selfCheck(now) {
    const s = summary(now);
    window.DashFlare.last = s;
    if (test && qs.get('report') === '1') {
      fetch('/flare-stats', { method: 'POST', body: JSON.stringify(Object.assign({ effect: qs.get('effect'), t: Date.now() }, s)) }).catch(() => {});
    }
    // Too slow: draw takes > 40% of the frame budget, or frames arrive far later than asked (busy main thread).
    const judged = !unfocused && document.hasFocus() && !document.hidden;
    if ((!test || qs.get('throttle') === '1') && judged) {
      const slow = s.draw_avg > 0.4 * 1000 / fps || s.fps_actual < 0.6 * fps;
      badWindows = slow ? badWindows + 1 : 0;
      if (badWindows >= 2) {
        badWindows = 0;
        fps = Math.floor(fps / 2);
        stats.throttled.push({ at: new Date().toISOString(), fps, draw_avg: s.draw_avg, fps_actual: s.fps_actual });
        console.warn('flare: slow frames, frame rate lowered to', fps, s);
        if (fps < 6) { disabled = true; console.warn('flare: switched off until reload'); stop(); }
      }
    }
    resetStats(now);
  }

  // ---------- start ----------
  function init() {
    if (mode === 'off') return;
    for (const [id, tag, cls] of [['flare-frost', 'div', 'flare-layer flare-frost'], ['flare-fx', 'canvas', 'flare-layer']]) {
      if (!document.getElementById(id)) {
        const c = document.createElement(tag); c.id = id; c.className = cls; c.setAttribute('aria-hidden', 'true');
        document.body.insertBefore(c, document.body.firstChild);
      }
    }
    frost = document.getElementById('flare-frost'); fx = document.getElementById('flare-fx');
    fctx = fx.getContext('2d');
    sizeCanvases();
    refresh();
    setInterval(refresh, 300000);                            // data + flare.local.json, like the rest of the page
    setInterval(animate, 60000);                             // resume after the night shade lifts
    document.addEventListener('visibilitychange', animate);
    window.addEventListener('resize', onResize);
    if (window.ResizeObserver) new ResizeObserver(onResize).observe(fx);
    window.addEventListener('blur', () => { unfocused = true; });
    window.addEventListener('focus', () => resetStats(performance.now()));
    if (CFX_OK) setInterval(meltTick, MELT_EVERY_S * 1000);
    if (test && Number(qs.get('probe')) >= 1) setInterval(probe, (Number(qs.get('probe')) === 1 ? 20 : Number(qs.get('probe'))) * 1000);
    if (CFX_OK && document.fonts) document.fonts.ready.then(() => { clockText = ''; grid = null; });   // re-measure with timefont
    if (CFX_OK) setInterval(cfxIdle, 1000);
  }

  window.DashFlare = { levelsFromWeather, summary: () => summary(performance.now()), stats, get want() { return want; }, last: null,
                      status: () => ({ fps, throttled: stats.throttled.length, off: disabled }), probe: () => probe(),
                      get grid() { return grid; }, get beads() { return beads; }, get chunks() { return chunks; }, get grains() { return grains; } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
