'use strict';
/**
 * da_signs.js - the road signs, drawn (no pictures): speed limit, no overtaking, no entry, stop, give way and
 * the traffic-light and level-crossing warnings and the roundabout sign, in the shapes of the Italian Codice della Strada, plus the
 * distance (or a word) above a sign. Each slot is one picture of SW x SH (RGBA) for its own cluster layer.
 * Node 8: no ?., ??, object spread or optional catch binding.
 */
const { Canvas } = require('./kit/canvas');

const SW = 128, SH = 128;           // a slot: the sign
const TOP = 52;                     // a sign ahead: its distance above it, as BMW's cluster does (nothing under it: the warning lights are there)
const BLUE = '#0a4fa3', RED = '#d0021b', WHITE = '#ffffff', BLACK = '#111111', AMBER = '#ffb000', GREEN = '#21c45a';

function poly(n, cx, cy, r, rot) {
    const out = [];
    for (let i = 0; i < n; i++) {
        const a = (rot + i * 360 / n) * Math.PI / 180;
        out.push([cx + r * Math.sin(a), cy - r * Math.cos(a)]);
    }
    return out;
}

/** A convex polygon from quads fanned from its first corner: the kit's screen recorder has quad but no convex. */
function fill(cv, pts, c) {
    if (typeof cv.convex === 'function') { cv.convex(pts, c); return; }   // one piece: no seam along the fan's diagonals
    for (let i = 1; i + 1 < pts.length; i += 2) {
        const d = pts[i + 2] || pts[i + 1];
        cv.quad([pts[0], pts[i], pts[i + 1], d], c);
    }
}

function ring(cv, cx, cy, r, c) {
    cv.circle(cx, cy, r + 3, [0, 0, 0, 160]);     // a dark edge, readable on any cluster colour
    cv.circle(cx, cy, r, RED);
    cv.circle(cx, cy, r * 0.78, WHITE);
}

function speedLimit(cv, cx, cy, r, kmh) {
    ring(cv, cx, cy, r, RED);
    const s = String(kmh);
    let size = s.length > 2 ? r * 0.78 : r * 0.98;
    while (cv.textWidth(s, size, { literal: true, font: 'bold' }) > r * 1.3 && size > 10) size--;
    cv.text(s, cx, cy + size * 0.36, size, BLACK, { literal: true, font: 'bold', align: 'center' });
}

/** A car seen from behind: body, roof and two wheels. */
function car(cv, cx, cy, w, c) {
    const h = w * 0.62;
    cv.roundRect(cx - w * 0.36, cy - h * 0.5, w * 0.72, h * 0.42, w * 0.1, c);            // roof
    cv.roundRect(cx - w * 0.5, cy - h * 0.15, w, h * 0.5, w * 0.12, c);                  // body
    cv.roundRect(cx - w * 0.44, cy + h * 0.3, w * 0.2, h * 0.25, w * 0.05, c);           // wheels
    cv.roundRect(cx + w * 0.24, cy + h * 0.3, w * 0.2, h * 0.25, w * 0.05, c);
    cv.roundRect(cx - w * 0.28, cy - h * 0.42, w * 0.56, h * 0.22, w * 0.06, WHITE);     // rear window
}

function noOvertaking(cv, cx, cy, r) {
    ring(cv, cx, cy, r, RED);
    car(cv, cx - r * 0.33, cy + r * 0.05, r * 0.6, RED);     // CdS fig. II 48: the red car on the left
    car(cv, cx + r * 0.33, cy + r * 0.05, r * 0.6, BLACK);
}

function stop(cv, cx, cy, r) {
    fill(cv, poly(8, cx, cy, r + 3, 22.5), [0, 0, 0, 160]);
    fill(cv, poly(8, cx, cy, r, 22.5), WHITE);
    fill(cv, poly(8, cx, cy, r * 0.9, 22.5), RED);
    let size = r * 0.62;
    while (cv.textWidth('STOP', size, { literal: true, font: 'bold' }) > r * 1.6 && size > 10) size--;
    cv.text('STOP', cx, cy + size * 0.36, size, WHITE, { literal: true, font: 'bold', align: 'center' });
}

/** A triangle with rounded look: dark edge, red border, white inside. up: point up (danger), else down (give way). */
function triangle(cv, cx, cy, r, up) {
    const rot = up ? 0 : 180, oy = up ? r * 0.12 : -r * 0.12;
    fill(cv, poly(3, cx, cy + oy, r * 1.12 + 4, rot), [0, 0, 0, 160]);
    fill(cv, poly(3, cx, cy + oy, r * 1.12, rot), RED);
    fill(cv, poly(3, cx, cy + oy, r * 0.72, rot), WHITE);
}

function giveWay(cv, cx, cy, r) { triangle(cv, cx, cy, r, false); }

function signals(cv, cx, cy, r) {
    triangle(cv, cx, cy, r, true);
    const w = r * 0.3, h = r * 0.74, x = cx - w / 2, y = cy - h * 0.32;
    cv.roundRect(x, y, w, h, w * 0.3, BLACK);
    const lr = w * 0.3;
    cv.circle(cx, y + h * 0.2, lr, RED);
    cv.circle(cx, y + h * 0.5, lr, AMBER);
    cv.circle(cx, y + h * 0.8, lr, GREEN);
}

/** CdS fig. II 47, no entry (senso vietato): red disc, white bar. Shown when driving the wrong way on a motorway. */
function noEntry(cv, cx, cy, r) {
    cv.circle(cx, cy, r + 3, [0, 0, 0, 160]);
    cv.circle(cx, cy, r, RED);
    cv.roundRect(cx - r * 0.62, cy - r * 0.15, r * 1.24, r * 0.3, r * 0.03, WHITE);
}

/** CdS fig. II 7, level crossing with barriers: a black fence in the danger triangle. */
function crossingGates(cv, cx, cy, r) {
    triangle(cv, cx, cy, r, true);
    const t = r * 0.065;
    for (let i = 0; i < 5; i++) cv.roundRect(cx - r * 0.33 + i * r * 0.165 - t / 2, cy - r * 0.02, t, r * 0.42, t * 0.3, BLACK);
    cv.roundRect(cx - r * 0.38, cy + r * 0.07, r * 0.76, t, t * 0.3, BLACK);
    cv.roundRect(cx - r * 0.38, cy + r * 0.25, r * 0.76, t, t * 0.3, BLACK);
}

/** CdS fig. II 8, level crossing without barriers: a steam engine, facing left, in the danger triangle. */
function crossingOpen(cv, cx, cy, r) {
    triangle(cv, cx, cy, r, true);
    cv.roundRect(cx - r * 0.38, cy + r * 0.06, r * 0.5, r * 0.2, r * 0.04, BLACK);         // boiler
    cv.roundRect(cx + r * 0.06, cy - r * 0.08, r * 0.22, r * 0.34, r * 0.03, BLACK);       // cab
    cv.roundRect(cx + r * 0.11, cy - r * 0.03, r * 0.11, r * 0.09, r * 0.02, WHITE);       // its window
    cv.roundRect(cx - r * 0.3, cy - r * 0.06, r * 0.1, r * 0.14, r * 0.02, BLACK);         // chimney
    cv.roundRect(cx - r * 0.42, cy + r * 0.26, r * 0.72, r * 0.05, r * 0.02, BLACK);       // frame
    for (const x of [-0.27, -0.07, 0.17]) cv.circle(cx + r * x, cy + r * 0.35, r * 0.075, BLACK);
}

/** CdS fig. II 84, "rotatoria": the blue round sign at every Italian roundabout, three white arrows going
 *  round anticlockwise. Shown ahead of a roundabout's entry. */
function roundabout(cv, cx, cy, r) {
    cv.circle(cx, cy, r + 3, [0, 0, 0, 160]);
    cv.circle(cx, cy, r, BLUE);
    const rm = r * 0.5, hw = r * 0.1;
    for (let k = 0; k < 3; k++) {
        const a0 = k * 120 + 28, a1 = k * 120 + 118;
        cv.arc(cx, cy, rm - hw, rm + hw, a0, a1, WHITE);
        // the head at a0, pointing the way round (anticlockwise: decreasing angle)
        const t = a0 * Math.PI / 180, px = cx + Math.sin(t) * rm, py = cy - Math.cos(t) * rm;
        const dx = -Math.cos(t), dy = -Math.sin(t), nx = Math.sin(t), ny = -Math.cos(t), h = r * 0.22;
        fill(cv, [[px + dx * h * 1.1, py + dy * h * 1.1], [px + nx * h, py + ny * h], [px - nx * h, py - ny * h]], WHITE);
    }
}

function distText(m) {
    if (m == null) return '';
    if (m < 100) return Math.max(10, Math.round(m / 10) * 10) + ' m';
    return Math.round(m / 50) * 50 + ' m';
}

/** One slot's picture. what: { kind: 'limit', kmh } | { kind: 'nopass' } | { kind: 'no_entry', text }
 *  | { kind: 'stop'|'give_way'|'signals'|'crossing_gates'|'crossing_open', dist }. */
function top(what) { return what && (what.dist != null || what.text) ? TOP : 0; }

/** The sign alone, centred on cx, cy, radius r: for the cluster's slots and the app's own screen. */
function draw(cv, what, cx, cy, r) {
    const f = { limit: speedLimit, nopass: noOvertaking, no_entry: noEntry, stop: stop, give_way: giveWay, signals: signals,
        crossing_gates: crossingGates, crossing_open: crossingOpen, roundabout: roundabout }[what.kind];
    if (f) f(cv, cx, cy, r, what.kmh);
}

/** A slot's picture size at scale sc, in cluster pixels: drawn at that size, so the renderer shows it 1:1, not resampled. */
// triangles drawn bigger, so they look as big as the round signs beside them (photo of the cluster, 2026-12-03)
const TRI = { give_way: 1, signals: 1, crossing_gates: 1, crossing_open: 1 };
const TRI_K = 1.2;
function size(what, sc) {
    sc = sc || 1;
    const base = sc;
    if (what && TRI[what.kind]) sc *= TRI_K;
    const w = Math.round(SW * sc), oy = Math.round(top(what) * base);
    return { w: w, h: Math.round(SH * sc) + oy, oy: oy, sc: sc, base: base };
}

function slot(what, cv, sc) {
    const z = size(what, sc);
    if (!cv || cv.w !== z.w || cv.h !== z.h) cv = new Canvas(z.w, z.h);
    cv.clear([0, 0, 0, 0]);
    const cx = z.w / 2, cy = z.oy + z.w / 2, r = z.w / 2 - 8 * z.sc;
    draw(cv, what, cx, cy, r);
    const t = what.text || (what.dist != null ? distText(what.dist) : '');
    if (t) {
        let fs = 44 * z.base;
        while (cv.textWidth(t, fs, { literal: true, font: 'bold' }) > z.w - 4 && fs > 20 * z.base) fs--;
        // white on the cluster's dark grey, with a soft dark edge so it reads over the map too
        const ty = z.oy - 10 * z.base, e = Math.max(1, 2 * z.base);
        for (const d of [[-e, 0], [e, 0], [0, -e], [0, e]]) cv.text(t, cx + d[0], ty + d[1], fs, [0, 0, 0, 150], { literal: true, font: 'bold', align: 'center' });
        cv.text(t, cx, ty, fs, WHITE, { literal: true, font: 'bold', align: 'center' });
    }
    return cv;
}

/** A stable text for a slot, to redraw only when it changes. */
function key(what) { return what ? what.kind + ':' + (what.kmh || '') + ':' + distText(what.dist) + ':' + (what.text || '') : ''; }

module.exports = { slot, size, draw, key, distText, top, SW, SH, TOP, speedLimit, noOvertaking, noEntry, stop, giveWay, signals, crossingGates, crossingOpen, roundabout };
