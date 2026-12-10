'use strict';
/**
 * Writes apps/cluster_themes/hud/layouts/rosso.json, the Rosso theme: one big rev counter in the middle of the
 * 1920x720 panel between two graphite wings, the Waze map in the left wing (so BMW's speed-limit sign shows through the
 * window), the info panel in the right one: a fixed column (coolant, gearbox oil, boost, fuel with the range) and the
 * outer part a page picked by the "rPage" setting (torque and power, tyres, media, consumption).
 * Geometry from the bench prototype (Dec 2026). Edit this file, not the JSON:
 *
 *   node tools/gen_rosso.js
 */
const fs = require('fs');
const path = require('path');

const APP = path.join(__dirname, '..', 'apps', 'cluster_themes', 'hud');
const font = (name) => JSON.parse(fs.readFileSync(path.join(APP, 'fonts', name + '.json'), 'utf8'));
const FONTS = {};
const F = (name) => FONTS[name] || (FONTS[name] = font(name));

// the dial and the wings
const DIAL = [960, 282, 270];
// the left wing's outline: a closed uniform cubic B-spline through these points (only curves; four points in a row
// make its flat bottom), sampled 39 times; the right wing is its mirror about the dial's centre
function bspline(P, N) {
    const out = [], n = P.length;
    for (let k = 0; k < N; k++) {
        const u = k / N * n, i = Math.floor(u), t = u - i;
        const p0 = P[(i - 1 + n) % n], p1 = P[i % n], p2 = P[(i + 1) % n], p3 = P[(i + 2) % n];
        const b0 = (1 - t) ** 3 / 6, b1 = (3 * t ** 3 - 6 * t * t + 4) / 6, b2 = (-3 * t ** 3 + 3 * t * t + 3 * t + 1) / 6, b3 = t ** 3 / 6;
        out.push([+(b0 * p0[0] + b1 * p1[0] + b2 * p2[0] + b3 * p3[0]).toFixed(1), +(b0 * p0[1] + b1 * p1[1] + b2 * p2[1] + b3 * p3[1]).toFixed(1)]);
    }
    return out;
}
// the outline the corners were fitted to (within 5 px where it shows); the shader gets the corners, not the points
const WING_OUTLINE = bspline([[1000, 40], [760, 46], [440, 62], [110, 214], [78, 380], [150, 544], [330, 548], [620, 548], [1000, 548]], 39);

// the left wing for the shader: super-ellipse corners fitted to WING_OUTLINE (a loop over its points rebooted the KOMBI)
// [top cx, cy, rx, ry, bottom cx, rx, ry, n, top n]; the bottom rx is derived so both corners reach the same leftmost x
// (where they meet at cy the edge must not step)
const WING_T = [760.41, 362.55, 664.1, 316.6], WING_B = [388.13, 181.6, 3.02], WING_NT = 2.07;
const WING = [...WING_T, WING_B[0], +(WING_B[0] - (WING_T[0] - WING_T[2])).toFixed(3), WING_B[1], WING_B[2], WING_NT];
void WING_OUTLINE;

const W = [];
let n = 0;
// a text widget whose baseline sits at y (the font's cell top is y - baseline); w from the widest text it will show
function text(t, x, y, f, color, align, sample, extra) {
    const ft = F(f), adv = (s) => [...s].reduce((a, c) => a + ((ft.glyphs[c] || ft.glyphs['0'] || { advance: ft.size * 0.6 }).advance), 0);
    const w = Math.ceil(adv(sample || t) + 6);
    const x0 = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x;
    W.push(Object.assign({ id: 't' + (n++), type: 'text', z: 5, x: Math.round(x0), y: Math.round(y - ft.baseline), w, h: ft.cellHeight, text: t, font: f, color, align: align || 'left' }, extra || {}));
}
const page = (p) => ({ toggle: 'rPage=' + p });

W.push({
    id: 'wings', type: 'rwing', class: 'content', z: 0, x: 0, y: 0, w: 1920, h: 625, dial: DIAL, wing: WING,
    hole: [0, 36, 848, 530], holeWhen: 'mapUp', holeInset: 0, holeR: 10,
    keep: [[700, 565, 550, 60]], keepC: [550, 602, 50], dark: [[0, 184, 88, 257], [1759, 132, 126, 54], [1825, 176, 95, 114]],
});
const sq = { x: DIAL[0] - DIAL[2], y: DIAL[1] - DIAL[2], w: 2 * DIAL[2], h: 2 * DIAL[2], r: DIAL[2] };
W.push(Object.assign({ id: 'dial', type: 'rdial', class: 'content', z: 1, box0: [42.3, 44.8, 128.2, 220.3] }, sq));
W.push(Object.assign({ id: 'needle', type: 'rneedle', class: 'content', z: 2 }, sq));

// the info panel (right wing): the fixed column next to the dial, the BC page outside it (shifted DX from the
// prototype's left-wing drawing)
const CX = 1252, CW = 186, DX = 1310, rowY = (i) => 124 + i * 104;
const bars = [
    { x: CX, y: rowY(0) + 44, w: CW, kind: 'coolant' }, { x: CX, y: rowY(1) + 44, w: CW, kind: 'gbx' },
    { x: CX, y: rowY(2) + 44, w: CW, kind: 'boost' }, { x: CX, y: rowY(3) + 44, w: CW, kind: 'fuel' },
    { x: 208 + DX, y: 312, w: 232, kind: 'torque', page: 'power' }, { x: 168 + DX, y: 424, w: 232, kind: 'power', page: 'power' },
    { x: 208 + DX, y: 308, w: 232, kind: 'cons', page: 'cons' },
];
W.push({ id: 'bars', type: 'rbars', class: 'content', z: 1, x: 1230, y: 80, w: 600, h: 470, bars, div: [1458, 96, 530], line: [1478, 214, 174], car: [318 + DX, 370] });

// the fixed column: icon, label, value with its unit, the bar's ends
const rows = [
    ['therm', 'ACQUA', '{{coolant}}', '{{u:temp}}', '50', '130'],
    ['cog', 'OLIO CAMBIO', '{{gbx}}', '{{u:temp}}', '20', '120'],
    ['gauge', 'TURBO', '{{boost}}', '{{u:boostLc}}', '0', '{{boostMax}}'],
    ['fuel', 'CARBURANTE', '{{range}}', '{{u:distLc}}', '0', '1'],
];
rows.forEach(([ic, lab, val, unit, lo, hi], i) => {
    const y = rowY(i);
    W.push({ id: 'i' + i, type: 'icon', z: 5, x: CX, y: y - 24, w: 22, h: 22, icon: ic, color: 'dim' });
    text(lab, CX + 30, y - 6, 'v_label', 'dim');
    text(val, CX + CW - 34, y + 30, 'm_mid', 'fg', 'right', '-0.00');
    text(unit, CX + CW - 30, y + 30, 'v_label', 'dim', 'left', 'bar');
    text(lo, CX, y + 72, 'v_time', 'faint');
    text(hi, CX + CW - 4, y + 72, 'v_time', 'faint', 'right', '130');
});

// the BC page's title (one per page)
[['power', 'POTENZA'], ['tyres', 'PNEUMATICI'], ['media', 'MEDIA'], ['cons', 'CONSUMI']].forEach(([p, t]) => text(t, 1490, 206, 'head', 'dim', 'left', null, page(p)));
// torque and power
text('COPPIA', 1518, 252, 'v_label', 'dim', 'left', null, page('power'));
text('{{torque}}', 1518, 300, 'c_val', 'fg', 'left', '0000', page('power'));
text('{{u:torque}}', 1650, 300, 'v_label', 'dim', 'left', 'lb-ft', page('power'));
text('POTENZA', 1478, 364, 'v_label', 'dim', 'left', null, page('power'));
text('{{power}}', 1478, 412, 'c_val', 'fg', 'left', '0000', page('power'));
text('kW', 1610, 412, 'v_label', 'dim', 'left', null, page('power'));
// tyres: pressure over temperature beside each wheel
[['FL', -1, -1], ['FR', 1, -1], ['RL', -1, 1], ['RR', 1, 1]].forEach(([k, sx, sy]) => {
    const x = 318 + DX + sx * 64, y = 370 + sy * 58, a = sx < 0 ? 'right' : 'left', ux = sx < 0 ? x - 60 : x + 62;
    text('{{tyreP:' + k + '}}', sx < 0 ? x - 34 : x, y - 6, 'm_mid', 'fg', a, '0.0', page('tyres'));
    text('{{u:pressure}}', sx < 0 ? x - 30 : x + 58, y - 6, 'v_label', 'dim', 'left', 'psi', page('tyres'));
    text('{{tyreT:' + k + '}}', sx < 0 ? x - 34 : x, y + 24, 'm_tyre', 'fg', a, '000', page('tyres'));
    text('{{u:temp}}', sx < 0 ? x - 30 : x + 46, y + 24, 'v_label', 'dim', 'left', '°F', page('tyres'));
    void ux;
});
// media and phone
text('{{mediaTitle}}', 1500, 280, 'v_title', 'fg', 'left', 'MMMMMMMMMMM', page('media'));
text('{{mediaArtist}}', 1500, 318, 'v_artist', 'dim', 'left', 'MMMMMMMMMMMM', page('media'));
text('{{mediaElapsed}}', 1500, 372, 'v_time', 'dim', 'left', '00:00', page('media'));
text('{{mediaLeft}}', 1750, 372, 'v_time', 'dim', 'right', '-00:00', page('media'));
// consumption: instantaneous with its bar, the average, the range
text('ISTANTANEO', 1518, 238, 'v_label', 'dim', 'left', null, page('cons'));
text('{{consInst}}', 1518, 292, 'c_val', 'fg', 'left', '00.0', page('cons'));
text('{{u:cons}}', 1640, 292, 'v_label', 'dim', 'left', 'l/100 km', page('cons'));
text('0', 1518, 340, 'v_time', 'faint', 'left', null, page('cons'));
text('{{u:consMax}}', 1750, 340, 'v_time', 'faint', 'right', '30', page('cons'));
text('MEDIO', 1490, 386, 'v_label', 'dim', 'left', null, page('cons'));
text('{{consAvg}}', 1490, 426, 'm_mid', 'fg', 'left', '00.0', page('cons'));
text('{{u:cons}}', 1490, 452, 'v_label', 'dim', 'left', 'l/100 km', page('cons'));
text('AUTONOMIA', 1640, 386, 'v_label', 'dim', 'left', null, page('cons'));
text('{{range}}', 1640, 426, 'm_mid', 'fg', 'left', '0000', page('cons'));
text('{{u:distLc}}', 1640, 452, 'v_label', 'dim', 'left', 'mi', page('cons'));

// on the dial: the print, the gear (letter and number) and the speed in the readout box
text('RPM x 1000', 960, 358, 'v_label', 'rInk', 'center');
text('{{stage}}', 1102, 399, 'unit', 'fg', 'right', 'M');
text('{{gearInD}}', 1104, 399, 'c_val', 'fg', 'left', '8');
text('{{speed}}', 1015, 456, 'small', 'fg', 'left', '000');
text('{{u:speedLc}}', 1019, 476, 'v_label', 'dim', 'left', 'km/h');

const layout = {
    schemaVersion: 2, name: 'Rosso', theme: 'rosso',
    _about: 'Rosso: one big rev counter (face colour rFace, scale rEngine: diesel 0-6 / petrol 0-8, the red zone always lit, the band before it amber / red by the oil temperature, 10 shift lights in the bezel) between two graphite wings with a brushed metal rim; the Waze map in the left wing while it shows (mapUp), the info panel in the right one (coolant, gearbox oil, boost, fuel and range; the page of rPage). Effects first (rwing, rdial, rneedle, rbars), text after. Generated by tools/gen_rosso.js: edit that, not this file.',
    widgets: W,
};
fs.writeFileSync(path.join(APP, 'layouts', 'rosso.json'), JSON.stringify(layout, null, 2) + '\n');
console.log('rosso.json: ' + W.length + ' widgets');
