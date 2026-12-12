'use strict';
/**
 * etc2dec.js - an ETC2 decoder for the bench (written from the Khronos spec, independent of the encoder):
 *   decode(buf, w, h, 'etc2rgb' | 'etc2rgba') -> RGBA Buffer
 * RGB blocks: individual, differential, T, H and planar modes. RGBA: an EAC alpha block before each RGB block.
 */
const MOD = [[2, 8], [5, 17], [9, 29], [13, 42], [18, 60], [24, 80], [33, 106], [47, 183]];
const DIST = [3, 6, 11, 16, 23, 32, 41, 64];
const EAC = [
    [-3, -6, -9, -15, 2, 5, 8, 14], [-3, -7, -10, -13, 2, 6, 9, 12], [-2, -5, -8, -13, 1, 4, 7, 12],
    [-2, -4, -6, -13, 1, 3, 5, 12], [-3, -6, -8, -12, 2, 5, 7, 11], [-3, -7, -9, -11, 2, 6, 8, 10],
    [-4, -7, -8, -11, 3, 6, 7, 10], [-3, -5, -8, -11, 2, 4, 7, 10], [-2, -6, -8, -10, 1, 5, 7, 9],
    [-2, -5, -8, -10, 1, 4, 7, 9], [-2, -4, -8, -10, 1, 3, 7, 9], [-2, -5, -7, -10, 1, 4, 6, 9],
    [-3, -4, -7, -10, 2, 3, 6, 9], [-1, -2, -3, -10, 0, 1, 2, 9], [-4, -6, -8, -9, 3, 5, 7, 8],
    [-3, -5, -7, -9, 2, 4, 6, 8]];
const cl = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);
const x4 = (v) => v * 17, x5 = (v) => (v << 3) | (v >> 2), x6 = (v) => (v << 2) | (v >> 4), x7 = (v) => (v << 1) | (v >> 6);
const s3 = (v) => (v & 4 ? v - 8 : v);

/** One RGB block (8 bytes at o) into out: 16 [r, g, b], pixel i = x * 4 + y. */
function rgbBlock(b, o, out) {
    const B = (k) => b[o + k];
    const hi = (B(4) << 8) | B(5), lo = (B(6) << 8) | B(7);
    const idx = (i) => (((hi >> i) & 1) << 1) | ((lo >> i) & 1);
    const diff = B(3) & 2, flip = B(3) & 1;
    if (diff) {
        const R = B(0) >> 3, G = B(1) >> 3, Bl = B(2) >> 3;
        const R2 = R + s3(B(0) & 7), G2 = G + s3(B(1) & 7), B2 = Bl + s3(B(2) & 7);
        if (R2 < 0 || R2 > 31) {                                    // T mode
            const c1 = [x4((((B(0) >> 3) & 3) << 2) | (B(0) & 3)), x4(B(1) >> 4), x4(B(1) & 15)];
            const c2 = [x4(B(2) >> 4), x4(B(2) & 15), x4(B(3) >> 4)];
            const d = DIST[(((B(3) >> 2) & 3) << 1) | (B(3) & 1)];
            const p = [c1, c2.map((c) => cl(c + d)), c2, c2.map((c) => cl(c - d))];
            for (let i = 0; i < 16; i++) out[i] = p[idx(i)];
            return;
        }
        if (G2 < 0 || G2 > 31) {                                    // H mode
            const r1 = (B(0) >> 3) & 15, g1 = ((B(0) & 7) << 1) | ((B(1) >> 4) & 1);
            const b1 = (((B(1) >> 3) & 1) << 3) | ((B(1) & 3) << 1) | (B(2) >> 7);
            const r2 = (B(2) >> 3) & 15, g2 = ((B(2) & 7) << 1) | (B(3) >> 7), b2 = (B(3) >> 3) & 15;
            const v1 = (r1 << 8) | (g1 << 4) | b1, v2 = (r2 << 8) | (g2 << 4) | b2;
            const d = DIST[(((B(3) >> 2) & 1) << 2) | ((B(3) & 1) << 1) | (v1 >= v2 ? 1 : 0)];
            const c1 = [x4(r1), x4(g1), x4(b1)], c2 = [x4(r2), x4(g2), x4(b2)];
            const p = [c1.map((c) => cl(c + d)), c1.map((c) => cl(c - d)), c2.map((c) => cl(c + d)), c2.map((c) => cl(c - d))];
            for (let i = 0; i < 16; i++) out[i] = p[idx(i)];
            return;
        }
        if (B2 < 0 || B2 > 31) {                                    // planar
            const RO = x6((B(0) >> 1) & 63), GO = x7(((B(0) & 1) << 6) | ((B(1) >> 1) & 63));
            const BO = x6(((B(1) & 1) << 5) | (((B(2) >> 3) & 3) << 3) | ((B(2) & 3) << 1) | (B(3) >> 7));
            const RH = x6((((B(3) >> 2) & 31) << 1) | (B(3) & 1)), GH = x7(B(4) >> 1), BH = x6(((B(4) & 1) << 5) | (B(5) >> 3));
            const RV = x6(((B(5) & 7) << 3) | (B(6) >> 5)), GV = x7(((B(6) & 31) << 2) | (B(7) >> 6)), BV = x6(B(7) & 63);
            for (let x = 0; x < 4; x++) for (let y = 0; y < 4; y++) {
                const f = (O, H, V) => cl((x * (H - O) + y * (V - O) + 4 * O + 2) >> 2);
                out[x * 4 + y] = [f(RO, RH, RV), f(GO, GH, GV), f(BO, BH, BV)];
            }
            return;
        }
        rgbSub(out, [x5(R), x5(G), x5(Bl)], [x5(R2), x5(G2), x5(B2)], B(3), flip, idx);
        return;
    }
    rgbSub(out, [x4(B(0) >> 4), x4(B(1) >> 4), x4(B(2) >> 4)], [x4(B(0) & 15), x4(B(1) & 15), x4(B(2) & 15)], B(3), flip, idx);
}
function rgbSub(out, c1, c2, b3, flip, idx) {
    const t1 = MOD[b3 >> 5], t2 = MOD[(b3 >> 2) & 7];
    for (let x = 0; x < 4; x++) for (let y = 0; y < 4; y++) {
        const i = x * 4 + y, second = flip ? y >= 2 : x >= 2, c = second ? c2 : c1, t = second ? t2 : t1;
        const k = idx(i), m = k === 0 ? t[0] : k === 1 ? t[1] : k === 2 ? -t[0] : -t[1];
        out[i] = [cl(c[0] + m), cl(c[1] + m), cl(c[2] + m)];
    }
}
function alphaBlock(b, o, out) {
    const base = b[o], mul = b[o + 1] >> 4, tab = EAC[b[o + 1] & 15];
    // 48 bits of 3-bit indices as two 24-bit numbers (Node 8 on the MGU has no BigInt); no index crosses bit 24
    const hi = (b[o + 2] << 16) | (b[o + 3] << 8) | b[o + 4], lo = (b[o + 5] << 16) | (b[o + 6] << 8) | b[o + 7];
    for (let i = 0; i < 16; i++) {
        const p = 45 - 3 * i;
        out[i] = cl(base + tab[(p >= 24 ? hi >> (p - 24) : lo >> p) & 7] * mul);
    }
}

function decode(buf, w, h, format) {
    const rgba = format === 'etc2rgba', bs = rgba ? 16 : 8, px = Buffer.alloc(w * h * 4);
    const c = new Array(16), a = new Array(16).fill(255);
    let o = 0;
    for (let by = 0; by < h; by += 4) for (let bx = 0; bx < w; bx += 4, o += bs) {
        if (rgba) alphaBlock(buf, o, a);
        rgbBlock(buf, o + (rgba ? 8 : 0), c);
        for (let x = 0; x < 4; x++) for (let y = 0; y < 4; y++) {
            const i = x * 4 + y, p = ((by + y) * w + bx + x) * 4;
            px[p] = c[i][0]; px[p + 1] = c[i][1]; px[p + 2] = c[i][2]; px[p + 3] = a[i];
        }
    }
    return px;
}
module.exports = { decode };
