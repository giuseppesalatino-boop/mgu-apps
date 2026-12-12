'use strict';
/**
 * bench.js - Pista Cluster on the PC, without a car or a head unit:
 *   node tools/bench.js [out.png] [ms] [setting=value ...]
 * Stages app/ + the kit's runtime in a temp folder, runs pista.js with the kit's demo data against a fake
 * cluster-render that keeps every layer, then composites them (the dial effect through a JS copy of dial_fs.js)
 * into a 1920x720 PNG. Also prints what the app sent: layers made, pixel uploads, uniform updates.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const EventEmitter = require('events');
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
    fs.mkdirSync(dst, { recursive: true });
    for (const f of fs.readdirSync(src)) {
        const s = path.join(src, f), d = path.join(dst, f);
        if (fs.statSync(s).isDirectory()) copyDir(s, d); else fs.copyFileSync(s, d);
    }
}
const STAGE = fs.mkdtempSync(path.join(os.tmpdir(), 'pista-bench-'));
copyDir(path.join(ROOT, 'app'), STAGE);
copyDir(KIT, path.join(STAGE, 'kit'));

// ---- the fake cluster-render
const stats = { layers: 0, pixels: 0, uniforms: 0, sets: 0 };
const layers = new Map();
let nextRef = 1;
class FakeCR extends EventEmitter {
    constructor(app) { super(); this.app = app; this.ready = false; }
    connect() { setImmediate(() => { this.ready = true; this.emit('ready'); }); }
    close() { layers.clear(); }
    _make(kind, o) { const ref = nextRef++; layers.set(ref, Object.assign({ kind, ref, visible: true, z: 0, uniforms: {}, binds: {} }, o)); stats.layers++; return ref; }
    image(o) { return this._make('image', o); }
    asset(o) {
        const ref = this._make('asset', o);
        if (SET.noetc2 && /^etc2/.test(o.format)) setImmediate(() => this.emit('refused', 'asset', ref, 'bench: no ETC2', ''));
        return ref;
    }
    effect(o) { return this._make('effect', o); }
    pixels(ref, rects, px) {
        const l = layers.get(ref); if (!l) return false;
        const need = l.kind === 'asset' ? (/^etc2/.test(l.format) ? l.w * l.h * (l.format === 'etc2rgba' ? 1 : 0.5) : l.w * l.h * (l.format === 'r8' ? 1 : 4)) : l.iw * l.ih * 4;
        if (px.length !== need) { console.log('  BENCH: pixels refused, ' + px.length + ' bytes for ' + need); return false; }
        l.px = Buffer.from(px); l.rgba = null; stats.pixels++; l.bytes = need; return true;
    }
    set(ref, o) { Object.assign(layers.get(ref), o); stats.sets++; }
    uniform(ref, name, v) { layers.get(ref).uniforms[name] = v; stats.uniforms++; }
    bind(ref, s, a) { layers.get(ref).binds[s] = a; }
    drop(ref) { layers.delete(ref); stats.drops = (stats.drops || 0) + 1; }
}
const clientPath = path.join(STAGE, 'cluster_render_client.js');
require.cache[require.resolve(clientPath)] = { id: clientPath, filename: clientPath, loaded: true, exports: { ClusterRender: FakeCR, DEFAULT_PATH: '' } };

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
p.start();
const t0 = Date.now();

setTimeout(() => {
    const d = p.car.data();
    if (SET.rpm !== undefined) { p.car.data = () => Object.assign({}, d, { rpm: SET.rpm, speed: SET.speed || d.speed }); p.keys = {}; p._tick(); p._pictures(p.car.data()); }
    const W = 1920, H = 720, out = Buffer.alloc(W * H * 4);
    const ls = [...layers.values()].filter((l) => l.kind !== 'asset' && l.visible !== false).sort((a, b) => (a.z || 0) - (b.z || 0));
    for (const l of ls) {
        if (l.kind === 'image' && l.px) composite(out, W, H, l.x, l.y, l.w, l.h, l.px);
        if (l.kind === 'effect') composite(out, W, H, l.x, l.y, l.w, l.h, l.binds.u_base ? tex(layers.get(l.binds.u_base)) : dialFs(l));
    }
    fs.writeFileSync(OUT, png(W, H, out));
    console.log('bench: ' + (Date.now() - t0) + ' ms, rpm ' + Math.round(p.car.data().rpm) + ', status "' + p.statusText() + '"');
    console.log('bench: layers made ' + stats.layers + ', pixel uploads ' + stats.pixels + ', uniform updates ' + stats.uniforms + ', sets ' + stats.sets + ', pixel memory held ' + ([...layers.values()].reduce((t, l) => t + (l.bytes || 0), 0) / 1048576).toFixed(2) + ' MB');
    console.log('bench: ' + OUT);
    p.stop();
    process.exit(0);
}, RUN_MS);

function composite(out, W, H, x0, y0, w, h, px) {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const tx = x0 + x, ty = y0 + y;
        if (tx < 0 || ty < 0 || tx >= W || ty >= H) continue;
        const s = (y * w + x) * 4, a = px[s + 3] / 255, o = (ty * W + tx) * 4;
        if (!a) continue;
        for (let c = 0; c < 3; c++) out[o + c] = Math.round(px[s + c] * a + out[o + c] * (1 - a));
        out[o + 3] = 255;
    }
}

/** An asset's pixels as RGBA (ETC2 decoded by tools/etc2dec.js). */
function tex(a) {
    if (!a.rgba) a.rgba = /^etc2/.test(a.format) ? etc2.decode(a.px, a.w, a.h, a.format) : a.px;
    return a.rgba;
}

/** dial_fs.js in JS (same maths), for the bench picture. */
function dialFs(l) {
    const U = l.uniforms, lit = { px: tex(layers.get(l.binds.u_lit)) }, w = l.w, h = l.h, px = Buffer.alloc(w * h * 4);
    const [cx, cy] = U.u_c, [rIn, rOut] = U.u_r, [a0, span, nd] = U.u_a, tint = U.u_tint, TAU = Math.PI * 2;
    const dx = Math.cos(nd), dy = Math.sin(nd);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const px_ = x + 0.5 - cx, py = y + 0.5 - cy, r = Math.hypot(px_, py), i = (y * w + x) * 4;
        let c = [0, 0, 0, 0];
        if (span >= 0 && r >= rIn && r <= rOut + 0.5) {
            const off = ((Math.atan2(py, px_) - a0) % TAU + 2 * TAU) % TAU;
            if (off <= span) {
                c = [lit.px[i] / 255, lit.px[i + 1] / 255, lit.px[i + 2] / 255, lit.px[i + 3] / 255];
                const L = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
                const sm = Math.min(1, Math.max(0, (L - 0.35) / 0.15)), band = sm * sm * (3 - 2 * sm) * tint[3];
                for (let k = 0; k < 3; k++) c[k] = c[k] + (tint[k] * (0.35 + 0.65 * L) - c[k]) * band;
            }
        }
        if (U.u_needle && U.u_needle[0] > 0.5) {
            const t = px_ * dx + py * dy, s = Math.abs(px_ * dy - py * dx), lo = rIn - 6, hi = rOut + 6;
            const along = t < lo ? lo - t : t > hi ? t - hi : 0, dist = Math.hypot(along, s);
            const halo = 0.55 * Math.exp(-dist * dist / 180), blade = Math.min(1, Math.max(0, 4.5 - dist)), a = blade + halo * (1 - blade);
            if (a > 0) {
                const n = [1, (0.165 * blade + 0.16 * halo * (1 - blade)) / a, (0.12 * blade + 0.12 * halo * (1 - blade)) / a];
                const oa = a + c[3] * (1 - a);
                for (let k = 0; k < 3; k++) c[k] = (n[k] * a + c[k] * c[3] * (1 - a)) / Math.max(oa, 0.001);
                c[3] = oa;
            }
        }
        for (let k = 0; k < 4; k++) px[i + k] = Math.round(Math.min(1, Math.max(0, c[k])) * 255);
    }
    return px;
}
