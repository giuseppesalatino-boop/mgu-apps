'use strict';
/**
 * bench.js - Pista Cluster on the PC, without a car or a head unit:
 *   node tools/bench.js [out.png] [ms] [setting=value ...]   (also rpm=, speed=, mode=, turn=, lamps=a,b, page=, noetc2=1, notext=1)
 * Stages app/ + the kit's runtime in a temp folder and runs pista.js with the kit's demo data against the REAL
 * cluster_render_client.js, its socket replaced (every message counted, none sent): the client's own checks (pixel
 * lengths, text layer fields, formats) are the car's. The picture is then rebuilt from the state the client keeps for
 * its replay: image layers, assets, effects (base_fs / dial_fs / tex_fs / bar_fs redone in JS), fonts and text
 * layers drawn glyph by glyph as the service does, into a 1920x720 PNG.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const png = require('./png');
const etc2 = require('../app/etc2dec');

const ROOT = path.resolve(__dirname, '..');
const KIT = path.resolve(ROOT, '..', 'vendor', 'idrive7-apps', 'kit', 'runtime');
const args = process.argv.slice(2);
const OUT = args[0] || path.join(os.tmpdir(), 'pista_bench.png');
const RUN_MS = Number(args[1]) || 2500;
const SET = {};
args.slice(2).forEach((a) => { const i = a.indexOf('='); let v = a.slice(i + 1); v = v === 'true' ? true : v === 'false' ? false : isFinite(v) && v !== '' ? Number(v) : v; SET[a.slice(0, i)] = v; });

function copyDir(src, dst) {
    fs.mkdirSync(dst);
    for (const f of fs.readdirSync(src)) {
        const s = path.join(src, f), d = path.join(dst, f);
        if (fs.statSync(s).isDirectory()) copyDir(s, d); else fs.copyFileSync(s, d);
    }
}
const STAGE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pista-bench-')), 'app');
copyDir(path.join(ROOT, 'app'), STAGE);
copyDir(KIT, path.join(STAGE, 'kit'));

// ---- the real client, its socket replaced
const clientPath = path.join(STAGE, 'cluster_render_client.js');
const Real = require(clientPath).ClusterRender;
const stats = { msgs: 0, bytes: 0, byOp: {} };
let CR = null;
class BenchCR extends Real {
    connect() {
        CR = this;
        this.ready = true; this.texts = !SET.notext; this.canvases = false;
        setImmediate(() => this.emit('ready'));
    }
    close() { this.ready = false; }
    _write(buf) { stats.msgs++; stats.bytes += buf.length; }
    _send(obj) { stats.byOp[obj.op] = (stats.byOp[obj.op] || 0) + 1; return super._send(obj); }
    asset(o) {
        const ref = super.asset(o);
        if (SET.noetc2 && /^etc2/.test(o.format)) setImmediate(() => this.emit('refused', 'asset', ref, 'bench: no ETC2', ''));
        return ref;
    }
}
require.cache[require.resolve(clientPath)] = { id: clientPath, filename: clientPath, loaded: true, exports: { ClusterRender: BenchCR, DEFAULT_PATH: '' } };

// ---- the kit's context, minimal
const values = Object.assign({ enabled: true, demo: 'on' }, SET);
const spec = JSON.parse(fs.readFileSync(path.join(STAGE, 'app.json'), 'utf8'));
spec.settings.forEach((s) => { if (!(s.key in values)) values[s.key] = s.default; });
const listeners = [];
const ctx = {
    log: { info: (m) => console.log('  log: ' + m), warn: (m) => console.log('  WARN: ' + m), error: (m) => console.log('  ERROR: ' + m) },
    settings: { get: (k) => values[k], set: (k, v) => { values[k] = v; listeners.forEach((f) => f(k)); }, onChange: (f) => listeners.push(f) },
    signals: { watch: async () => ({ proxy: null, error: 'bench: no car' }), onAvailable() {} },
    spec, dataDir: STAGE,
};
const Pista = require(path.join(STAGE, 'pista.js'));
const p = new Pista(ctx);
if (SET.turn !== undefined) p.st.turn = SET.turn;
if (SET.lamps) SET.lamps.split(',').forEach((k) => { p.st.lamps[k] = true; });
if (SET.mode) p.st.mode = String(SET.mode).replace(/_/g, ' ');
if (SET.page !== undefined) p.page = SET.page;
p.start();
const t0 = Date.now();

setTimeout(() => {
    const d = p.car.data();
    if (SET.rpm !== undefined) { p.car.data = () => Object.assign({}, d, { rpm: SET.rpm, speed: SET.speed || d.speed }); p.keys = {}; p._tick(); p._values(p.car.data()); }
    const W = 1920, H = 720, out = Buffer.alloc(W * H * 4);
    const ls = [...CR.layers.entries()].map(([ref, l]) => Object.assign({ ref }, l))
        .filter((l) => ['image', 'effect', 'text'].indexOf(l.kind) >= 0 && l.opts.visible !== false)
        .sort((a, b) => (a.opts.z || 0) - (b.opts.z || 0) || a.ref - b.ref);
    let held = 0;
    for (const l of ls) {
        const o = l.opts;
        if (l.kind === 'image') composite(out, W, H, o.x, o.y, o.iw || o.w, o.ih || o.h, l.image);
        else if (l.kind === 'effect') composite(out, W, H, o.x, o.y, o.w, o.h, effect(l));
        else if (l.kind === 'text') { if (CR._held(l.ref)) held++; drawText(out, W, H, l); }
    }
    let mem = 0;
    CR.layers.forEach((l) => { if (l.image) mem += l.image.length; });
    fs.writeFileSync(OUT, png(W, H, out));
    console.log('bench: ' + (Date.now() - t0) + ' ms, rpm ' + Math.round(p.car.data().rpm) + ', status "' + p.statusText() + '", page ' + p.page);
    console.log('bench: layers ' + CR.layers.size + ' (' + ['image', 'asset', 'effect', 'font', 'text'].map((k) => k + ' ' + [...CR.layers.values()].filter((l) => l.kind === k).length).join(', ') + ')'
        + (held ? ', text layers held ' + held : '') + ', pixel memory ' + (mem / 1048576).toFixed(2) + ' MB');
    console.log('bench: messages ' + stats.msgs + ' (' + (stats.bytes / 1048576).toFixed(2) + ' MB) ' + JSON.stringify(stats.byOp));
    const before = stats.bytes;
    for (let i = 0; i < 30; i++) p._tick();
    console.log('bench: 30 more frames sent ' + ((stats.bytes - before) / 1024).toFixed(1) + ' KB');
    console.log('bench: ' + OUT);
    p.stop();
    process.exit(0);
}, RUN_MS);

function composite(out, W, H, x0, y0, w, h, px) {
    if (!px) return;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const tx = x0 + x, ty = y0 + y;
        if (tx < 0 || ty < 0 || tx >= W || ty >= H) continue;
        const s = (y * w + x) * 4, a = px[s + 3] / 255, o = (ty * W + tx) * 4;
        if (!a) continue;
        for (let c = 0; c < 3; c++) out[o + c] = Math.round(px[s + c] * a + out[o + c] * (1 - a));
        out[o + 3] = 255;
    }
}

const U = (l, n) => { const m = l.uniforms['0:' + n]; return m ? String(m.v).split(' ').map(Number) : null; };
function tex(ref) {
    const a = CR.layers.get(ref), o = a.opts;
    if (!a.rgba) a.rgba = /^etc2/.test(o.format) ? etc2.decode(a.image, o.w, o.h, o.format) : a.image;
    return { px: a.rgba, w: o.w, h: o.h };
}
const gam = (c, g) => (g === 1 ? c : Math.pow(c, g));

/** The app's effects, redone in JS (same maths as the GLSL). */
function effect(l) {
    const o = l.opts, w = o.w, h = o.h, px = Buffer.alloc(w * h * 4), fsrc = o.fs;
    const bind = (s) => l.binds['0:' + s] && l.binds['0:' + s].asset;
    const g = (U(l, 'u_gamma') || [1])[0];
    const put = (i, c) => { for (let k = 0; k < 4; k++) px[i + k] = Math.round(Math.min(1, Math.max(0, k < 3 ? gam(c[k], g) : c[k])) * 255); };
    if (/u_base/.test(fsrc) || /u_tex/.test(fsrc)) {
        const t = tex(bind(/u_base/.test(fsrc) ? 'u_base' : 'u_tex')), opaque = /u_base/.test(fsrc);
        for (let i = 0; i < w * h * 4; i += 4) put(i, [t.px[i] / 255, t.px[i + 1] / 255, t.px[i + 2] / 255, opaque ? 1 : t.px[i + 3] / 255]);
        return px;
    }
    if (/u_bar/.test(fsrc)) {
        const [bx, by, bw, bh] = U(l, 'u_bar'), f = U(l, 'u_frac')[0], st = U(l, 'u_style')[0], red = U(l, 'u_red')[0];
        if (f < 0) return px;
        const fx = bx + f * bw;
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            const p0 = x + 0.5, p1 = y + 0.5, t = Math.min(1, Math.max(0, (p1 - by) / bh)), i = (y * w + x) * 4;
            let c = [0, 0, 0, 0];
            const cover = Math.min(1, Math.max(0, fx - p0));
            if (p1 >= by + 1 && p1 <= by + bh - 1 && p0 >= bx + 1 && cover > 0) {
                let rgb;
                if (st < 0.5) rgb = [1 - 0.278 * t, 1 - 0.263 * t, 1 - 0.247 * t];
                else if (t < 0.5) rgb = [1 - 0.098 * 2 * t, 1 - 0.09 * 2 * t, 1 - 0.082 * 2 * t];
                else rgb = [0.902 - 0.18 * (2 * t - 1), 0.91 - 0.173 * (2 * t - 1), 0.918 - 0.165 * (2 * t - 1)];
                if (red > 0.5 || (st > 0.5 && p0 > bx + 0.9 * bw)) rgb = [1, 0.165, 0.122];
                c = rgb.concat(cover);
            }
            const mw = st < 0.5 ? 1.5 : 2, mh = st < 0.5 ? 4 : 5;
            if (Math.abs(p0 - fx) <= mw && p1 >= by - mh && p1 <= by + bh + mh) c = [1, 1, 1, 1];
            put(i, c);
        }
        return px;
    }
    // the dial
    const lit = tex(bind('u_lit')).px, TAU = Math.PI * 2;
    const [cx, cy] = U(l, 'u_c'), [rIn, rOut] = U(l, 'u_r'), [a0, span, nd] = U(l, 'u_a'), tint = U(l, 'u_tint'), needle = U(l, 'u_needle');
    const dx = Math.cos(nd), dy = Math.sin(nd);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const qx = x + 0.5 - cx, qy = y + 0.5 - cy, r = Math.hypot(qx, qy), i = (y * w + x) * 4;
        let c = [0, 0, 0, 0];
        if (span >= 0 && r >= rIn && r <= rOut + 0.5) {
            const off = ((Math.atan2(qy, qx) - a0) % TAU + 2 * TAU) % TAU;
            if (off <= span) {
                c = [lit[i] / 255, lit[i + 1] / 255, lit[i + 2] / 255, lit[i + 3] / 255];
                const L = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
                const sm = Math.min(1, Math.max(0, (L - 0.35) / 0.15)), band = sm * sm * (3 - 2 * sm) * tint[3];
                for (let k = 0; k < 3; k++) c[k] = c[k] + (tint[k] * (0.35 + 0.65 * L) - c[k]) * band;
            }
        }
        if (needle && needle[0] > 0.5) {
            const t = qx * dx + qy * dy, s = Math.abs(qx * dy - qy * dx), lo = rIn - 6, hi = rOut + 6;
            const along = t < lo ? lo - t : t > hi ? t - hi : 0, dist = Math.hypot(along, s);
            const halo = 0.55 * Math.exp(-dist * dist / 180), blade = Math.min(1, Math.max(0, 4.5 - dist)), a = blade + halo * (1 - blade);
            if (a > 0) {
                const n = [1, (0.165 * blade + 0.16 * halo * (1 - blade)) / a, (0.12 * blade + 0.12 * halo * (1 - blade)) / a];
                const oa = a + c[3] * (1 - a);
                for (let k = 0; k < 3; k++) c[k] = (n[k] * a + c[k] * c[3] * (1 - a)) / Math.max(oa, 0.001);
                c[3] = oa;
            }
        }
        put(i, c);
    }
    return px;
}

/** A text layer as the service draws it: its font's glyphs from the r8 atlas, aligned in the rect, coloured. */
function drawText(out, W, H, l) {
    const o = l.opts, f = CR.layers.get(o.font);
    if (!f || !l.text) return;
    if (!f.glyphMap) {
        f.glyphMap = {};
        String(f.msg.glyphs).split(' ').forEach((s) => { const [cp, r] = s.split(':'); f.glyphMap[cp] = r.split(',').map(Number); });
    }
    const at = CR.layers.get(f.msg.asset), aw = at.opts.w, A = at.image, col = o.color;
    const chars = Array.from(l.text), gs = chars.map((ch) => f.glyphMap[ch.charCodeAt(0)]);
    const tw = gs.reduce((s, q) => s + (q ? q[6] : 0), 0) + Math.max(0, chars.length - 1) * (o.spacing || 0);
    let pen = o.align === 'center' ? o.x + (o.w - tw) / 2 : o.align === 'right' ? o.x + o.w - tw : o.x;
    gs.forEach((q) => {
        if (!q) return;
        const [gx, gy, gw, gh, left, top, adv] = q;
        const ox = Math.round(pen + left), oy = Math.round(o.y + top);
        for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
            const tx = ox + x, ty = oy + y;
            if (tx < 0 || ty < 0 || tx >= W || ty >= H) continue;
            const a = A[(gy + y) * aw + gx + x] / 255 * col[3], i = (ty * W + tx) * 4;
            if (!a) continue;
            for (let c = 0; c < 3; c++) out[i + c] = Math.round(col[c] * 255 * a + out[i + c] * (1 - a));
        }
        pen += adv + (o.spacing || 0);
    });
}
