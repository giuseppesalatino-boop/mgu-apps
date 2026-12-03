'use strict';
/**
 * da_tile.js - the compact tile format (index.json "fmt": 2), written by tools/extract-osm.js, read by da_db.
 * Coordinates in 1e-5 degrees as differences: signs sorted by latitude, each from the one before; a road's
 * vertices from its previous vertex (its first from 0). Roads simplified to 2 m (Douglas-Peucker), so straight
 * stretches keep their two ends only. fmt 1 (absolute coordinates) is read as it is.
 * Node 8: no ?., ??, object spread or optional catch binding.
 */
const SIMPLIFY_M = 2;

/** points [[lat, lon] in 1e-5 deg] -> the ones to keep (first and last always). */
function simplify(p, tol) {
    if (p.length < 3) return p;
    const k = Math.cos(p[0][0] / 1e5 * Math.PI / 180) * 1.11195, m = p.map((q) => [q[1] * k, q[0] * 1.11195]);
    const keep = p.map(() => false);
    keep[0] = keep[p.length - 1] = true;
    const st = [[0, p.length - 1]];
    while (st.length) {
        const ab = st.pop(), a = ab[0], b = ab[1];
        const ax = m[a][0], ay = m[a][1], dx = m[b][0] - ax, dy = m[b][1] - ay, L = Math.sqrt(dx * dx + dy * dy);
        let md = 0, mi = -1;
        for (let i = a + 1; i < b; i++) {
            // from the line a-b; a closed loop (a = b): from a
            const d = L > 0.01 ? Math.abs(dx * (ay - m[i][1]) - (ax - m[i][0]) * dy) / L : Math.hypot(m[i][0] - ax, m[i][1] - ay);
            if (d > md) { md = d; mi = i; }
        }
        if (md > tol) { keep[mi] = true; st.push([a, mi], [mi, b]); }
    }
    return p.filter((q, i) => keep[i]);
}

/** a tile { n, w } in the plain form -> fmt 2. */
function encode(t, tol) {
    tol = tol == null ? SIMPLIFY_M : tol;
    let pa = 0, po = 0;
    const n = t.n.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((s) => {
        const r = [s[0] - pa, s[1] - po, s[2]];
        if (s[3] && s[3].length) r.push(s[3]);
        pa = s[0]; po = s[1];
        return r;
    });
    const w = t.w.map((x) => {
        const pts = [];
        for (let i = 5; i + 1 < x.length; i += 2) pts.push([x[i], x[i + 1]]);
        const out = x.slice(0, 5);
        let a = 0, o = 0;
        simplify(pts, tol).forEach((q) => { out.push(q[0] - a, q[1] - o); a = q[0]; o = q[1]; });
        return out;
    });
    return { n: n, w: w };
}

/** fmt 2 -> the plain form da_db works on: n [lat, lon, type, [bearings]], w [sf, sb, of, ob, ow, lat, lon, ...]. */
function decode(t) {
    let a = 0, o = 0;
    const n = (t.n || []).map((s) => { a += s[0]; o += s[1]; return [a, o, s[2], s[3] || []]; });
    const w = (t.w || []).map((x) => {
        const out = x.slice(0, 5);
        let la = 0, lo = 0;
        for (let i = 5; i + 1 < x.length; i += 2) { la += x[i]; lo += x[i + 1]; out.push(la, lo); }
        return out;
    });
    return { n: n, w: w };
}

module.exports = { encode, decode, simplify, SIMPLIFY_M };
