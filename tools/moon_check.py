#!/usr/bin/env python3
"""Check the dashboard's moon (work item 3) against JPL DE421 via skyfield.

Runs the dashboard's own JS (js/vendor/suncalc.js + js/moon.js) in gjs at every step and asserts:
  1. the moon is drawn above the horizon  <=>  true apparent altitude of its centre > 0
     (except within --tol minutes of a true horizon crossing; the model is good to ~1-2 min there),
  2. the chosen phase image's measured illumination (img/moon/lit.json) is within --illum-tol of the truth,
  3. the image is lit on the correct side (waxing = right, northern hemisphere).
Waxing/waning chevron (work item 7), checked against the phase image's own pixels:
  4. it points east (left in these north-up images; the terminator always moves east),
  5. it sits (apex and both arm tips; luma -1 in the report = they straddle it) on the DARK side of the drawn terminator (pale tone) when skyfield says waxing, and on the LIT
     side (dark tone) when waning,
  6. it lies inside the disk,
  7. it is hidden within +-12 h of every true full/new moon (+-3 min tolerance at the boundary).
Exit status 1 if any assertion fails.

  python3 tools/moon_check.py --full-json full.json [--gjs-ssh dashboard] [--days 30] [--start ISO] [--owm-report]

Location comes from full.json (lat/lon) and is never printed. Needs: skyfield, Pillow (DE421 is downloaded to
--bsp on first use), and gjs either locally or on --gjs-ssh HOST (the dashboard has it).
"""
import argparse, json, math, os, subprocess, sys
from datetime import datetime, timedelta, timezone

from skyfield.api import load, wgs84
from skyfield import almanac
from skyfield.searchlib import find_discrete

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB = os.path.join(REPO, 'var', 'www', 'html')
TZ = timezone(timedelta(hours=-7), 'PCT')       # dashboard's system zone (America/Vancouver_PCT, fixed -7)


def run_js(times_ms, lat, lon, table, gjs_ssh):
    """Evaluate DashMoon.state() for every timestamp in gjs; returns a list of dicts."""
    src = '\n'.join([
        'var window = globalThis;',
        open(os.path.join(WEB, 'js', 'vendor', 'suncalc.js')).read(),
        open(os.path.join(WEB, 'js', 'moon.js')).read(),
        'const IN = ' + json.dumps({'t': times_ms, 'lat': lat, 'lon': lon, 'table': table}) + ';',
        'const out = (typeof print === "function") ? print : console.log;',
        'for (const t of IN.t) {',
        '  const s = DashMoon.state(new Date(t), IN.lat, IN.lon, IN.table);',
        '  out(JSON.stringify({t, alt: s.alt, x: s.arc.x, y: s.arc.y, above: s.arc.above, image: s.image,',
        '    fraction: s.fraction, waxing: s.waxing, rise: s.rise && s.rise.valueOf(), set: s.set && s.set.valueOf(),',
        '    coarse: s.coarse, extreme: s.pass.extreme, chev: s.chevron}));',
        '}',
    ])
    if gjs_ssh:
        cmd = ['ssh', gjs_ssh, 'f=$(mktemp --suffix=.js); cat > "$f"; gjs "$f"; rc=$?; rm -f "$f"; exit $rc']
    else:
        cmd = ['sh', '-c', 'f=$(mktemp --suffix=.js); cat > "$f"; gjs "$f"; rc=$?; rm -f "$f"; exit $rc']
    p = subprocess.run(cmd, input=src, capture_output=True, text=True)
    if p.returncode != 0:
        sys.exit(f'gjs failed ({p.returncode}): {p.stderr[-2000:]}')
    return [json.loads(line) for line in p.stdout.splitlines() if line.startswith('{')]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--full-json', required=True, help="the dashboard's json/full.json (for lat/lon)")
    ap.add_argument('--gjs-ssh', help='run gjs on this ssh host instead of locally')
    ap.add_argument('--days', type=float, default=30)
    ap.add_argument('--step-min', type=float, default=10)
    ap.add_argument('--start', help='ISO time (default now)')
    ap.add_argument('--tol', type=float, default=3, help='minutes around a true crossing exempt from check 1')
    ap.add_argument('--illum-tol', type=float, default=0.05)
    ap.add_argument('--bsp', default=os.path.expanduser('~/.cache/skyfield/de421.bsp'))
    ap.add_argument('--owm-report', action='store_true', help="also compare OWM's daily moonrise/set/phase")
    a = ap.parse_args()

    full = json.load(open(a.full_json))
    lat, lon = full['lat'], full['lon']
    table = json.load(open(os.path.join(WEB, 'img', 'moon', 'lit.json')))
    os.makedirs(os.path.dirname(a.bsp), exist_ok=True)
    ts = load.timescale()
    if not os.path.exists(a.bsp):
        load.download('de421.bsp', filename=a.bsp)
    eph = load(a.bsp)
    earth, moon, sun = eph['earth'], eph['moon'], eph['sun']
    topos = wgs84.latlon(lat, lon, elevation_m=30)
    site = earth + topos

    start = datetime.fromisoformat(a.start).astimezone(timezone.utc) if a.start else datetime.now(timezone.utc)
    start = start.replace(second=0, microsecond=0)
    n = int(a.days * 24 * 60 / a.step_min)
    times = [start + timedelta(minutes=a.step_min * k) for k in range(n)]

    # ---- truth (skyfield) ----
    tt = ts.from_datetimes(times)
    app = site.at(tt).observe(moon).apparent()
    true_alt = app.altaz(temperature_C=10, pressure_mbar=1010)[0].degrees
    true_frac = almanac.fraction_illuminated(eph, 'moon', tt)
    elong = (almanac.moon_phase(eph, tt).degrees) % 360          # 0 new, 90 first q, 180 full
    true_wax = (elong > 0) & (elong < 180)

    def up_at(t):
        return site.at(t).observe(moon).apparent().altaz(temperature_C=10, pressure_mbar=1010)[0].degrees > 0
    up_at.step_days = 0.02
    xt, xv = find_discrete(ts.from_datetime(start - timedelta(days=1)),
                           ts.from_datetime(start + timedelta(days=a.days + 1)), up_at)
    crossings = [(t.utc_datetime(), bool(v)) for t, v in zip(xt, xv)]   # v True = rise

    # ---- dashboard JS ----
    js = run_js([int(t.timestamp() * 1000) for t in times], lat, lon, table, a.gjs_ssh)
    if len(js) != n:
        sys.exit(f'gjs returned {len(js)} of {n} samples')

    # ---- check 1: above <=> alt > 0 ----
    near = lambda t: any(abs((t - c).total_seconds()) <= a.tol * 60 for c, _ in crossings)
    m_out, m_near, alt_err = [], 0, []
    for t, j, ta in zip(times, js, true_alt):
        alt_err.append(abs(j['alt'] - ta))
        if j['above'] != (ta > 0):
            if near(t): m_near += 1
            else: m_out.append((t, j, ta))
        if j['above'] and not j['y'] < 200: m_out.append((t, j, ta))
    # rise/set timing: JS crossings vs true
    js_events = sorted({(j['rise'], True) for j in js if j['rise']} | {(j['set'], False) for j in js if j['set']})
    dt_min = []
    for ms, is_rise in js_events:
        jt = datetime.fromtimestamp(ms / 1000, timezone.utc)
        same = [c for c, r in crossings if r == is_rise]
        if same: dt_min.append(min((abs((jt - c).total_seconds()) / 60 for c in same)))

    # ---- check 2 + 3: phase image ----
    i_bad, side_bad, i_err = [], [], []
    for t, j, f, w in zip(times, js, true_frac, true_wax):
        lit = table['lit'][j['image']]
        i_err.append(abs(lit - f))
        if abs(lit - f) > a.illum_tol: i_bad.append((t, j['image'], lit, f))
        img = j['image']
        if 0 < img < 50 and not w or 50 < img < 100 and w: side_bad.append((t, img, w))

    # ---- checks 4-7: chevron ----
    from PIL import Image
    imgs = {}
    def luma(img, x, y):
        if img not in imgs:
            imgs[img] = Image.open(os.path.join(WEB, 'img', 'moon', f'{img:02d}.png')).convert('RGBA').load()
        r_, g_, b_, a_ = imgs[img][int(round(x)), int(round(y))]
        return (r_ + g_ + b_) / 3
    LIT = 95                                                     # same threshold as tools/moon_images.py
    disk = table['disk']
    ft, fv = find_discrete(ts.from_datetime(start - timedelta(days=2)), ts.from_datetime(start + timedelta(days=a.days + 2)),
                           almanac.moon_phases(eph))
    syzygy = [(t.utc_datetime(), 'new' if v == 0 else 'full') for t, v in zip(ft, fv) if v in (0, 2)]
    c_dir, c_side, c_disk, c_hide, shown, hidden_extra = [], [], [], [], 0, {}
    for t, j, w in zip(times, js, true_wax):
        c = j['chev']
        near = min(abs((t - st).total_seconds()) / 3600 for st, _ in syzygy)
        if c['visible']:
            shown += 1
            (xr, yt), (xa, ya), (xb, yb) = c['points']
            if not (xa < xr and xa < xb and abs(yt - ya) == abs(yb - ya)): c_dir.append((t, c))
            # apex and both arm tips (item 11: a bigger chevron must not reach across the drawn terminator)
            lum = [luma(j['image'], px, py) for px, py in [(c['x'], c['y']), (xr, yt), (xb, yb)]]
            pix = lum[0] if all((v <= LIT) == (lum[0] <= LIT) for v in lum) else -1
            ok_side = pix >= 0 and ((pix <= LIT and c['tone'] == 'pale') if w else (pix > LIT and c['tone'] == 'dark'))
            if not ok_side: c_side.append((t, j['image'], c['tone'], pix, bool(w)))
            if any((px - disk['cx']) ** 2 + (py - disk['cy']) ** 2 >= disk['r'] ** 2 for px, py in c['points']): c_disk.append((t, c))
            if near < 12 - a.tol / 60: c_hide.append((t, near))
        elif near > 12 + a.tol / 60:
            hidden_extra[c['reason']] = hidden_extra.get(c['reason'], 0) + 1

    fmt = lambda t: t.astimezone(TZ).strftime('%m-%d %H:%M')
    srt = lambda v: sorted(v)
    q = lambda v, p: srt(v)[min(len(v) - 1, int(p * len(v)))]
    print(f'{n} samples, {a.days:g} days from {fmt(start)} PCT, every {a.step_min:g} min; '
          f'{sum(1 for _, r in crossings if r)} rises / {sum(1 for _, r in crossings if not r)} sets in range')
    print(f'altitude |JS - DE421|: median {q(alt_err, .5):.2f}  p95 {q(alt_err, .95):.2f}  max {max(alt_err):.2f} deg'
          f'   (coarse fallback used: {sum(j["coarse"] for j in js)} samples)')
    if dt_min:
        print(f'rise/set time |JS - DE421|: median {q(dt_min, .5):.1f}  max {max(dt_min):.1f} min over {len(dt_min)} events')
    print(f'[1] drawn above <=> alt > 0: {len(m_out)} mismatches outside +-{a.tol:g} min of a crossing '
          f'({m_near} inside)  -> {"PASS" if not m_out else "FAIL"}')
    for t, j, ta in m_out[:10]:
        print(f'      {fmt(t)} true alt {ta:+.2f}  JS alt {j["alt"]:+.2f} drawn {"above" if j["above"] else "below"} y={j["y"]:.0f}')
    print(f'[2] image illumination within {100*a.illum_tol:g} pts: max error {100*max(i_err):.1f} pts, '
          f'{len(i_bad)} over  -> {"PASS" if not i_bad else "FAIL"}')
    for t, img, lit, f in i_bad[:10]:
        print(f'      {fmt(t)} image {img:02d} lit {100*lit:.1f}% vs true {100*f:.1f}%')
    print(f'[3] image lit on the correct side: {len(side_bad)} wrong  -> {"PASS" if not side_bad else "FAIL"}')
    print(f'chevron shown in {shown} of {n} samples; syzygies in range: '
          + ', '.join(f'{k} {fmt(t)}' for t, k in syzygy if start - timedelta(days=1) <= t <= times[-1] + timedelta(days=1)))
    if hidden_extra:
        print('   also hidden outside +-12 h (by design): ' + ', '.join(f'{k}: {v * a.step_min / 60:.0f} h' for k, v in hidden_extra.items()))
    print(f'[4] chevron points east: {len(c_dir)} wrong  -> {"PASS" if not c_dir else "FAIL"}')
    print(f'[5] chevron (apex + arm tips) on dark side (pale) when waxing, lit side (dark) when waning, per image pixels: '
          f'{len(c_side)} wrong  -> {"PASS" if not c_side else "FAIL"}')
    for t, img, tone, pix, w in c_side[:8]:
        print(f'      {fmt(t)} image {img:02d} {tone} chevron on luma {pix:.0f}, truth {"waxing" if w else "waning"}')
    print(f'[6] chevron inside the disk: {len(c_disk)} outside  -> {"PASS" if not c_disk else "FAIL"}')
    print(f'[7] hidden within +-12 h of full/new: {len(c_hide)} shown  -> {"PASS" if not c_hide else "FAIL"}')
    for t, near in c_hide[:8]:
        print(f'      {fmt(t)} shown {near:.1f} h from a syzygy')

    if a.owm_report:
        print("\nOWM daily moonrise/moonset vs DE421 (crossing of centre at apparent alt 0), minutes:")
        for d in full.get('daily', [])[:8]:
            day = datetime.fromtimestamp(d['dt'], TZ).date()
            for key, is_rise in (('moonrise', True), ('moonset', False)):
                v = d.get(key)
                if not v:
                    print(f'  {day} {key:8s}     0 (none given)'); continue
                o = datetime.fromtimestamp(v, timezone.utc)
                c = min((c for c, r in crossings if r == is_rise), key=lambda c: abs((c - o).total_seconds()), default=None)
                print(f'  {day} {key:8s} {fmt(o)}  true {fmt(c) if c else "-"}  diff {((o - c).total_seconds() / 60) if c else float("nan"):+.0f}')
            print(f'  {day} moon_phase {d.get("moon_phase")}')

    sys.exit(0 if not (m_out or i_bad or side_bad or c_dir or c_side or c_disk or c_hide) else 1)


if __name__ == '__main__':
    main()
