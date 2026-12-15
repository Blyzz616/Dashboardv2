/*
 * moon.js: dashboard moon model (work items 3 and 7). Exposes window.DashMoon.
 *
 * Position: topocentric apparent altitude/azimuth of the moon's centre. Uses the same approach as the
 * vendored SunCalc (js/vendor/suncalc.js, BSD-2-Clause) plus what SunCalc leaves out and the dashboard
 * needs: the main periodic lunar terms (Meeus, Astronomical Algorithms ch. 47: evection, variation,
 * annual equation, ...), the standard GMST constant, topocentric parallax (up to ~0.95 deg) and refraction.
 * Accuracy vs JPL DE421 (skyfield): about 1-2 min in rise/set time (see tools/moon_check.py).
 *
 * Illumination: SunCalc.getMoonIllumination (fraction, waxing/waning).
 * Rise/set: horizon crossings of the SAME altitude function, so the drawing and the times always agree.
 * Chevron (work item 7): a small "<" on the phase image's equator, just ahead (east = left in these
 * north-up images) of the drawn terminator, which always moves east. Waxing: pale, on the dark side
 * (light advancing into shadow). Waning: dark, on the lit side (shadow advancing into light). Hidden
 * within +-12 h of full/new, and when the chosen image has no terminator (00 new, 50 full).
 * Arc: the orrery's moon arc (centre 250,200, r 110, east = left). Above the horizon, height on the arc
 * is linear in altitude, with this pass's maximum altitude at the top. Below the horizon, depth is linear in
 * altitude, with this pass's minimum at the bottom.
 */
(function (root) {
  'use strict';

  const RAD = Math.PI / 180, DAY_MS = 86400000, J1970 = 2440588, J2000 = 2451545;
  const EPS = RAD * 23.4397;                        // obliquity
  const ARC = { cx: 250, cy: 200, r: 110 };

  const sin = Math.sin, cos = Math.cos;
  const toDays = (date) => date.valueOf() / DAY_MS - 0.5 + J1970 - J2000;

  // Geocentric ecliptic coordinates of the moon (radians, km), Meeus ch. 47 main terms.
  function moonEcliptic(d) {
    const L = RAD * (218.3164 + 13.17639648 * d);   // mean longitude
    const M = RAD * (134.9634 + 13.06499295 * d);   // moon mean anomaly
    const F = RAD * (93.2721 + 13.22935024 * d);    // argument of latitude
    const D = RAD * (297.8502 + 12.19074912 * d);   // mean elongation
    const S = RAD * (357.5291 + 0.98560028 * d);    // sun mean anomaly
    const l = L + RAD * (6.289 * sin(M) + 1.274 * sin(2 * D - M) + 0.658 * sin(2 * D) - 0.186 * sin(S)
      + 0.214 * sin(2 * M) - 0.059 * sin(2 * M - 2 * D) - 0.057 * sin(M - 2 * D + S) + 0.053 * sin(M + 2 * D)
      + 0.046 * sin(2 * D - S) + 0.041 * sin(M - S) - 0.035 * sin(D) - 0.031 * sin(M + S)
      - 0.015 * sin(2 * F - 2 * D) + 0.011 * sin(M - 4 * D));
    const b = RAD * (5.128 * sin(F) - 0.173 * sin(F - 2 * D) - 0.055 * sin(M - F - 2 * D)
      - 0.046 * sin(M + F - 2 * D) + 0.033 * sin(F + 2 * D) + 0.017 * sin(2 * M + F));
    const dist = 385001 - 20905 * cos(M) - 3699 * cos(2 * D - M) - 2956 * cos(2 * D) - 570 * cos(2 * M)
      + 246 * cos(2 * M - 2 * D);
    return { l, b, dist };
  }

  // Refraction (Bennett/Saemundsson, deg) for a true altitude h (deg); same validity range as skyfield.
  function refraction(h) {
    if (h < -1 || h > 89.9) return 0;
    return (1.02 / Math.tan(RAD * (h + 10.3 / (h + 5.11)))) / 60;
  }

  // Apparent topocentric altitude/azimuth of the moon's centre, degrees. Azimuth from north, clockwise.
  function position(date, lat, lon) {
    const d = toDays(date);
    const { l, b, dist } = moonEcliptic(d);
    const ra = Math.atan2(sin(l) * cos(EPS) - Math.tan(b) * sin(EPS), cos(l));
    const dec = Math.asin(sin(b) * cos(EPS) + cos(b) * sin(EPS) * sin(l));
    const phi = RAD * lat;
    const H = RAD * (280.46061837 + 360.98564736629 * d + lon) - ra;          // local hour angle
    let h = Math.asin(sin(phi) * sin(dec) + cos(phi) * cos(dec) * cos(H));
    h -= Math.asin(6378.14 / dist) * cos(h);                                   // topocentric parallax
    const az = Math.atan2(sin(H), cos(H) * sin(phi) - Math.tan(dec) * cos(phi)); // from south, west +
    const hDeg = h / RAD;
    return { alt: hDeg + refraction(hDeg), az: ((az / RAD) + 180 + 360) % 360, distance: dist };
  }

  // Fallback position straight from SunCalc (geocentric, coarse) + parallax, if the main model throws.
  function positionSunCalc(date, lat, lon) {
    const p = root.SunCalc.getMoonPosition(date, lat, lon);
    const h = p.altitude - Math.asin(6378.14 / p.distance) * cos(p.altitude);
    return { alt: h / RAD, az: ((p.azimuth / RAD) + 180 + 360) % 360, distance: p.distance, coarse: true };
  }

  function illumination(date) {
    const i = root.SunCalc.getMoonIllumination(date);
    // SunCalc phase: 0 new, 0.25 first quarter, 0.5 full, 0.75 last quarter
    return { fraction: i.fraction, phase: i.phase, waxing: i.phase > 0 && i.phase < 0.5 };
  }

  // Horizon crossing between t0 (sign s0) and t1, by bisection to ~5 s.
  function crossing(altAt, t0, t1) {
    let a = t0, b = t1; const s0 = altAt(a) > 0;
    while (b - a > 5000) { const m = (a + b) / 2; if ((altAt(m) > 0) === s0) a = m; else b = m; }
    return (a + b) / 2;
  }

  // The current pass (above or below the horizon): its start/end crossings and altitude extreme.
  function pass(date, lat, lon, posFn) {
    const alt = (ms) => posFn(new Date(ms), lat, lon).alt;
    const now = date.valueOf(), step = 10 * 60000, limit = 30 * 3600000;
    const up = alt(now) > 0;
    let start = null, end = null;
    for (let t = now - step; t >= now - limit; t -= step) if ((alt(t) > 0) !== up) { start = crossing(alt, t, t + step); break; }
    for (let t = now + step; t <= now + limit; t += step) if ((alt(t) > 0) !== up) { end = crossing(alt, t - step, t); break; }
    const a = start ?? now - limit, b = end ?? now + limit;
    // extreme altitude of this pass: coarse scan, then golden-section refine
    let bestT = a, best = alt(a);
    for (let t = a; t <= b; t += step) { const v = alt(t); if (up ? v > best : v < best) { best = v; bestT = t; } }
    let lo = Math.max(a, bestT - step), hi = Math.min(b, bestT + step); const g = 0.6180339887;
    for (let k = 0; k < 25; k++) {
      const m1 = hi - g * (hi - lo), m2 = lo + g * (hi - lo);
      if (up ? alt(m1) > alt(m2) : alt(m1) < alt(m2)) hi = m2; else lo = m1;
    }
    const extremeTime = (lo + hi) / 2;
    return { up, start: start && new Date(start), end: end && new Date(end), extreme: alt(extremeTime), extremeTime: new Date(extremeTime) };
  }

  // Position on the orrery arc. east = left (x 140), top (y 90) = this pass's max altitude.
  function arc(alt, p, date) {
    const f = Math.min(1, Math.max(0, p.extreme !== 0 ? alt / p.extreme : 0));
    const before = date.valueOf() < p.extremeTime.valueOf();
    let th;
    if (p.up) th = before ? Math.asin(f) : Math.PI - Math.asin(f);          // rising on the left, setting on the right
    else th = before ? Math.PI + Math.asin(f) : 2 * Math.PI - Math.asin(f); // after set: right -> bottom -> left
    return { x: ARC.cx - ARC.r * cos(th), y: ARC.cy - ARC.r * sin(th), above: alt > 0 };
  }

  // Phase image: img/moon/NN.png. table.lit[i] = measured lit fraction of image i (0..1).
  // Images 1..49 are lit on the right (waxing), 51..99 on the left (waning), 0 new, 50 full.
  function chooseImage(fraction, waxing, table) {
    const cands = [];
    for (let i = 0; i < 100; i++) if (i === 0 || i === 50 || (waxing ? i < 50 : i > 50)) cands.push(i);
    let best = cands[0];
    for (const i of cands) if (Math.abs(table.lit[i] - fraction) < Math.abs(table.lit[best] - fraction)) best = i;
    return best;
  }

  // Chevron in image pixels (table.disk / table.term_x from tools/moon_images.py). Points east (left).
  // Size: CHEV_SCALE x the original 7x4 px (item 11: the 1x one was too small to read at viewing distance).
  // gap/margin in disk radii, size in image px. The gap grows with the size so the arms never reach the terminator.
  const CHEV_SCALE = 2;
  const CHEV = { gap: 0.06, h: 7 * CHEV_SCALE, w: 4 * CHEV_SCALE, margin: 0.05 };
  function chevron(date, image, table) {
    const hide = (reason) => ({ visible: false, reason });
    if (!table || !table.disk || !Array.isArray(table.term_x)) return hide('no image geometry');
    const H12 = 12 * 3600000;
    const wa = illumination(new Date(date.valueOf() - H12)).waxing, wb = illumination(new Date(date.valueOf() + H12)).waxing;
    if (wa !== wb) return hide(wa ? 'within 12 h of full' : 'within 12 h of new');
    const tx = table.term_x[image];
    if (tx === null || tx === undefined) return hide('image has no terminator');
    const waxing = illumination(date).waxing;
    const { cx, cy, r } = table.disk;
    // The drawn terminator is a half-ellipse through the poles: at height dy it sits at tx*sqrt(1-(dy/r)^2), i.e. closer
    // to the centre than at the equator when tx > 0. Keep the arm tips (dy = h/2) >= 0.03 r east of it there.
    const dy = (CHEV.h / 2) / r, tipLimit = (tx > 0 ? tx * Math.sqrt(Math.max(0, 1 - dy * dy)) : tx) - 0.03;
    const xe = Math.min(tx - CHEV.gap, tipLimit - (CHEV.w / 2) / r);           // east of the terminator
    const xn = Math.max(-1 + CHEV.margin + (CHEV.w / 2) / r, xe);              // ... and inside the disk
    if (xn >= tx || xn + (CHEV.w / 2) / r > tipLimit + 1e-9) return hide('no room east of the terminator');
    const x = cx + xn * r, y = cy;
    return {
      visible: true, waxing, tone: waxing ? 'pale' : 'dark', dir: 'east',
      x, y, termX: cx + tx * r,
      points: [[x + CHEV.w / 2, y - CHEV.h / 2], [x - CHEV.w / 2, y], [x + CHEV.w / 2, y + CHEV.h / 2]],
    };
  }

  // Everything the page needs for one instant.
  function state(date, lat, lon, table) {
    let posFn = position, coarse = false;
    try { position(date, lat, lon); } catch (e) { posFn = positionSunCalc; coarse = true; }
    const pos = posFn(date, lat, lon);
    const p = pass(date, lat, lon, posFn);
    const ill = illumination(date);
    const image = table ? chooseImage(ill.fraction, ill.waxing, table) : null;
    return {
      alt: pos.alt, az: pos.az, coarse,
      up: p.up, rise: p.up ? p.start : p.end, set: p.up ? p.end : p.start, pass: p,
      arc: arc(pos.alt, p, date),
      fraction: ill.fraction, phase: ill.phase, waxing: ill.waxing,
      image,
      chevron: image === null ? { visible: false, reason: 'no table' } : chevron(date, image, table),
    };
  }

  root.DashMoon = { position, positionSunCalc, illumination, pass, arc, chooseImage, chevron, state, ARC };
}(typeof window !== 'undefined' ? window : globalThis));
