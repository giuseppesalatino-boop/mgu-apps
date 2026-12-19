#!/usr/bin/env python3
"""make_car_image.py - art/g31-*.webp -> app/car_image.js (run on a PC; needs Pillow and numpy).

    python tools/make_car_image.py [--preview out.png]

Three pictures of the same scene, aligned to the pixel (checked: best shift 0, 0):
  g31-base.webp  nothing lit, no text            -> the picture the app shows
  g31-rwd.webp   rear driveline, rear wheels and the rear arrow lit (100 / 0)
  g31-4wd.webp   the front ones lit too (60 / 40)
What lights up is cut from the lit pictures where they differ from the base, so it is exactly what
the artwork draws; the percentages printed in them are left out (the app shows the split in its panel).

Why not a PNG: with the Store's GPU renderer (mgu-render, the "native" dialect) the kit draws no pixel
images (kit/runtime/renderd.js: op 18 is upstream only). So a picture becomes vertical gradients,
one per 1 px column: each column is approximated by straight colour ramps that stay within TOL of
every pixel, and the ramps' ends are the gradient's stops. The app records them once into a cached
layer (G.layer): the GPU draws them into a texture once, the software path paints them once.

Sprites (all in the base picture's page coordinates):
  rearLit, frontLit         each axle's driveline, wheels and arrow, as drawn (the arrows are static:
                            the split itself is in the app's panel).

Output: { w, h, crop, scale, data, sprites: { name: { x, y, w, h, data } } }; data = base64
of zlib(planes), w columns of stops (y, r, g, b, a). The planes, one after the other:
  u16 x w         stops in each column
  u8 x stops, x5  dy, dr - dg, dg, db - dg, da: each stop's difference from the one above it (modulo 256;
                  a column's first stop: from 0, 0, 0, 0, 0). dy fits: a ramp is at most MAX_RUN px.
Like values side by side: 40 % smaller than whole stops, with nothing lost (app/overlay.js decode()).
"""
import base64
import json
import os
import struct
import sys
import zlib

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ART = os.path.join(ROOT, 'art')
OUT = os.path.join(ROOT, 'app', 'car_image.js')

CROP = (80, 120, 1290, 740)       # source pixels kept
HEIGHT = 468                      # the page's content height (G.TOP 44 .. G.BOTTOM 512)
TOL = 7                           # largest error of a ramp, per channel (0..255)
FEATHER = 40                      # px of fade at each edge
MAX_RUN = 120                     # longest ramp (px)
DIFF_LO, DIFF_HI = 14, 54         # difference from the base: below = not lit, above = fully lit

# where each axle's lit parts are (source px): the rest of a difference is the generator's noise
REGIONS = {'rear': (300, 330, 845, 725), 'front': (740, 230, 1240, 520)}
# the printed percentages (source px, both lit pictures): left out of every sprite. Each sits just
# below an arrow's body: only what is further than 'below' px from the arrow's axis is text
TEXT = [((660, 632, 812, 740), 'rearArrow', 16), ((760, 622, 812, 740), 'rearArrow', 16),
        ((1074, 480, 1172, 560), 'frontArrow', 15.5), ((1140, 470, 1172, 560), 'frontArrow', 15.5)]
# the arrows' axes, tail (under the wheel) -> tip (source px): the text is what lies below them
ARROWS = {
    'rearArrow': {'tail': (432, 716), 'tip': (822, 571)},
    'frontArrow': {'tail': (985, 512), 'tip': (1214, 429)},
}


def load(name):
    return np.asarray(Image.open(os.path.join(ART, name)).convert('RGB'), dtype=np.float32)


def diff_alpha(a, b):
    d = np.abs(a - b).max(axis=2)
    al = np.clip((d - DIFF_LO) / (DIFF_HI - DIFF_LO), 0, 1)
    return np.asarray(Image.fromarray((al * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.2)), dtype=np.float32) / 255.0


def rect_mask(shape, rects):
    m = Image.new('L', (shape[1], shape[0]), 0)
    d = ImageDraw.Draw(m)
    for r in rects:
        d.rectangle(r, fill=255)
    return np.asarray(m, dtype=np.float32) / 255.0


def below_axis(ar, shape):
    """Distance of every pixel below the arrow's axis (px; negative above it)."""
    t, p = np.array(ar['tail'], np.float32), np.array(ar['tip'], np.float32)
    ax = (p - t) / np.linalg.norm(p - t)
    yy, xx = np.mgrid[0:shape[0], 0:shape[1]].astype(np.float32)
    return -(xx - t[0]) * ax[1] + (yy - t[1]) * ax[0]


def fit_column(col):
    """Stops [(y, r, g, b, a)] whose straight ramps stay within TOL of every pixel of the column."""
    n = len(col)
    stops = [0]
    s = 0
    while s < n - 1:
        e = s + 1
        best = e
        while e < n and e - s <= MAX_RUN:
            ys = np.arange(s, e + 1)
            t = ((ys - s) / (e - s))[:, None]
            ramp = col[s] + (col[e] - col[s]) * t
            if np.max(np.abs(ramp - col[s:e + 1])) > TOL:
                break
            best = e
            e += 1
        stops.append(best)
        s = best
    return [(int(y),) + tuple(int(round(v)) for v in col[y]) for y in stops]


def encode(rgba):
    counts, planes = bytearray(), [bytearray() for _ in range(5)]
    total = 0
    for x in range(rgba.shape[1]):
        stops = fit_column(rgba[:, x, :])
        total += len(stops)
        counts += struct.pack('<H', len(stops))
        above = (0, 0, 0, 0, 0)
        for stop in stops:
            dy, dr, dg, db, da = (v - p for v, p in zip(stop, above))
            for plane, v in zip(planes, (dy, dr - dg, dg, db - dg, da)):
                plane.append(v & 255)
            above = stop
    return base64.b64encode(zlib.compress(bytes(counts) + b''.join(bytes(p) for p in planes), 9)).decode('ascii'), total


def to_page(rgba, size):
    """Source-sized RGBA -> cropped and scaled like the base picture (premultiplied resize)."""
    a = rgba[..., 3:4] / 255.0
    pre = np.concatenate([rgba[..., :3] * a, rgba[..., 3:4]], axis=-1).astype(np.float32)
    chans = [Image.fromarray(pre[..., i]).crop(CROP).resize(size, Image.LANCZOS) for i in range(4)]
    out = np.stack([np.asarray(c, dtype=np.float32) for c in chans], axis=-1)
    al = np.clip(out[..., 3], 0, 255)
    rgb = np.where(al[..., None] > 0.5, out[..., :3] / np.maximum(al[..., None], 1e-3) * 255.0, 0)
    return np.concatenate([np.clip(rgb, 0, 255), al[..., None]], axis=-1)


def sprite(rgba):
    ys, xs = np.nonzero(rgba[..., 3] > 3)
    x0, x1, y0, y1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
    cut = rgba[y0:y1, x0:x1].copy()
    cut[cut[..., 3] <= 3] = 0
    data, total = encode(cut)
    return {'x': int(x0), 'y': int(y0), 'w': int(x1 - x0), 'h': int(y1 - y0), 'data': data}, total


def base_page(base, size):
    """A base picture cropped and scaled to the page, its edges fading out."""
    W, H = size
    img = Image.fromarray(base.astype(np.uint8)).crop(CROP).resize((W, H), Image.LANCZOS)
    px = np.asarray(img, dtype=np.float32)
    fx = np.clip(np.minimum(np.arange(W), W - 1 - np.arange(W)) / FEATHER, 0, 1)
    fy = np.clip(np.minimum(np.arange(H), H - 1 - np.arange(H)) / FEATHER, 0, 1)
    return np.concatenate([px, ((np.minimum(fy[:, None], fx[None, :]) ** 1.5) * 255)[..., None]], axis=-1)


def lit_parts(base, rwd, awd):
    """What lights up (source px, RGBA): { rearLit, frontLit }."""
    shape = base.shape
    no_text = np.ones(shape[:2], np.float32)
    for rect, arrow, below in TEXT:
        no_text *= 1 - rect_mask(shape, [rect]) * np.clip(below_axis(ARROWS[arrow], shape) - below, 0, 1)

    a_rwd, a_awd, a_front = diff_alpha(rwd, base), diff_alpha(awd, base), diff_alpha(awd, rwd)
    lit = {
        'rearLit': (rwd, a_rwd * no_text * rect_mask(shape, [REGIONS['rear']])),
        'frontLit': (awd, np.minimum(a_awd, a_front) * no_text * rect_mask(shape, [REGIONS['front']])),
    }
    return {k: np.concatenate([img, (al * 255)[..., None]], axis=-1) for k, (img, al) in lit.items()}


def main():
    base, rwd, awd = load('g31-base.webp'), load('g31-rwd.webp'), load('g31-4wd.webp')
    scale = HEIGHT / (CROP[3] - CROP[1])
    W, H = round((CROP[2] - CROP[0]) * scale), HEIGHT

    base_rgba = base_page(base, (W, H))
    data, total = encode(base_rgba)

    sprites, preview = {}, base_rgba.copy()

    def add(name, rgba, show):
        nonlocal total
        page = to_page(rgba, (W, H))
        sprites[name], n = sprite(page)
        if '--dump' in sys.argv:
            Image.fromarray(np.clip(page, 0, 255).astype(np.uint8), 'RGBA').save(
                os.path.join(sys.argv[sys.argv.index('--dump') + 1], name + '.png'))
        total += n
        if show:
            a = page[..., 3:4] / 255.0
            preview[..., :3] = preview[..., :3] * (1 - a) + page[..., :3] * a

    for name, part in lit_parts(base, rwd, awd).items():
        add(name, part, True)

    meta = {'w': W, 'h': H, 'crop': list(CROP), 'scale': scale}
    with open(OUT, 'w', encoding='utf-8', newline='\n') as f:
        f.write("'use strict';\n// Generated by tools/make_car_image.py from art/g31-*.webp: do not edit.\n")
        f.write('module.exports = Object.assign(' + json.dumps(meta) + ", {\n    data: '" + data + "',\n    sprites: {\n")
        for name, s in sprites.items():
            f.write("        %s: { x: %d, y: %d, w: %d, h: %d, data: '%s' },\n" % (name, s['x'], s['y'], s['w'], s['h'], s['data']))
        f.write('    },\n});\n')
    print('car_image.js: %d x %d, %d stops in all, %d KB' % (W, H, total, os.path.getsize(OUT) // 1024))
    print('  ' + ', '.join('%s %dx%d' % (k, v['w'], v['h']) for k, v in sprites.items()))
    if '--preview' in sys.argv:
        Image.fromarray(np.clip(preview, 0, 255).astype(np.uint8), 'RGBA').save(sys.argv[sys.argv.index('--preview') + 1])


if __name__ == '__main__':
    main()
