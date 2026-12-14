/*
 * Weather flare (work item 9): subtle frost / rain / snow / leaves drawn on canvases BEHIND all content.
 *
 * - #flare-frost: static frost band at the screen edges, drawn once per data change (no animation loop).
 * - #flare-fx:    rain / snow / leaves, timer-paced (default 24 fps), half resolution, scaled up by CSS.
 * - No loop at all when nothing animated is active, when the page is hidden, or while the night shade is on.
 * - Off switches: php/flare.local.json ("enabled": false, re-read every 5 min) and ?flare=off.
 * - Self-throttle: if frames run long or late, halve the frame rate; below 6 fps switch the animation off.
 *
 * Test mode (prototype / measurements): ?flare=test&effect=rain|snow|leaves|frost|all&fps=24&res=0.5&intensity=1
 * forces the effect(s) at the given intensity and ignores the weather data.
 */
(function () {
  'use strict';

  const DEFAULTS = {
    enabled: true, max_fps: 24, resolution: 0.5, intensity: 1,
    effects: { frost: true, rain: true, snow: true, leaves: true },
  };
  // Thresholds (approved): frost at <= 0 C; leaves at >= 36 km/h sustained or >= 54 km/h gusts (10 / 15 m/s).
  const FROST_C = 0, FROST_FULL_C = -10, LEAF_WIND = 10, LEAF_GUST = 15, LEAF_FULL = 20;
  const RAIN_ICONS = /^(09|10|11)/, SNOW_ICONS = /^13/;
  const MAX_DRAWN_ALPHA = { frost: 0.22, rain: 0.18, snow: 0.35, leaves: 0.35 };

  const qs = new URLSearchParams(location.search);
  const mode = (qs.get('flare') || '').toLowerCase();               // '', 'off', 'test'
  const test = mode === 'test';

  let cfg = DEFAULTS;
  let want = { frost: 0, rain: 0, snow: 0, leaves: 0, windX: 0, windSpeed: 0 }; // 0..1 levels
  let fx, fctx, frost, frostCtx, W = 0, H = 0, res = 0.5;
  let fps = 24, timer = null, lastT = 0, disabled = false;
  let drops = [], flakes = [], leaves = [];
  const stats = { frames: 0, drawMs: [], gaps: [], since: performance.now(), throttled: [] };

  // ---------- helpers ----------
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const rnd = (a, b) => a + Math.random() * (b - a);
  function seeded(seed) {             // mulberry32: frost pattern stays the same between redraws
    return function () {
      seed |= 0; seed = seed + 0x6D2B79F5 | 0;
      let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  function shadeOn() {
    const s = document.querySelector('.shade');
    return !!s && s.style.display === 'block' && s.style.opacity === '1';
  }

  // ---------- data ----------
  function levelsFromWeather(c) {
    const icon = String((c.weather && c.weather.icon) || c.weather || '');
    const rain = Number((c.rain && c.rain['1h']) || 0), snow = Number((c.snow && c.snow['1h']) || 0);
    const wind = Number(c.wind_speed || 0), gust = Number(c.wind_gust || 0), deg = Number(c.wind_deg || 0);
    const temp = Number(c.temp);
    const l = { frost: 0, rain: 0, snow: 0, leaves: 0 };
    if (Number.isFinite(temp) && temp <= FROST_C) l.frost = clamp((FROST_C - temp) / (FROST_C - FROST_FULL_C), 0, 1) || 0.001;
    // 40 streaks + 60 per mm/h (max 300) -> level 0..1 over 0..4.33 mm/h; icon alone = light rain
    if (rain > 0 || RAIN_ICONS.test(icon)) l.rain = clamp(Math.max(rain, 0.2) / 4.33, 0.001, 1);
    if (snow > 0 || SNOW_ICONS.test(icon)) l.snow = clamp(Math.max(snow, 0.2) / 4.33, 0.001, 1);
    if (wind >= LEAF_WIND || gust >= LEAF_GUST) {
      l.leaves = clamp((Math.max(wind, gust - (LEAF_GUST - LEAF_WIND)) - LEAF_WIND) / (LEAF_FULL - LEAF_WIND), 0, 1) || 0.001;
    }
    // wind_deg is where the wind comes FROM; motion goes the other way. East = right, like the vane.
    return Object.assign(l, { windX: -Math.sin(deg * Math.PI / 180), windSpeed: wind });
  }

  function testLevels() {
    const e = (qs.get('effect') || 'all').split(','), lvl = clamp(Number(qs.get('intensity') || 1), 0, 1);
    const on = k => (e.includes(k) || e.includes('all')) ? lvl : 0;
    return { frost: on('frost'), rain: on('rain'), snow: on('snow'), leaves: on('leaves'),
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
    for (const [c, ctx] of [[fx, fctx], [frost, frostCtx]]) {
      c.width = Math.round(W * res); c.height = Math.round(H * res);
      ctx.setTransform(res, 0, 0, res, 0, 0);               // draw in CSS pixels
    }
  }

  function apply() {
    if (fx.width !== Math.round(window.innerWidth * clamp(Number(cfg.resolution) || 0.5, 0.25, 1))) sizeCanvases();
    drawFrost(want.frost);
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

  // ---------- frost (static) ----------
  let frostDrawn = -1;
  function drawFrost(level) {
    const key = Math.round(level * 50);                     // redraw only on a visible change
    if (key === frostDrawn && frost.width) return;
    frostDrawn = key;
    frostCtx.clearRect(0, 0, W, H);
    if (!level) return;
    const band = Math.min(W, H) * (0.04 + 0.08 * level);    // 4% .. 12% of the short side
    const corner = band * 1.5;                              // 18% in the corners at full level
    const rand = seeded(1234);
    // faint haze along the edges
    const haze = 0.03 + 0.03 * level;
    for (const [x0, y0, x1, y1, rx, ry, rw, rh] of [
      [0, 0, 0, band, 0, 0, W, band], [0, H, 0, H - band, 0, H - band, W, band],
      [0, 0, band, 0, 0, 0, band, H], [W, 0, W - band, 0, W - band, 0, band, H]]) {
      const g = frostCtx.createLinearGradient(x0, y0, x1, y1);
      g.addColorStop(0, `rgba(200,225,255,${haze})`); g.addColorStop(1, 'rgba(200,225,255,0)');
      frostCtx.fillStyle = g; frostCtx.fillRect(rx, ry, rw, rh);
    }
    // branching crystals grown inward from the edges, clipped to the band (an octagon cut-out keeps the centre clear
    // and lets the corners go deeper: band at the edges, `corner` along the diagonals)
    frostCtx.save();
    const c = corner - band;
    frostCtx.beginPath();
    frostCtx.rect(0, 0, W, H);
    frostCtx.moveTo(band + c, band); frostCtx.lineTo(W - band - c, band); frostCtx.lineTo(W - band, band + c);
    frostCtx.lineTo(W - band, H - band - c); frostCtx.lineTo(W - band - c, H - band); frostCtx.lineTo(band + c, H - band);
    frostCtx.lineTo(band, H - band - c); frostCtx.lineTo(band, band + c); frostCtx.closePath();
    frostCtx.clip('evenodd');
    frostCtx.lineCap = 'round';
    const seeds = Math.round((W + H) * 2 / 55);              // ~77 on 1360x768
    for (let i = 0; i < seeds; i++) {
      const p = rand() * 2 * (W + H);
      let x, y, a;
      if (p < W) { x = p; y = 0; a = Math.PI / 2; }
      else if (p < 2 * W) { x = p - W; y = H; a = -Math.PI / 2; }
      else if (p < 2 * W + H) { x = 0; y = p - 2 * W; a = 0; }
      else { x = W; y = p - 2 * W - H; a = Math.PI; }
      const nearCorner = Math.min(x, W - x) < corner && Math.min(y, H - y) < corner;
      const reach = (nearCorner ? corner : band) * (0.5 + 0.5 * rand());
      branch(x, y, a + (rand() - 0.5) * 0.6, reach, 0, rand, level);
    }
    frostCtx.restore();
  }
  function branch(x, y, a, len, depth, rand, level) {
    if (len < 4 || depth > 3) return;
    const x2 = x + Math.cos(a) * len * 0.6, y2 = y + Math.sin(a) * len * 0.6;
    frostCtx.strokeStyle = `rgba(215,232,255,${(MAX_DRAWN_ALPHA.frost * (0.35 + 0.65 * level) * (1 - depth * 0.2)).toFixed(3)})`;
    frostCtx.lineWidth = Math.max(0.5, 1.1 - depth * 0.25);
    frostCtx.beginPath(); frostCtx.moveTo(x, y); frostCtx.lineTo(x2, y2); frostCtx.stroke();
    const n = rand() < 0.5 ? 2 : 1;
    for (let k = 0; k < n; k++) branch(x2, y2, a + (rand() - 0.5) * 1.4, len * (0.4 + rand() * 0.15), depth + 1, rand, level);
  }

  // ---------- particles ----------
  function newDrop(anywhere) {
    const sp = 0.6 + want.rain * 0.6;
    return { x: rnd(-W * 0.2, W * 1.2), y: anywhere ? rnd(-H, H) : rnd(-60, -10),
             v: rnd(420, 700) * sp, len: rnd(8, 16) * sp, a: rnd(0.10, MAX_DRAWN_ALPHA.rain) };
  }
  function newFlake(anywhere) {
    return { x: rnd(0, W), y: anywhere ? rnd(-H, H) : rnd(-20, -4), v: rnd(25, 60), r: rnd(0.8, 1.6),
             ph: rnd(0, 6.28), a: rnd(0.15, MAX_DRAWN_ALPHA.snow) };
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
      fctx.lineWidth = 1;
      for (const [lo, hi, al] of [[0, 0.13, 0.11], [0.13, 0.16, 0.145], [0.16, 1, 0.18]]) {
        fctx.strokeStyle = `rgba(170,190,215,${al})`;
        fctx.beginPath();
        for (const d of drops) if (d.a >= lo && d.a < hi) { fctx.moveTo(d.x, d.y); fctx.lineTo(d.x - d.len * tx, d.y - d.len); }
        fctx.stroke();
      }
    }
    if (flakes.length) {
      fctx.fillStyle = 'rgba(225,232,240,0.28)';
      fctx.beginPath();
      for (const f of flakes) fctx.rect(f.x - f.r, f.y - f.r, f.r * 2, f.r * 2);
      fctx.fill();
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
    for (const [id] of [['flare-frost'], ['flare-fx']]) {
      if (!document.getElementById(id)) {
        const c = document.createElement('canvas'); c.id = id; c.className = 'flare-layer'; c.setAttribute('aria-hidden', 'true');
        document.body.insertBefore(c, document.body.firstChild);
      }
    }
    frost = document.getElementById('flare-frost'); fx = document.getElementById('flare-fx');
    frostCtx = frost.getContext('2d'); fctx = fx.getContext('2d');
    sizeCanvases();
    refresh();
    setInterval(refresh, 300000);                            // data + flare.local.json, like the rest of the page
    setInterval(animate, 60000);                             // resume after the night shade lifts
    document.addEventListener('visibilitychange', animate);
    window.addEventListener('resize', () => { sizeCanvases(); frostDrawn = -1; apply(); });
  }

  window.DashFlare = { levelsFromWeather, summary: () => summary(performance.now()), stats, get want() { return want; }, last: null };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
