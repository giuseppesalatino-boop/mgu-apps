'use strict';
/**
 * demo.js - a made-up drive for the xDrive screen (no car, the emulator, or Settings > Demo).
 *
 * A 40 s loop of what an xDrive G31 does: cruising (all to the rear), easy acceleration (a little
 * to the front), a launch from standstill (front-heavy), coasting (no torque), a corner exit, a
 * slippery stretch where the front takes up to half. The numbers are plausible, not measured.
 *
 *   demoAt(ms) -> { engineNm, gear, speed, front (0..1 of the gearbox output to the front axle) }
 */
const RATIOS = [5.0, 3.2, 2.143, 1.72, 1.313, 1.0, 0.823, 0.64];   // ZF 8HP, 1st..8th

const SCENES = [
    // seconds, what, engine Nm, front share, speed km/h (start -> end), gear
    { s: 5, name: 'Cruising', nm: [90, 110], front: [0, 0], v: [90, 92], gear: 8 },
    { s: 5, name: 'Easy acceleration', nm: [220, 280], front: [0.08, 0.15], v: [92, 110], gear: 6 },
    { s: 4, name: 'Coasting', nm: [0, 0], front: [0, 0], v: [110, 70], gear: 7 },
    { s: 3, name: 'Stopping', nm: [0, 0], front: [0, 0], v: [70, 0], gear: 2 },
    { s: 6, name: 'Launch', nm: [600, 560], front: [0.45, 0.30], v: [0, 95], gear: 1 },
    { s: 5, name: 'Corner exit', nm: [320, 420], front: [0.18, 0.28], v: [60, 85], gear: 3 },
    { s: 6, name: 'Slippery road', nm: [250, 300], front: [0.38, 0.50], v: [40, 55], gear: 2 },
    { s: 6, name: 'Motorway', nm: [150, 160], front: [0.02, 0], v: [120, 130], gear: 8 },
];
const LOOP = SCENES.reduce((a, b) => a + b.s, 0);
const lerp = (a, b, t) => a + (b - a) * t;

function demoAt(ms) {
    let t = (ms / 1000) % LOOP;
    let i = 0;
    while (t >= SCENES[i].s) { t -= SCENES[i].s; i++; }
    const sc = SCENES[i], f = t / sc.s;
    const wob = Math.sin(ms / 370) * 0.5 + Math.sin(ms / 910) * 0.5;      // a little life
    const nm = Math.max(0, lerp(sc.nm[0], sc.nm[1], f) + (sc.nm[1] > 0 ? wob * 12 : 0));
    const front = Math.max(0, Math.min(0.5, lerp(sc.front[0], sc.front[1], f) + (sc.front[1] > 0.05 ? wob * 0.02 : 0)));
    let gear = sc.gear;
    if (sc.name === 'Launch') gear = Math.min(4, 1 + Math.floor(f * 4));
    // DSC mode: off for the launch, traction mode out of the corner, on otherwise
    const dsc = sc.name === 'Launch' ? 'OFF' : sc.name === 'Corner exit' ? 'TRACTION' : 'ON';
    return { scene: sc.name, engineNm: nm, gear, speed: lerp(sc.v[0], sc.v[1], f), front, dsc };
}

module.exports = { demoAt, RATIOS, LOOP };
