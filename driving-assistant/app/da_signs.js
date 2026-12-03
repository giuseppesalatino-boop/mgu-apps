'use strict';
/**
 * da_signs.js - the road signs, drawn (no pictures): speed limit, no overtaking, stop, give way and the
 * traffic-light warning, in the shapes of the Vienna convention as used in Italy, plus the distance under a
 * sign ahead. Each slot is one picture of SW x SH (RGBA) for its own cluster layer.
 * Node 8: no ?., ??, object spread or optional catch binding.
 */
const { Canvas } = require('./kit/canvas');

const SW = 128, SH = 128;           // a slot: the sign
const TOP = 52;                     // a sign ahead: its distance above it, as BMW's cluster does (nothing under it: the warning lights are there)
const RED = '#d0021b', WHITE = '#ffffff', BLACK = '#111111', AMBER = '#ffb000', GREEN = '#21c45a';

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

function distText(m) {
    if (m == null) return '';
    if (m < 100) return Math.max(10, Math.round(m / 10) * 10) + ' m';
    return Math.round(m / 50) * 50 + ' m';
}

/** One slot's picture. what: { kind: 'limit', kmh } | { kind: 'nopass' } | { kind: 'stop'|'give_way'|'signals', dist }. */
function top(what) { return what && what.dist != null ? TOP : 0; }

function slot(what, cv) {
    const oy = top(what);
    if (!cv || cv.h !== SH + oy) cv = new Canvas(SW, SH + oy);
    cv.clear([0, 0, 0, 0]);
    const cx = SW / 2, cy = oy + SW / 2, r = SW / 2 - 8;
    if (what.kind === 'limit') speedLimit(cv, cx, cy, r, what.kmh);
    else if (what.kind === 'nopass') noOvertaking(cv, cx, cy, r);
    else if (what.kind === 'stop') stop(cv, cx, cy, r);
    else if (what.kind === 'give_way') giveWay(cv, cx, cy, r);
    else if (what.kind === 'signals') signals(cv, cx, cy, r);
    if (what.dist != null) {
        const t = distText(what.dist);
        let size = 44;
        while (cv.textWidth(t, size, { literal: true, font: 'bold' }) > SW - 4 && size > 20) size--;
        // white on the cluster's dark grey, with a soft dark edge so it reads over the map too
        for (const d of [[-2, 0], [2, 0], [0, -2], [0, 2]]) cv.text(t, cx + d[0], oy - 10 + d[1], size, [0, 0, 0, 150], { literal: true, font: 'bold', align: 'center' });
        cv.text(t, cx, oy - 10, size, WHITE, { literal: true, font: 'bold', align: 'center' });
    }
    return cv;
}

/** A stable text for a slot, to redraw only when it changes. */
function key(what) { return what ? what.kind + ':' + (what.kmh || '') + ':' + distText(what.dist) : ''; }

module.exports = { slot, key, distText, top, SW, SH, TOP, speedLimit, noOvertaking, stop, giveWay, signals };
