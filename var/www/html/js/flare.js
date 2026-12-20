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
  // #777 text. These are the original 1x values (same area and alpha as the old squares of half-width 0.8-1.6).
  const SNOW = { r: [0.9, 1.8], alpha: [0.28, 0.28], rgb: '225,232,240' };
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
      const d = drops[i]; d.y += d.v * dt; d.x += d.v * tx * dt;
      if (d.y > H + 20 || d.x < -W * 0.3 || d.x > W * 1.3) drops[i] = newDrop(false);
    }
    const drift = want.windX * Math.min(want.windSpeed, 15) * 4;
    for (let i = 0; i < flakes.length; i++) {
      const f = flakes[i]; f.ph += dt * 1.3; f.y += f.v * dt; f.x += (drift + Math.sin(f.ph) * 12) * dt;
      if (f.y > H + 5) flakes[i] = newFlake(false);
      else if (f.x < -5) f.x += W + 10; else if (f.x > W + 5) f.x -= W + 10;
    }
    for (let i = 0; i < leaves.length; i++) {
      const l = leaves[i]; l.ph += dt * 2; l.x += l.vx * dt; l.y += (l.vy + Math.sin(l.ph) * 25) * dt; l.rot += l.vr * dt;
      if (l.x < -80 || l.x > W + 80 || l.y < -40 || l.y > H + 40) leaves[i] = newLeaf(false);
    }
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
        fctx.fillStyle = `rgba(${SNOW.rgb},${(SNOW.alpha[0] + (SNOW.alpha[1] - SNOW.alpha[0]) * (b + 0.5) / 3).toFixed(3)})`;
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
  }

  // ---------- loop ----------
  function animating() { return !disabled && (drops.length || flakes.length || leaves.length) && !document.hidden && !shadeOn(); }

  function animate() {
    if (!animating()) { stop(); return; }
    if (timer === null) { lastT = performance.now(); timer = setTimeout(tick, 0); }
  }
  function stop() {
    if (timer !== null) { clearTimeout(timer); timer = null; }
    if (fx.width) fctx.clearRect(0, 0, W, H);
  }

  function tick() {
    timer = null;
    if (!animating()) { stop(); return; }
    const t0 = performance.now();
    const dt = Math.min(0.1, (t0 - lastT) / 1000);
    stats.gaps.push(t0 - lastT); lastT = t0;
    draw(step(dt));
    const t1 = performance.now();
    stats.drawMs.push(t1 - t0); stats.frames++;
    if (t1 - stats.since >= 5000) selfCheck(t1);
    timer = setTimeout(tick, Math.max(0, 1000 / fps - (performance.now() - t0)));
  }

  function summary(now) {
    const s = [...stats.drawMs].sort((a, b) => a - b), g = [...stats.gaps].sort((a, b) => a - b);
    const pct = (a, p) => a.length ? a[Math.min(a.length - 1, Math.floor(a.length * p))] : 0;
    return { fps_target: fps, fps_actual: stats.frames / ((now - stats.since) / 1000),
             draw_avg: s.reduce((a, b) => a + b, 0) / (s.length || 1), draw_p95: pct(s, 0.95), draw_max: pct(s, 1),
             gap_p95: pct(g, 0.95), gap_max: pct(g, 1), frames: stats.frames,
             drops: drops.length, flakes: flakes.length, leaves: leaves.length, res };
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
    stats.frames = 0; stats.drawMs = []; stats.gaps = []; stats.since = now;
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
    window.addEventListener('resize', () => { sizeCanvases(); apply(); });
  }

  window.DashFlare = { levelsFromWeather, summary: () => summary(performance.now()), stats, get want() { return want; }, last: null };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
