#!/usr/bin/env python3
"""Measure the lit fraction of each moon phase image and write the lookup table.

    python3 tools/moon_images.py var/www/html/img/moon     # needs Pillow

Writes <dir>/lit.json: {"lit": [100 fractions 0..1], "side": ["R"|"L"|"-"], "disk": {cx, cy, r, w, h},
"term_x": [terminator position on the equator row, -1 = left limb .. +1 = right limb, null for 0/50]}.
term_x is where the drawn light/shadow boundary crosses the disk's equator; the waxing/waning chevron
(work item 7) sits there. The dashboard picks the
image whose measured lit area matches the true illumination (work item 3). The images' lit area is roughly
linear in phase, while real illumination is (1 - cos 2*pi*p)/2, so indexing them by phase is up to ~20 points off.
"""
import json, os, sys
from PIL import Image

LIT_LUMA = 95        # disk pixels brighter than this count as sunlit (dark side is ~40-70)
BG_LUMA = 10         # darker than this (or transparent) is background, not disk

def measure(path):
    im = Image.open(path).convert("RGBA")
    w, h = im.size
    px = im.load()
    disk = lit = 0
    side = [0, 0]
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            luma = (r + g + b) / 3
            if a < 128 or luma < BG_LUMA:
                continue
            disk += 1
            if luma > LIT_LUMA:
                lit += 1
                side[x >= w / 2] += 1
    frac = lit / disk if disk else 0.0
    s = "-" if frac < 0.02 or frac > 0.97 else ("R" if side[1] > side[0] else "L")
    return round(frac, 4), s

def disk_of(path):
    im = Image.open(path).convert("RGBA"); w, h = im.size; px = im.load()
    xs, ys = [], []
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a >= 128 and (r + g + b) / 3 >= BG_LUMA:
                xs.append(x); ys.append(y)
    x0, x1, y0, y1 = min(xs), max(xs), min(ys), max(ys)
    return {"cx": (x0 + x1) / 2, "cy": (y0 + y1) / 2, "r": ((x1 - x0) + (y1 - y0)) / 4, "w": w, "h": h}

def terminator_x(path, disk, side):
    """Median over 7 equator rows of the lit/dark boundary: leftmost lit pixel if lit on the right, else rightmost."""
    if side == "-":
        return None
    im = Image.open(path).convert("RGBA"); px = im.load()
    cx, cy, r = disk["cx"], disk["cy"], disk["r"]
    vals = []
    for y in range(int(cy) - 3, int(cy) + 4):
        lit = [x for x in range(int(cx - r), int(cx + r) + 1) if sum(px[x, y][:3]) / 3 > LIT_LUMA and px[x, y][3] >= 128]
        if lit:
            vals.append(min(lit) if side == "R" else max(lit))
    vals.sort()
    return round((vals[len(vals) // 2] - cx) / r, 4) if vals else None

def main(d):
    lit, sides = [], []
    for i in range(100):
        f, s = measure(os.path.join(d, f"{i:02d}.png"))
        lit.append(f)
        sides.append(s)
    disk = disk_of(os.path.join(d, "50.png"))
    term = [terminator_x(os.path.join(d, f"{i:02d}.png"), disk, sides[i]) for i in range(100)]
    out = {"lit": lit, "side": sides, "disk": disk, "term_x": term,
           "note": "measured lit-area fraction of NN.png (tools/moon_images.py); waxing images lit on the right"}
    with open(os.path.join(d, "lit.json"), "w") as fh:
        json.dump(out, fh, separators=(",", ":"))
    bad = [i for i, s in enumerate(sides) if (0 < i < 50 and s == "L") or (50 < i < 100 and s == "R")]
    print(f"wrote {d}/lit.json; images on the unexpected side: {bad or 'none'}")

if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "var/www/html/img/moon")
