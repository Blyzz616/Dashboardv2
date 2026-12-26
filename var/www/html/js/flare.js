/*
 * Weather flare (work item 9): subtle frost / rain / snow / leaves drawn on canvases BEHIND all content.
 *
 * - #flare-frost: static frost image at the screen edges (img/flare/frost.png, 1360x768, transparent centre). Only its
 *   opacity changes, from the temperature: 0 above 0 C, 0.15 at 0 C up to 0.5 at -10 C, faded over FROST_FADE_S.
 * - #flare-fx:    rain / snow / leaves, timer-paced (default 24 fps), half resolution, scaled up by CSS.
 * - No loop at all when nothing animated is active, when the page is hidden, or while the night shade is on.
 * - Off switches: php/flare.local.json ("enabled": false, re-read every 5 min) and ?flare=off.
 * - Self-throttle: if frames run long or late, halve the frame rate; below 6 fps switch the animation off.
 *
 * Test mode (prototype / measurements): ?flare=test&effect=rain|snow|leaves|frost|all&fps=24&res=0.5&intensity=1
 * forces the effect(s) at the given intensity and ignores the weather data; &temp=-3 sets the frost level from a
 * temperature instead (no fade in test mode).
 */
(function () {
  'use strict';

  const DEFAULTS = {
    enabled: true, max_fps: 24, resolution: 0.5, intensity: 1,
    effects: { frost: true, rain: true, snow: true, leaves: true },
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
    return Object.assign(l, { windX: -Math.sin(deg * Math.PI / 180), windSpeed: wind });
  }

  function testLevels() {
    const e = (qs.get('effect') || 'all').split(','), lvl = clamp(Number(qs.get('intensity') || 1), 0, 1);
    const on = k => (e.includes(k) || e.includes('all')) ? lvl : 0;
    const frostLvl = qs.has('temp') ? levelsFromWeather({ temp: Number(qs.get('temp')) }).frost : on('frost');
    return { frost: frostLvl, rain: on('rain'), snow: on('snow'), leaves: on('leaves'),
             windX: Number(qs.get('windx') || 0.6), windSpeed: Number(qs.get('wind') || 12) };
  }

  async function refresh() {
    try {
      const r = await fetch('php/flare.php', { cache: 'no-store' });
      cfg = r.ok ? Object.assign({}, DEFAULTS, await r.json()) : DEFAULTS;
    } catch (_) { cfg = DEFAULTS; }
    cfg.effects = Object.assign({}, DEFAULTS.effects, cfg.effects || {});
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
  function sizeCanvases() {
    res = clamp(Number(cfg.resolution) || 0.5, 0.25, 1);
    W = window.innerWidth; H = window.innerHeight;
    fx.width = Math.round(W * res); fx.height = Math.round(H * res);
    fctx.setTransform(res, 0, 0, res, 0, 0);                 // draw in CSS pixels
  }

  function apply() {
    if (fx.width !== Math.round(window.innerWidth * clamp(Number(cfg.resolution) || 0.5, 0.25, 1))) sizeCanvases();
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
      if ((CFX_ON && rainHit(px, py, d.x, d.y)) || d.y > H + 20 || d.x < -W * 0.3 || d.x > W * 1.3) drops[i] = newDrop(false);
    }
    const drift = want.windX * Math.min(want.windSpeed, 15) * 4;
    for (let i = 0; i < flakes.length; i++) {
      const f = flakes[i]; f.ph += dt * 1.3; f.y += f.v * dt; f.x += (drift + Math.sin(f.ph) * 12) * dt;
      if (f.y > H + 5 || (CFX_ON && snowLand(f))) flakes[i] = newFlake(false);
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
    fctx.clearRect(0, 0, W, H);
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
        fctx.fillStyle = `rgba(${WHITE ? SNOW_WHITE[b] : SNOW.rgb},${(SNOW.alpha[0] + (SNOW.alpha[1] - SNOW.alpha[0]) * (b + 0.5) / 3).toFixed(3)})`;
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

  // ---------- clock interaction (PROTOTYPE, test mode only: ?flare=test&clockfx=1) ----------
  // Collision mask: the clock's 8 characters ("HH:MM:SS") drawn with the page's own font at their getBoundingClientRect
  // positions into a grid of CELL-px cells; rebuilt only when the clock text changes.
  // Rain: a fraction of the drops that hit a digit become faint beads that slide along the top surface (slow on flats,
  //   faster on slopes), drip off edges and fall straight down, accelerating. A digit change drops unsupported beads.
  // Snow: flakes landing on a digit's top surface add to a per-column depth (capped at CAP.max px), settle to an angle of
  //   repose, and are drawn as a cached packed-snow cap with a lumpy top and a slight overhang. Seconds never collect snow.
  //   When a digit changes, its cap falls as one slab (or a few clumps) straight down under gravity and fades out low.
  // Test knobs: secrain=slide|pass (rain on the seconds digits), accel=N (snow build-up rate xN), prefill=1 (start with
  //   full caps), freeze=MS (stop all animation MS after a slough starts, for a still of it), clockdebug=1 (show the mask),
  //   white=0 (keep the 2x grey-blue flakes).
  const CFX_ON = test && qs.get('clockfx') === '1';
  const CELL = 4, GRAV = 1800;
  const BEAD = { p: 0.12, max: 60, r: 1.8, alpha: 0.34, life: 4, slideG: 900 };
  const CAP = { max: 8, acc: 0.25 * Number(qs.get('accel') || 1), repose: 3, overhang: 3 };
  const SEC_RAIN = qs.get('secrain') || 'slide';
  const WHITE = CFX_ON && qs.get('white') !== '0';
  const SNOW_WHITE = ['232,236,240', '246,248,250', '255,255,255'];   // per alpha bucket: dimmer flakes slightly greyer
  let grid = null, front = null, frctx = null, capLayer = null, capCtx = null, capsDirty = false, capT = 0;
  let beads = [], slabs = [], clockText = '', frozen = false, firstSlabT = 0;
  const cst = { masks: 0, capDraws: 0, frontMs: [], landed: 0, hits: 0, sloughs: 0 };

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

  // per digit: index 0..7 in "HH:MM:SS"; acc = collects snow (not the seconds); rain = beads land on it
  function buildGrid(old) {
    const chars = clockChars();
    if (chars.length !== 8) return null;
    const x0 = Math.floor(Math.min(...chars.map(c => c.x)) / CELL) * CELL - 4 * CELL;
    const y0 = Math.floor(Math.min(...chars.map(c => c.y)) / CELL) * CELL;
    const x1 = Math.max(...chars.map(c => c.x + c.w)) + 4 * CELL, y1 = Math.max(...chars.map(c => c.y + c.h));
    const cols = Math.ceil((x1 - x0) / CELL), rows = Math.ceil((y1 - y0) / CELL);
    const oc = document.createElement('canvas'); oc.width = cols; oc.height = rows;
    const c = oc.getContext('2d', { willReadFrequently: true });
    const owner = new Int8Array(cols * rows).fill(-1);
    chars.forEach((ch, i) => {
      if (ch.ch === ' ') return;
      c.clearRect(0, 0, cols, rows); c.save(); c.scale(1 / CELL, 1 / CELL);
      c.font = ch.font; c.fillStyle = '#fff'; c.textBaseline = 'alphabetic';
      const m = c.measureText(ch.ch), asc = m.fontBoundingBoxAscent, desc = m.fontBoundingBoxDescent;
      c.fillText(ch.ch, ch.x - x0, ch.y + (ch.h - (asc + desc)) / 2 + asc - y0);
      c.restore();
      const cl = Math.max(0, Math.floor((ch.x - x0) / CELL) - 1), cw = Math.min(cols - cl, Math.ceil(ch.w / CELL) + 2);
      const d = c.getImageData(cl, 0, cw, rows).data;
      for (let r = 0; r < rows; r++) for (let k = 0; k < cw; k++) if (d[(r * cw + k) * 4 + 3] >= 110) owner[r * cols + cl + k] = i;
    });
    const digits = chars.map((ch, i) => {
      const cl0 = Math.max(0, Math.floor((ch.x - x0) / CELL) - 1), n = Math.ceil(ch.w / CELL) + 2;
      const surf = new Int16Array(n).fill(-1);
      for (let li = 0; li < n; li++) {
        const col = cl0 + li; if (col >= cols) break;
        for (let r = 0; r < rows; r++) { if (owner[r * cols + col] === i) { surf[li] = r; break; } if (owner[r * cols + col] >= 0) break; }
      }
      const prev = old && old.digits[i] && old.digits[i].ch === ch.ch && old.digits[i].n === n ? old.digits[i] : null;
      const ph1 = Math.random() * 6.28, ph2 = Math.random() * 6.28;
      return { i, ch: ch.ch, acc: i < 6, rain: i < 6 || SEC_RAIN === 'slide', cl0, n, surf,
               depth: prev ? prev.depth : new Float32Array(n),
               lump: prev ? prev.lump : Float32Array.from({ length: n }, (_, k) => 0.5 + 0.3 * Math.sin(k * 0.9 + ph1) + 0.2 * Math.sin(k * 2.3 + ph2)) };
    });
    // per grid column: the digit whose surface is topmost there (snow lands on the first surface from above)
    const colDigit = new Int8Array(cols).fill(-1), colRow = new Int16Array(cols).fill(-1);
    for (let col = 0; col < cols; col++) for (let r = 0; r < rows; r++) {
      const o = owner[r * cols + col]; if (o >= 0) { colDigit[col] = o; colRow[col] = r; break; }
    }
    cst.masks++;
    return { x0, y0, cols, rows, owner, digits, colDigit, colRow, yEnd: y0 + rows * CELL };
  }

  const ownerAt = (x, y) => {
    const c = Math.floor((x - grid.x0) / CELL), r = Math.floor((y - grid.y0) / CELL);
    return (c < 0 || r < 0 || c >= grid.cols || r >= grid.rows) ? -1 : grid.owner[r * grid.cols + c];
  };
  const solidRC = (col, r) => col >= 0 && r >= 0 && col < grid.cols && r < grid.rows && grid.owner[r * grid.cols + col] >= 0
                              && grid.digits[grid.owner[r * grid.cols + col]].rain;
  // snow only sticks where the top surface is not steep: at least one neighbouring surface column within 2 cells
  const holdsSnow = (D, li) => D.surf[li] >= 0 && [li - 1, li + 1].some(n => n >= 0 && n < D.n && D.surf[n] >= 0 && Math.abs(D.surf[n] - D.surf[li]) <= 2);
  const surfaceNear = (col, r) => { for (let k = r - 2; k <= r + 2; k++) if (solidRC(col, k) && !solidRC(col, k - 1)) return k; return null; };

  function sizeFront() {
    if (!front) {
      front = document.createElement('canvas'); front.id = 'flare-front'; front.setAttribute('aria-hidden', 'true');
      front.style.cssText = 'position:fixed;left:0;pointer-events:none;z-index:50';
      document.body.appendChild(front); frctx = front.getContext('2d');
      capLayer = document.createElement('canvas'); capCtx = capLayer.getContext('2d');
    }
    const top = grid.y0 - 40, h = grid.rows * CELL + 60;
    front.style.top = top + 'px'; front.style.width = W + 'px'; front.style.height = h + 'px';
    front.width = W; front.height = h; capLayer.width = W; capLayer.height = h;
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

  // snow flake at (x,y): true if it landed on a cap/top surface (the caller respawns it)
  function snowLand(f) {
    if (!grid || f.y < grid.y0 - CAP.max - 4 || f.y > grid.yEnd) return false;
    const col = Math.floor((f.x - grid.x0) / CELL);
    if (col < 0 || col >= grid.cols || grid.colDigit[col] < 0) return false;
    const D = grid.digits[grid.colDigit[col]];
    if (!D.acc) return false;                                   // seconds: flakes pass behind
    const li = col - D.cl0, ys = grid.y0 + grid.colRow[col] * CELL;
    if (li < 0 || li >= D.n || !holdsSnow(D, li)) return false;
    if (f.y < ys - D.depth[li] - 1 || f.y > ys + 2 * CELL) return false;
    D.depth[li] = Math.min(CAP.max, D.depth[li] + CAP.acc * (f.r / 1.85) * (f.r / 1.85));
    capsDirty = true; cst.landed++;
    return true;
  }

  function settle(D) {                                          // angle of repose between neighbouring surface columns
    for (let li = 0; li < D.n; li++) {
      if (D.surf[li] < 0 || D.depth[li] <= 0) continue;
      for (const nb of [li - 1, li + 1]) {
        if (nb < 0 || nb >= D.n || D.surf[nb] < 0 || Math.abs(D.surf[nb] - D.surf[li]) > 2) continue;
        const ta = D.surf[li] * CELL - D.depth[li], tb = D.surf[nb] * CELL - D.depth[nb];
        if (tb - ta > CAP.repose) {
          const mv = Math.min(D.depth[li], (tb - ta - CAP.repose) / 2, CAP.max - D.depth[nb]);
          if (mv > 0) { D.depth[li] -= mv; D.depth[nb] += mv; }
        }
      }
    }
  }

  // draw one digit's cap into ctx (screen coords minus ox, oy). Returns its bbox in screen coords or null.
  function drawCap(ctx, D, ox, oy) {
    let bb = null;
    const X = li => grid.x0 + (D.cl0 + li) * CELL + CELL / 2 - ox, S = li => grid.y0 + D.surf[li] * CELL - oy;
    const T = li => S(li) - D.depth[li] - (D.lump[li] - 0.5) * Math.min(1.6, D.depth[li] * 0.3);
    let a = 0;
    while (a < D.n) {
      if (D.surf[a] < 0 || D.depth[a] < 0.4) { a++; continue; }
      let b = a;
      while (b + 1 < D.n && D.surf[b + 1] >= 0 && D.depth[b + 1] >= 0.4 && Math.abs(D.surf[b + 1] - D.surf[b]) <= 2) b++;
      const ohA = CAP.overhang * Math.min(1, D.depth[a] / CAP.max), ohB = CAP.overhang * Math.min(1, D.depth[b] / CAP.max);
      const xl = X(a) - CELL / 2 - ohA, xr = X(b) + CELL / 2 + ohB;
      ctx.beginPath();
      ctx.moveTo(xl, S(a) + ohA * 0.6);
      ctx.quadraticCurveTo(xl - ohA * 0.3, T(a), X(a), T(a));
      for (let k = a; k < b; k++) ctx.quadraticCurveTo(X(k), T(k), (X(k) + X(k + 1)) / 2, (T(k) + T(k + 1)) / 2);
      ctx.lineTo(X(b), T(b));
      ctx.quadraticCurveTo(xr + ohB * 0.3, T(b), xr, S(b) + ohB * 0.6);
      for (let k = b; k >= a; k--) ctx.lineTo(X(k), S(k) + 1);
      ctx.closePath();
      let top = Infinity, bot = -Infinity;
      for (let k = a; k <= b; k++) { top = Math.min(top, T(k)); bot = Math.max(bot, S(k) + 1); }
      const g = ctx.createLinearGradient(0, top, 0, bot + 1);
      g.addColorStop(0, 'rgba(238,241,244,0.93)'); g.addColorStop(1, 'rgba(196,204,213,0.93)');
      ctx.fillStyle = g; ctx.fill();
      ctx.save(); ctx.clip();
      for (let k = a; k <= b; k += 2) {                           // subtle shade variation (fixed per column)
        const v = D.lump[k];
        ctx.fillStyle = v > 0.55 ? 'rgba(255,255,255,0.16)' : 'rgba(150,160,175,0.14)';
        ctx.beginPath(); ctx.ellipse(X(k), T(k) + D.depth[k] * (0.3 + 0.4 * v), CELL * (0.9 + v), CELL * 0.6, 0, 0, 6.2832); ctx.fill();
      }
      ctx.restore();
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(255,255,255,0.4)'; ctx.beginPath(); ctx.moveTo(X(a), T(a));
      for (let k = a; k < b; k++) ctx.quadraticCurveTo(X(k), T(k), (X(k) + X(k + 1)) / 2, (T(k) + T(k + 1)) / 2);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(70,76,86,0.35)'; ctx.beginPath(); ctx.moveTo(xl + ohA, S(a) + 1);
      for (let k = a; k <= b; k++) ctx.lineTo(X(k), S(k) + 1);
      ctx.stroke();
      const box = { x: xl - ohA + ox - 1, y: top + oy - 1, x2: xr + ohB + ox + 1, y2: bot + ohB + oy + 2 };
      bb = bb ? { x: Math.min(bb.x, box.x), y: Math.min(bb.y, box.y), x2: Math.max(bb.x2, box.x2), y2: Math.max(bb.y2, box.y2) } : box;
      a = b + 1;
    }
    return bb;
  }

  function slough(D) {
    if (!D.depth.some(v => v >= 0.4)) return;
    const probe = document.createElement('canvas').getContext('2d');
    const bb = drawCap(probe, D, 0, 0); if (!bb) return;
    const w = Math.ceil(bb.x2 - bb.x), h = Math.ceil(bb.y2 - bb.y);
    const img = document.createElement('canvas'); img.width = w; img.height = h;
    drawCap(img.getContext('2d'), D, bb.x, bb.y);
    const k = w > 60 ? 2 + Math.floor(Math.random() * 2) : 1;    // one slab, or 2-3 clumps on wide caps
    const cuts = [0, ...Array.from({ length: k - 1 }, (_, j) => Math.round(w * (j + 1) / k + (Math.random() - 0.5) * w * 0.15)), w];
    for (let j = 0; j < k; j++) {
      slabs.push({ img, sx: cuts[j], sw: cuts[j + 1] - cuts[j], h, x: bb.x + cuts[j], y: bb.y, vy: 0,
                   delay: j * 0.02 + Math.random() * 0.05, t: 0 });
    }
    if (!firstSlabT) firstSlabT = performance.now();
    cst.sloughs++;
  }

  function cfxStep(dt) {
    if (!CFX_ON) return;
    const t = readClockText();
    if (t !== clockText || !grid) {
      const old = grid, prevText = clockText;
      if (old && prevText.length === t.length) for (let i = 0; i < t.length; i++) if (t[i] !== prevText[i]) slough(old.digits[i]);
      clockText = t; grid = buildGrid(old);
      if (!grid) return;
      if (!old || old.x0 !== grid.x0 || old.y0 !== grid.y0 || old.rows !== grid.rows) sizeFront();
      if (!old && qs.get('prefill') === '1') {
        for (const D of grid.digits) if (D.acc) for (let li = 0; li < D.n; li++) if (holdsSnow(D, li)) D.depth[li] = CAP.max * (0.85 + 0.15 * D.lump[li]);
        for (let k = 0; k < 6; k++) grid.digits.forEach(settle);
      }
      for (const b of beads) {                                  // shaken loose: beads the new mask doesn't support fall
        if (b.fall) continue;
        const col = Math.floor((b.x - grid.x0) / CELL);
        if (solidRC(col, b.r - 1)) { b.age = BEAD.life; continue; }   // now inside a glyph: gone
        if (!solidRC(col, b.r)) { b.fall = true; b.vy = 0; }
      }
      capsDirty = true; capT = 0;             // redraw now: a sloughed cap must not stay on screen while its slab falls
    }
    // beads
    for (const b of beads) {
      if (b.fall) {
        const ny = b.y + (b.vy += GRAV * dt) * dt;
        const col = Math.floor((b.x - grid.x0) / CELL);
        let landed = false;
        for (let r = Math.floor((b.y - grid.y0) / CELL) + 1; r <= Math.floor((ny - grid.y0) / CELL); r++) {
          if (solidRC(col, r) && !solidRC(col, r - 1)) { b.fall = false; b.r = r; b.y = grid.y0 + r * CELL; b.vx = 0; landed = true; break; }
        }
        if (!landed) b.y = ny;
        continue;
      }
      let col = Math.floor((b.x - grid.x0) / CELL);
      const rl = surfaceNear(col - 1, b.r), rr = surfaceNear(col + 1, b.r);
      const grad = ((rr === null ? b.r + 3 : rr) - (rl === null ? b.r + 3 : rl)) / 2;    // rows per column, + = right is lower
      b.vx += BEAD.slideG * grad / Math.sqrt(1 + grad * grad) * dt;
      b.vx *= Math.exp(-(grad === 0 ? 6 : 1.5) * dt);
      if (grad === 0) b.vx += (Math.random() - 0.5) * 30 * dt;
      b.x += b.vx * dt;
      const nc = Math.floor((b.x - grid.x0) / CELL);
      if (nc !== col) { const rn = surfaceNear(nc, b.r); if (rn === null) { b.fall = true; b.vy = 0; b.vx = 0; continue; } b.r = rn; }
      b.y = grid.y0 + b.r * CELL;
      if (Math.abs(b.vx) < 8) b.age += dt;
    }
    beads = beads.filter(b => b.age < BEAD.life && b.y < H + 10);
    // slabs
    for (const s of slabs) { s.t += dt; if (s.t > s.delay) { s.vy += GRAV * dt; s.y += s.vy * dt; } }
    slabs = slabs.filter(s => s.y < H);
    // caps: settle + redraw at most 2x per second
    const now = performance.now();
    if (capsDirty && now - capT > 500) {
      grid.digits.forEach(settle);
      const top = Number(front.dataset.top);
      capCtx.clearRect(0, 0, capLayer.width, capLayer.height);
      for (const D of grid.digits) if (D.acc) drawCap(capCtx, D, 0, top);
      capsDirty = false; capT = now; cst.capDraws++;
    }
  }

  function cfxDrawBack() {                                      // falling drips + slabs behind the content
    if (!CFX_ON || !grid) return;
    const fallers = beads.filter(b => b.fall);
    if (fallers.length) {
      fctx.lineWidth = 1.5; fctx.strokeStyle = `rgba(${RAIN.rgb},${BEAD.alpha})`; fctx.beginPath();
      for (const b of fallers) { const L = clamp(b.vy * 0.03, 3, 18); fctx.moveTo(b.x, b.y); fctx.lineTo(b.x, b.y - L); }
      fctx.stroke();
    }
    for (const s of slabs) {
      fctx.globalAlpha = clamp((H - s.y) / (0.3 * H), 0, 1);
      fctx.drawImage(s.img, s.sx, 0, s.sw, s.h, s.x, s.y, s.sw, s.h);
    }
    fctx.globalAlpha = 1;
  }

  function cfxDrawFront() {                                     // caps, sliding beads, slabs while over the clock
    if (!CFX_ON || !front || !grid) return;
    const t0 = performance.now(), top = Number(front.dataset.top);
    frctx.clearRect(0, 0, front.width, front.height);
    frctx.drawImage(capLayer, 0, 0);
    const sliders = beads.filter(b => !b.fall);
    if (sliders.length) {
      frctx.beginPath();
      for (const b of sliders) {
        const a = BEAD.alpha * (1 - b.age / BEAD.life); if (a <= 0.01) continue;
        frctx.moveTo(b.x + BEAD.r, b.y - top - BEAD.r); frctx.arc(b.x, b.y - top - BEAD.r, BEAD.r, 0, 6.2832);   // sits on the edge, against the dark
      }
      frctx.fillStyle = `rgba(${RAIN.rgb},${BEAD.alpha})`; frctx.fill();
    }
    for (const s of slabs) if (s.y - top < front.height) frctx.drawImage(s.img, s.sx, 0, s.sw, s.h, s.x, s.y - top, s.sw, s.h);
    if (qs.get('clockdebug') === '1') {
      frctx.fillStyle = 'rgba(255,0,0,0.35)';
      for (let r = 0; r < grid.rows; r++) for (let c = 0; c < grid.cols; c++)
        if (grid.owner[r * grid.cols + c] >= 0) frctx.fillRect(grid.x0 + c * CELL, grid.y0 - top + r * CELL, CELL - 1, CELL - 1);
    }
    cst.frontMs.push(performance.now() - t0);
  }

  // ---------- loop ----------
  function animating() { return !disabled && (drops.length || flakes.length || leaves.length) && !document.hidden && !shadeOn(); }

  function animate() {
    if (!animating()) { stop(); return; }
    if (timer === null) { lastT = performance.now(); timer = setTimeout(tick, 0); }
  }
  function stop() {
    if (timer !== null) { clearTimeout(timer); timer = null; }
    if (frozen) return;                                     // prototype still frame (freeze=MS)
    if (fx.width) fctx.clearRect(0, 0, W, H);
    if (frctx) frctx.clearRect(0, 0, front.width, front.height);
  }

  function tick() {
    timer = null;
    if (frozen) return;
    if (!animating()) { stop(); return; }
    const t0 = performance.now();
    const dt = Math.min(0.1, (t0 - lastT) / 1000);
    stats.gaps.push(t0 - lastT); lastT = t0;
    draw(step(dt));
    const t1 = performance.now();
    stats.drawMs.push(t1 - t0); stats.frames++;
    if (t1 - stats.since >= 5000) selfCheck(t1);
    if (CFX_ON && qs.has('freeze') && firstSlabT && t1 - firstSlabT >= Number(qs.get('freeze'))) { frozen = true; return; }
    timer = setTimeout(tick, Math.max(0, 1000 / fps - (performance.now() - t0)));
  }

  function summary(now) {
    const s = [...stats.drawMs].sort((a, b) => a - b), g = [...stats.gaps].sort((a, b) => a - b);
    const pct = (a, p) => a.length ? a[Math.min(a.length - 1, Math.floor(a.length * p))] : 0;
    return { fps_target: fps, fps_actual: stats.frames / ((now - stats.since) / 1000),
             draw_avg: s.reduce((a, b) => a + b, 0) / (s.length || 1), draw_p95: pct(s, 0.95), draw_max: pct(s, 1),
             gap_p95: pct(g, 0.95), gap_max: pct(g, 1), frames: stats.frames,
             drops: drops.length, flakes: flakes.length, leaves: leaves.length, res,
             cfx: CFX_ON ? { beads: beads.length, slabs: slabs.length, masks: cst.masks, capDraws: cst.capDraws, hits: cst.hits,
                             landed: cst.landed, sloughs: cst.sloughs, front_avg: cst.frontMs.reduce((a, b) => a + b, 0) / (cst.frontMs.length || 1),
                             front_max: Math.max(0, ...cst.frontMs) } : undefined };
  }

  function selfCheck(now) {
    const s = summary(now);
    window.DashFlare.last = s;
    if (test && qs.get('report') === '1') {
      fetch('/flare-stats', { method: 'POST', body: JSON.stringify(Object.assign({ effect: qs.get('effect'), t: Date.now() }, s)) }).catch(() => {});
    }
    // Too slow: draw takes > 40% of the frame budget, or frames arrive far later than asked (busy main thread).
    if (!test || qs.get('throttle') === '1') {
      if (s.draw_avg > 0.4 * 1000 / fps || s.fps_actual < 0.6 * fps) {
        fps = Math.floor(fps / 2);
        stats.throttled.push({ at: new Date().toISOString(), fps, draw_avg: s.draw_avg, fps_actual: s.fps_actual });
        console.warn('flare: slow frames, frame rate lowered to', fps, s);
        if (fps < 6) { disabled = true; console.warn('flare: switched off until reload'); stop(); }
      }
    }
    stats.frames = 0; stats.drawMs = []; stats.gaps = []; stats.since = now; cst.frontMs = [];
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
    window.addEventListener('resize', () => { sizeCanvases(); apply(); clockText = ''; });
    if (CFX_ON && document.fonts) document.fonts.ready.then(() => { clockText = ''; grid = null; });   // re-measure with timefont
  }

  window.DashFlare = { levelsFromWeather, summary: () => summary(performance.now()), stats, get want() { return want; }, last: null,
                      get grid() { return grid; }, get beads() { return beads; }, get slabs() { return slabs; } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
