'use strict';
/**
 * Driving Assistant's tests: geometry, the position read from the head unit, maxspeed parsing and the
 * two map questions (road under the car, sign ahead) on a small made-up map.
 *
 *   node test/run.js
 */
const assert = require('assert');
const path = require('path');
const G = require(path.join(__dirname, '..', 'app', 'da_geo'));
const { Db } = require(path.join(__dirname, '..', 'app', 'da_db'));
const X = require(path.join(__dirname, '..', 'tools', 'extract-osm'));

let failed = 0, passed = 0;
function test(name, fn) {
    try { fn(); passed++; console.log('  ok  ' + name); } catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + (e.stack || e).toString().split('\n').slice(0, 3).join('\n       ')); }
}
const near = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, a + ' not within ' + tol + ' of ' + b);

test('distance and bearing', () => {
    near(G.dist(45, 7.6, 45.001, 7.6), 111.2, 0.5);
    near(G.bearing(45, 7.6, 45.001, 7.6), 0, 0.01);
    near(G.bearing(45, 7.6, 45, 7.601), 90, 0.01);
    near(G.angleDiff(350, 10), 20, 1e-9);
    const m = G.move(45, 7.6, 90, 100);
    near(G.dist(45, 7.6, m[0], m[1]), 100, 0.2);
});

test('position: degrees, 1e-6, 1e-7, 2^32 and wrapped values', () => {
    const c = [45.07, 7.68];
    near(G.findFix({ position: { latitude: 45.0712, longitude: 7.6861 } }, c).lat, 45.0712, 1e-9);
    near(G.findFix({ wgs84: { lat: 45071200, lon: 7686100 } }, c).lon, 7.6861, 1e-9);
    near(G.findFix({ a: { b: { latitude: 450712000, longitude: 76861000 } } }, c).lat, 45.0712, 1e-9);
    const t = 4294967296 / 360;
    near(G.findFix({ latitude: Math.round(45.0712 * t), longitude: Math.round(7.6861 * t) }, c).lon, 7.6861, 1e-6);
    near(G.findFix({ coord: { latitude: { valid: true, value: 45.1 }, longitude: { value: 7.7 } }, heading: 3 }, c).lat, 45.1, 1e-9);
    assert.strictEqual(G.findFix({ address: { street: { text: 'Via Roma' } } }, c), null);
    assert.strictEqual(G.findFix({ latitude: 0, longitude: 0 }, c), null);
    assert.strictEqual(G.findFix({ p: { latitude: 45.2, longitude: 7.7, heading: 181 } }, c).heading, 181);
});

test('GPSData CAN coordinates', () => {
    const raw = (deg) => Math.round((deg * 3600 + 2147483.648) * 1000);
    near(G.canDeg(raw(45.0712)), 45.0712, 1e-6);
    near(G.canDeg(raw(7.6431)), 7.6431, 1e-6);
    assert.strictEqual(G.canDeg(4294967295), null);
    assert.strictEqual(G.canDeg(undefined), null);
});

test('maxspeed and oneway parsing', () => {
    assert.strictEqual(X.speed('50', 'primary'), 50);
    assert.strictEqual(X.speed('IT:urban', 'residential'), 50);
    assert.strictEqual(X.speed('IT:rural', 'secondary'), 90);
    assert.strictEqual(X.speed(undefined, 'motorway'), 130);
    assert.strictEqual(X.speed('30 mph', 'primary'), 48);
    assert.strictEqual(X.speed('none', 'primary'), null);
    assert.strictEqual(X.onewayOf({ highway: 'motorway' }), 1);
    assert.strictEqual(X.onewayOf({ highway: 'primary', oneway: '-1' }), -1);
    assert.strictEqual(X.onewayOf({ highway: 'primary', junction: 'roundabout' }), 1);
    assert.strictEqual(X.signType({ highway: 'stop' }), 1);
    assert.strictEqual(X.signType({ railway: 'level_crossing' }), 4);
    assert.strictEqual(X.signType({ railway: 'level_crossing', 'crossing:barrier': 'no' }), 5);
    assert.strictEqual(X.signType({ railway: 'crossing' }), 0);
    assert.strictEqual(X.signType({ highway: 'mini_roundabout' }), 6);
});

/* a made-up map around (45.05, 7.65): a north-south road (70 forward / 50 backward, no overtaking going north),
   a stop 150 m north for northbound cars, a give way 100 m north for southbound cars, lights 80 m east,
   a level crossing 120 m west for westbound cars, a roundabout 30 m past the give way; 200 m east a motorway: northbound carriageway, southbound 15 m east of it */
const LAT = 45.05, LON = 7.65, E5 = (x) => Math.round(x * 1e5);
const north = (m) => LAT + m / 111195, east = (m) => LON + m / (111195 * Math.cos(LAT * G.RAD));
const tileData = {
    n: [
        [E5(north(150)), E5(LON), 1, [0]],
        [E5(north(100)), E5(LON), 2, [180]],
        [E5(LAT), E5(east(80)), 3, []],
        [E5(LAT), E5(east(-120)), 4, [270]],
        [E5(north(70)), E5(LON), 6, [180]],
    ],
    w: [[70, 50, 1, 0, 0, E5(north(-500)), E5(LON), E5(north(500)), E5(LON)],
        [130, 0, 0, 0, 2, E5(north(-500)), E5(east(200)), E5(north(500)), E5(east(200))],
        [130, 0, 0, 0, 2, E5(north(500)), E5(east(215)), E5(north(-500)), E5(east(215))]],
};
const key = X.tileKey(LAT, LON);
const files = { 'index.json': { region: 'TEST', tiles: [key], bbox: [45, 7.6, 45.1, 7.7] } };
files['t/' + key + '.json'] = tileData;
const db = new Db(null, { json: (n) => files[n] || null });

test('road: limit and no overtaking by direction', () => {
    const n = db.road(LAT, east(5), 2);
    assert.strictEqual(n.limit, 70); assert.strictEqual(n.noPass, true); near(n.dist, 5, 0.5);
    const s = db.road(LAT, east(-4), 178);
    assert.strictEqual(s.limit, 50); assert.strictEqual(s.noPass, false);
    assert.strictEqual(db.road(LAT, LON, 90), null);                 // across the road
    assert.strictEqual(db.road(LAT, east(40), 0), null);             // too far from it
});

test('ahead: only signs for the way the car goes', () => {
    const a = db.ahead(LAT, LON, 0, 250);
    assert.strictEqual(a.type, 'stop'); near(a.dist, 150, 1);
    const b = db.ahead(north(200), LON, 180, 250);
    assert.strictEqual(b.type, 'roundabout'); near(b.dist, 130, 1);  // its entry's give way: the roundabout
    const g = db.ahead(north(200), LON, 180, 250, { give_way: true });
    assert.strictEqual(g.type, 'give_way'); near(g.dist, 100, 1);
    assert.strictEqual(db.ahead(LAT, LON, 0, 100), null);            // the stop is farther than the range
    const c = db.ahead(LAT, LON, 90, 250);
    assert.strictEqual(c.type, 'signals'); near(c.dist, 80, 1);       // lights with no known approach: any direction
    assert.strictEqual(db.ahead(north(160), LON, 0, 250), null);     // passed
    assert.strictEqual(db.ahead(LAT, LON, 0, 250, { give_way: true }), null);
    const lc = db.ahead(LAT, LON, 270, 250);
    assert.strictEqual(lc.type, 'crossing_gates'); near(lc.dist, 120, 1);
});

test('compact tiles: signs and roads come back, straight roads keep their ends', () => {
    const T = require('../app/da_tile');
    const plain = { n: [[4500100, 765000, 2, [180]], [4500000, 765010, 1, []]], w: [[50, 50, 0, 0, 0, 4500000, 765000, 4500050, 765000, 4500100, 765000, 4500100, 765100, 4500000, 765000]] };
    const back = T.decode(T.encode(plain));
    assert.deepStrictEqual(back.n, plain.n.slice().sort((a, b) => a[0] - b[0]));
    assert.deepStrictEqual(back.w[0], [50, 50, 0, 0, 0, 4500000, 765000, 4500100, 765000, 4500100, 765100, 4500000, 765000]);  // the closed loop keeps its corners
});

test('wrong way: only against a motorway carriageway', () => {
    assert.strictEqual(db.wrongWay(LAT, east(200), 0), false);       // northbound on the northbound carriageway
    assert.strictEqual(db.wrongWay(LAT, east(201), 180), true);      // southbound on it
    assert.strictEqual(db.wrongWay(LAT, east(215), 180), false);     // southbound on the southbound one
    assert.strictEqual(db.wrongWay(LAT, east(214), 0), true);        // northbound on it
    assert.strictEqual(db.wrongWay(LAT, east(207), 180), false);     // between the two: GPS error, no warning
    assert.strictEqual(db.wrongWay(LAT, LON, 180), false);           // a two-way road
    assert.strictEqual(db.road(LAT, east(200), 0).limit, 130);
});

/* ---------- car signals probe (da_car.js) ---------- */
const C = require(path.join(__dirname, '..', 'app', 'da_car'));
const os = require('os');
const fs = require('fs');

test('car signals: app.json lists every probed service as optional, with the catalog flags', () => {
    const spec = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'app', 'app.json'), 'utf8'));
    const want = C.appSignals();
    Object.keys(want).forEach((i) => {
        assert.deepStrictEqual(spec.signals[i], want[i], i);
        assert.ok(spec.signals[i]._optional, i + ' not optional');
    });
    // fields with no real getter on the MGU (notify only) must not ask for reading
    assert.strictEqual(spec.signals['de.bmw.dass.driverassistanceapplications.TrafficSignDisplayControl'].displaySpeedLimitAndNoPassingRestriction, 's');
    assert.strictEqual(spec.signals['de.bmw.infotainment.fasus.FASuS'].statusIDriveFAS, 'rs');
    assert.deepStrictEqual(spec.signals['de.bmw.dass.TrafficSignRecognition']._broadcasts, ['TrafficSignRecognition']);
    assert.ok(spec.settings.some((s) => s.key === 'carsig' && s.default === false));
});

test('car signals: values kept, logged first and on change only, summary picks the members', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'da-car-'));
    let t = 1000;
    const car = new C.CarSignals({ signals: null, log: null, dataDir: dir, now: () => t });
    const sl = { displaySpeedLimit: 50, displaySpeedLimitUnit: 0, displaySpeedLimitWarning: 0, displayNoPassingRestriction: 1 };
    car.take('TSDC.displaySpeedLimitAndNoPassingRestriction', sl);
    t += 1000; car.take('TSDC.displaySpeedLimitAndNoPassingRestriction', sl);
    t += 1000; car.take('TSDC.displaySpeedLimitAndNoPassingRestriction', Object.assign({}, sl, { displaySpeedLimit: 70 }));
    car.take('FASuS.statusIDriveFAS', { statusLaneDepartureWarning: 1, statusMomentOfWarningLaneDepartureWarning: 2 });
    car.take('LCA.lateralCollisionAvoidanceQualifiers', { qualifierLaneDepartureWarning: 0, extendedQualifierLaneDepartureWarning: { value: 2 } });
    car.take('DDS2.functionalLibraryData', { xSpeedLimitAssist: { sliValue: 70, sliUnit: 0, sliState: 1 } });
    const lines = fs.readFileSync(path.join(dir, 'car-signals.log'), 'utf8').trim().split('\n');
    assert.strictEqual(lines.filter((l) => /TSDC\./.test(l)).length, 2);       // first + one change, not the repeat
    assert.ok(/TSDC\.displaySpeedLimitAndNoPassingRestriction FIRST/.test(lines[0]));
    const s = car.summary();
    assert.strictEqual(s.limit, 70); assert.strictEqual(s.noPass, 1); assert.strictEqual(s.ldw, 1);
    assert.strictEqual(s.ldwWarn, 2); assert.strictEqual(s.sla.value, 70); assert.strictEqual(s.nextLimit, null);
    assert.ok(car.rows().some((r) => /displaySpeedLimitAndNoPassingRestriction x3 0s/.test(r)));
});

test('car signals: the signs the values make (SLA code x 5, no overtaking and its end, LDW states)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'da-car-'));
    const car = new C.CarSignals({ signals: null, log: null, dataDir: dir });
    let s = car.signs();
    assert.deepStrictEqual(s.map((g) => g.note), ['no data', 'no data', 'no data', 'no data']);
    car.take('DDS2.functionalLibraryData', { xSpeedLimitAssist: { sliValue: 10, sliUnit: 1, sliState: 1 } });
    car.take('TSDC.displaySpeedLimitAndNoPassingRestriction', { displaySpeedLimit: 50, displayNoPassingRestriction: 2 });
    car.take('LCA.lateralCollisionAvoidanceQualifiers', { extendedQualifierLaneDepartureWarning: 3 });
    s = car.signs();
    assert.deepStrictEqual(s[0].what, { kind: 'limit', kmh: 50 });
    assert.deepStrictEqual(s[1].what, { kind: 'limit', kmh: 50 });
    assert.deepStrictEqual(s[2].what, { kind: 'nopass' }); assert.strictEqual(s[2].note, 'end');
    assert.strictEqual(s[3].ldw, 'warning');
    car.take('DDS2.functionalLibraryData', { xSpeedLimitAssist: { sliValue: 255, sliUnit: 1, sliState: 5 } });
    car.take('TSDC.displaySpeedLimitAndNoPassingRestriction', { displaySpeedLimit: 255, displayNoPassingRestriction: 0 });
    car.take('FASuS.statusOvertakeRecognition', { recognitionNoPassing: 1 });          // the camera's, when 13301 says none
    s = car.signs();
    assert.strictEqual(s[0].what, null); assert.strictEqual(s[1].what, null);
    assert.deepStrictEqual(s[2].what, { kind: 'nopass' });
    // the demo's values are not logged
    const before = fs.readFileSync(path.join(dir, 'car-signals.log'), 'utf8');
    car.demo(1);
    assert.strictEqual(fs.readFileSync(path.join(dir, 'car-signals.log'), 'utf8'), before);
    assert.strictEqual(car.signs()[0].what.kmh, 70);
});

test('car signals: the values read on the car (2026-12-09, cluster showing 30): TSR class x 5, FASuS enum names', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'da-car-'));
    const car = new C.CarSignals({ signals: null, log: null, dataDir: dir });
    car.take('TSR!TrafficSignRecognition', { presentWithdrawalLimitSpeed: 1, recognitionNoPassing: 0, nextWithdrawalLimitSpeed: 0,
        presentClassLimitSpeed: 6, nextClassLimitSpeed: 254, countryCodingTrafficSign: 0, unitOfMeasurementSpeedLimit: 0,
        statusDataMatchingCameraADAS: 2, controlSLIWarning: 0 });
    car.take('FASuS.statusIDriveFAS', { statusLaneDepartureWarning: 'NICHT_AKTIVIERBAR', statusForwardCollisionWarning: 'EIN' });
    let s = car.signs();
    assert.strictEqual(s[1].label, 'Camera (TSR)');
    assert.deepStrictEqual(s[1].what, { kind: 'limit', kmh: 30 });
    assert.strictEqual(s[2].what, null); assert.strictEqual(s[2].note, 'none');
    assert.strictEqual(s[3].ldw, 'not activatable');
    car.take('FASuS.statusIDriveFAS', { statusLaneDepartureWarning: 'EIN' });
    assert.strictEqual(car.signs()[3].ldw, 'on');
    // FASuS's no-passing by name, when the camera event has none
    const car2 = new C.CarSignals({ signals: null, log: null, dataDir: dir });
    car2.take('FASuS.statusOvertakeRecognition', { recognitionNoPassing: 'AUFHEBUNG_UEBERHOLVERBOT_PKW_ERKANNT' });
    assert.strictEqual(car2.signs()[2].note, 'end');
});

test('cluster: Iterio\'s Clusters recognised from cluster-render\'s status, Waze on Cluster not', () => {
    const K = require(path.join(__dirname, '..', 'app', 'da_iterio'));
    const head = 'upload: cap 4000 KB/s (ceiling 8000, floor 500): ok\ntarget panel: slot 0x203 scene 0x1 1920x720: shown\n'
        + 'slot 0x203 status 2: 0x1000400 class 0 map 1\n';
    const waze = 'layer 4 video of robertn_waze_cluster on map, map z 0: shown\n';
    const iterio = 'scene 7 of iteriodev-clusterdesign 3 layers: shown\nlayer 9 image of iteriodev-clusterdesign on panel, top z 10: shown\n';
    assert.strictEqual(K.iterioIn(head + waze), false);
    assert.strictEqual(K.iterioIn(head + waze + iterio), true);
    assert.strictEqual(K.iterioIn(head + iterio.replace(/: shown/g, ': hidden - scene')), false);   // stock picked: hidden
    assert.deepStrictEqual(K.statusApps(head + waze + iterio), { robertn_waze_cluster: true, 'iteriodev-clusterdesign': true });
    assert.strictEqual(K.iterioFresh(undefined, undefined, 1000), null);              // no answer yet: unknown (signs off)
    assert.strictEqual(K.iterioFresh(head + iterio, 50000, 55000, 10000), true);
    assert.strictEqual(K.iterioFresh(head + iterio, 50000, 70000, 10000), null);      // stale: unknown
});

async function asyncTests() {
    // start(): fields through watch(), events through on(), a service the car lacks only marked, nothing thrown
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'da-car-'));
    const fake = { cbs: {}, watched: [], evts: [],
        watch(iface, inst, h) {
            this.watched.push(iface);
            if (/SettingsDriver/.test(iface)) return Promise.resolve({ error: 'no SOME/IP config for ' + iface });
            Object.keys(h).forEach((f) => { this.cbs[iface + '.' + f] = h[f]; });
            return Promise.resolve({ available: true, proxy: { iface: iface } });
        },
        proxy(iface) { return /Legacy/.test(iface) ? Promise.reject(new Error('not offered')) : Promise.resolve({ iface: iface }); },
        on(p, ev, fn) { this.evts.push(p.iface + '!' + ev); this.cbs[p.iface + '!' + ev] = fn; return Promise.resolve(); },
        onAvailable(p, fn) { fn(true); return Promise.resolve(); } };
    const car = new C.CarSignals({ signals: fake, log: null, dataDir: dir }).start();
    await new Promise((r) => setTimeout(r, 20));
    test('car signals: start subscribes fields and events, missing services only marked', () => {
        assert.strictEqual(car.subs.TSDC, 'available');
        assert.ok(/^no: no SOME\/IP config/.test(car.subs.SDAF), car.subs.SDAF);
        assert.ok(/^no: not offered/.test(car.subs.SRFCL), car.subs.SRFCL);
        assert.ok(fake.evts.indexOf('de.bmw.dass.TrafficSignRecognition!TrafficSignRecognition') >= 0);
        assert.ok(fake.evts.indexOf('de.bmw.dass.driverassistanceapplications.LateralCollisionAvoidance!requestWarningSteeringWheelExteriorMirror') >= 0);
        fake.cbs['de.bmw.dass.TrafficSignRecognition!TrafficSignRecognition']({ sign: 274 });
        fake.cbs['de.bmw.infotainment.fasus.FASuS.statusOvertakeRecognition']({ recognitionNoPassing: 1 });
        assert.deepStrictEqual(car.get('TSR!TrafficSignRecognition'), { sign: 274 });
        assert.strictEqual(car.summary().noPassCam, 1);
    });
}

asyncTests().catch((e) => { failed++; console.log('  FAIL async: ' + (e.stack || e)); }).then(() => {
    console.log('\n' + passed + ' passed, ' + failed + ' failed');
    process.exit(failed ? 1 : 0);
});
