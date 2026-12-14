#!/usr/bin/env python3
"""Measure the lit fraction of each moon phase image and write the lookup table.

    python3 tools/moon_images.py var/www/html/img/moon     # needs Pillow

Writes <dir>/lit.json: {"lit": [100 fractions 0..1], "side": ["R"|"L"|"-"], ...}. The dashboard picks the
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

def main(d):
    lit, sides = [], []
    for i in range(100):
        f, s = measure(os.path.join(d, f"{i:02d}.png"))
        lit.append(f)
        sides.append(s)
    out = {"lit": lit, "side": sides,
           "note": "measured lit-area fraction of NN.png (tools/moon_images.py); waxing images lit on the right"}
    with open(os.path.join(d, "lit.json"), "w") as fh:
        json.dump(out, fh, separators=(",", ":"))
    bad = [i for i, s in enumerate(sides) if (0 < i < 50 and s == "L") or (50 < i < 100 and s == "R")]
    print(f"wrote {d}/lit.json; images on the unexpected side: {bad or 'none'}")

if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "var/www/html/img/moon")
