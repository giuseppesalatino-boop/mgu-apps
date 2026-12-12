'use strict';
/**
 * gfx.js - Pista Cluster's pictures, made on a PC from the design preview (tools/export.js) and only read here:
 * no drawing of curves or gradients on the head unit, only copies and glyph blits into small buffers.
 *
 *   const A = gfx.assets(dir)      the assets folder (assets.pack in the build, the plain folder on a PC)
 *   A.raw('base_apm.rgba.gz')      -> Buffer (gunzipped)        A.json('layout_ap.json.gz') -> object
 *   const T = new gfx.Text(A)      glyph atlases (Orbitron 800, the preview's italic() look, 0 without the slash)
 *   T.width(font, str)  T.draw(img, font, str, x, y, align, rgb)   x, y in the image's px (y = the text's middle)
 *   const img = gfx.image(w, h)    { w, h, px }: RGBA, straight alpha, transparent
 *   gfx.clear(img)  gfx.blit(img, sprite, dx, dy)  gfx.rect(img, x, y, w, h, rgba)
 * Plain Node 8.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const MAGIC = 'MGUPACK1';

/** The assets: the build's assets.pack (kit/tools/pack_data.py: each file raw-deflated, JSON index), else the folder. */
function assets(dir) {
    const pack = dir.replace(/[\\/]+$/, '') + '.pack';
    let read;
    if (fs.existsSync(pack)) {
        const fd = fs.openSync(pack, 'r'), head = Buffer.alloc(12);
        fs.readSync(fd, head, 0, 12, 0);
        if (head.toString('latin1', 0, 8) !== MAGIC) throw new Error(pack + ': not a data pack');
        const ilen = head.readUInt32LE(8), ibuf = Buffer.alloc(ilen);
        fs.readSync(fd, ibuf, 0, ilen, 12);
        const index = JSON.parse(zlib.inflateRawSync(ibuf).toString('utf8')), base = 12 + ilen;
        read = (name) => {
            const e = index.files[name];
            if (!e) throw new Error('asset missing: ' + name);
            const b = Buffer.alloc(e[1]);
            fs.readSync(fd, b, 0, e[1], base + e[0]);
            return zlib.inflateRawSync(b);
        };
    } else read = (name) => fs.readFileSync(path.join(dir, name));
    const raw = (name) => zlib.gunzipSync(read(name));
    return { raw, json: (name) => JSON.parse(raw(name).toString('utf8')) };
}

const image = (w, h) => ({ w, h, px: Buffer.alloc(w * h * 4, 0) });
const clear = (img) => { img.px.fill(0); return img; };

/** Straight-alpha "over" of one pixel. */
function over(p, i, r, g, b, a) {
    if (a <= 0) return;
    const da = p[i + 3];
    if (a >= 255 || da === 0) { p[i] = r; p[i + 1] = g; p[i + 2] = b; p[i + 3] = a; return; }
    const sa = a / 255, d = da / 255 * (1 - sa), oa = sa + d;
    p[i] = Math.round((r * sa + p[i] * d) / oa);
    p[i + 1] = Math.round((g * sa + p[i + 1] * d) / oa);
    p[i + 2] = Math.round((b * sa + p[i + 2] * d) / oa);
    p[i + 3] = Math.round(oa * 255);
}

/** sprite = { w, h, px } (straight alpha) composited at (dx, dy). */
function blit(img, s, dx, dy) {
    for (let y = 0; y < s.h; y++) {
        const ty = y + dy;
        if (ty < 0 || ty >= img.h) continue;
        for (let x = 0; x < s.w; x++) {
            const tx = x + dx;
            if (tx < 0 || tx >= img.w) continue;
            const si = (y * s.w + x) * 4;
            over(img.px, (ty * img.w + tx) * 4, s.px[si], s.px[si + 1], s.px[si + 2], s.px[si + 3]);
        }
    }
}

function rect(img, x, y, w, h, c) {
    const x0 = Math.max(0, Math.round(x)), y0 = Math.max(0, Math.round(y));
    const x1 = Math.min(img.w, Math.round(x + w)), y1 = Math.min(img.h, Math.round(y + h));
    for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) over(img.px, (yy * img.w + xx) * 4, c[0], c[1], c[2], c[3] === undefined ? 255 : c[3]);
}

const hex = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));

class Text {
    constructor(A) {
        const meta = A.json('fonts.json.gz');
        this.aw = meta.w; this.atlas = A.raw('font.a8.gz'); this.fonts = meta.fonts;
    }
    width(font, str) {
        const f = this.fonts[font]; let w = 0;
        for (const ch of String(str)) { const g = f.glyphs[ch]; w += g ? g.adv : f.size * 0.3; }
        return w;
    }
    /** As the preview's italic(): x is the left, middle or right of the advance (align), y the middle line. */
    draw(img, font, str, x, y, align, color) {
        const f = this.fonts[font], rgb = typeof color === 'string' ? hex(color) : color;
        if (!f) return;
        const w = this.width(font, str);
        let pen = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
        for (const ch of String(str)) {
            const g = f.glyphs[ch];
            if (!g) { pen += f.size * 0.3; continue; }
            const ox = Math.round(pen + g.ox), oy = Math.round(y + g.oy);
            for (let gy = 0; gy < g.h; gy++) {
                const ty = oy + gy;
                if (ty < 0 || ty >= img.h) continue;
                const row = (g.y + gy) * this.aw + g.x;
                for (let gx = 0; gx < g.w; gx++) {
                    const a = this.atlas[row + gx];
                    if (!a) continue;
                    const tx = ox + gx;
                    if (tx < 0 || tx >= img.w) continue;
                    over(img.px, (ty * img.w + tx) * 4, rgb[0], rgb[1], rgb[2], a);
                }
            }
            pen += g.adv;
        }
        return w;
    }
}

module.exports = { assets, image, clear, blit, rect, over, hex, Text };
