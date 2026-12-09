'use strict';
/**
 * Driving Assistant - road signs on the instrument cluster from OpenStreetMap (offline, osm/), for cars
 * whose cluster doesn't show them: stop, give way and traffic lights ahead with their distance, no
 * overtaking on the road you're on, and (optional, for cars without SLI) the speed limit.
 *
 * Runs in the background from the car's start (app.json "autostart"):
 *   position   NavigationStatus.currentLocation (BMW's navigation, map-matched; read every second),
 *              moved on between readings with the car's speed (Vehicle2.statusCarSpeed2) and heading
 *   heading    the fix's own when it has one, else from the last two fixes
 *   signs      da_db.js: the road under the car (limit, no overtaking) and the nearest sign ahead
 *   cluster    da_cluster.js, through the Store's Cluster renderer tool
 * The screen shows what the app sees (fix, road, sign ahead, data, cluster) and the signs as on the cluster.
 *
 * Read-only: it only reads values the car already provides and draws its own layers on the cluster.
 * Node 8: no ?., ??, object spread or optional catch binding.
 */
const fs = require('fs');
const path = require('path');
const mgu = require('./kit/mgu');
const G = require('./da_geo');
const { Db } = require('./da_db');
const { ClusterSigns, SLI } = require('./da_cluster');
const { CarSignals } = require('./da_car');
const S = require('./da_signs');
const K = require('./kit/gauges');

const W = 1600, H = 520;
const TICK_MS = 250;
const HOLD_MS = 3000;               // a sign ahead lost for this long (moving): gone
const HOLD_MIN_M = 15;              // ... lost closer than this: passed, not held
const SIGN_GONE_M = 5;
const FIX_STALE_MS = 6000;          // no position for this long: nothing on the cluster
const DR_MAX_MS = 3000;             // dead reckoning past the last fix at most this long
const HEADING_MIN_M = 6;            // a heading from two fixes needs this much movement
const ROAD_HOLD_MS = 4000;          // a road lost for a moment (junction, GPS jump) keeps its signs this long
const TEST_MS = 30000;
const DEF = { x: 600, y: 608, size: 0.78 };   // right of BMW's SLI circle (G-series cluster, 1920 x 720)
const NUDGE_PX = 1;                 // the move buttons: 1 px a tap, for fine work
const CATALOG = '/etc/oap/someip/someip-interfaces.json';     // every SOME/IP service of the car (README 4.2)

/**
 * The catalog's interfaces that may carry the car's position: those named like one, and those with a field named like
 * one. Text search (the catalog's layout is not known here): an interface's part runs to the next interface name.
 * Returns ['iface: field, field', ...].
 */
function findGpsSources() {
    const txt = fs.readFileSync(CATALOG, 'utf8');
    const ifaces = [], re = /"(de\.bmw\.[A-Za-z0-9_.]+)"/g;
    let m;
    while ((m = re.exec(txt))) ifaces.push([m.index, m[1]]);
    // members named like coordinates (not 'position': windows, seats and roofs have one); interfaces named like a GPS
    const KEY = /(latitude|longitude|wgs84|gnss|gps|coordinate)/i, NAME = /(gnss|gps|positioning|geoposition|location)/i, out = {};
    ifaces.forEach((f, i) => {
        const part = txt.slice(f[0], i + 1 < ifaces.length ? ifaces[i + 1][0] : txt.length);
        const fields = {}, fr = /"([A-Za-z][A-Za-z0-9_]{2,60})"/g;
        let k;
        while ((k = fr.exec(part))) if (KEY.test(k[1])) fields[k[1]] = 1;
        const named = NAME.test(f[1].split('.').slice(-2).join('.'));
        if (!named && !Object.keys(fields).length) return;
        const o = out[f[1]] || (out[f[1]] = {});
        Object.keys(fields).forEach((x) => { o[x] = 1; });
    });
    return Object.keys(out).sort().map((n) => n + ': ' + Object.keys(out[n]).join(', '));
}
const LABEL = { stop: 'Stop', give_way: 'Give way', signals: 'Traffic lights', crossing_gates: 'Level crossing', crossing_open: 'Level crossing, no barriers', roundabout: 'Roundabout' };
const WRONG_MS = 3000;              // wrong way on a motorway this long, above WRONG_KMH, before the warning (GPS jumps)
const WRONG_KMH = 20;

mgu.run({
    async background(ctx) {
        const { settings, log } = ctx;
        const mono = () => { const h = process.hrtime(); return h[0] * 1000 + h[1] / 1e6; };
        let db = null;
        try { db = new Db(path.join(__dirname, 'osm')); log.info('osm: ' + JSON.stringify(Object.assign({}, db.index, { tiles: (db.index.tiles || []).length }))); }
        catch (e) { log.warn('osm: ' + e.message); }
        const cluster = new ClusterSigns(log);
        process.on('exit', () => cluster.close());
        // the car's own speed limit, no overtaking and lane departure services (da_car.js): read and logged to
        // car-signals.log from the start, shown with Settings > Diagnostics > Car signals
        const car = new CarSignals({ signals: ctx.signals, log: log, dataDir: ctx.dataDir });
        try { car.start(); } catch (e) { log.warn('car signals: ' + (e.stack || e)); }
        let carDemo = 0;
        setInterval(() => { if (settings.get('demo') === 'on') car.demo(carDemo++); }, 3000);

        /* ---------- position, speed, heading ---------- */
        const st = { fix: null, fixAt: 0, heading: null, speed: null, raw: null, rawAt: 0, enc: null, fixes: 0,
            road: null, roadAt: 0, ahead: null, shown: [], testUntil: 0, sub: 'starting', moving: 'sign', gps: null };
        const PROBE = path.join(ctx.dataDir, 'position-probe.log');
        let probes = 0;
        const probe = (v) => {
            if (!settings.get('probe') && probes >= 3) return;          // the first three always, to see the structure
            probes++;
            try { fs.appendFileSync(PROBE, new Date().toISOString() + ' ' + JSON.stringify(v).slice(0, 2000) + '\n'); } catch (e) { /* full */ }
        };
        let lastFix = null;
        let demo = null;                // the demo drive (setting demo = on), else null
        const onFix = (lat, lon, heading) => {
            const now = mono();
            if (heading != null) st.heading = heading;
            else if (lastFix && G.dist(lastFix[0], lastFix[1], lat, lon) >= HEADING_MIN_M) st.heading = G.bearing(lastFix[0], lastFix[1], lat, lon);
            if (!lastFix || G.dist(lastFix[0], lastFix[1], lat, lon) >= HEADING_MIN_M || heading != null) lastFix = [lat, lon];
            st.fix = [lat, lon]; st.fixAt = now; st.fixes++;
        };
        // the position: the navigation's (GNSS with the car's dead reckoning, degrees), else the GPS receiver's on the
        // CAN (GPSData) while the navigation's is missing. Interfaces and conversion as found by
        // github.com/metil31/idrive7-speed-limit-romania (apps/speed_limit/position.js)
        let navAt = 0;
        const okDeg = (lat, lon) => lat !== null && lon !== null && !(lat === 0 && lon === 0) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
        ctx.signals.watch('de.bmw.infotainment.navigation.positioning.Positioning', 'Main_Instance', {
            currentLocation: (v) => {
                if (demo || !v) return;
                st.raw = v; st.rawAt = mono();
                probe(v);
                const lat = G.num(v.latitude), lon = G.num(v.longitude), h = G.num(v.heading);
                if (!v.coordinatesValid || !okDeg(lat, lon)) return;
                navAt = mono(); st.src = 'navigation';
                onFix(lat, lon, h !== null && h >= 0 && h <= 360 ? h : null);
            },
        }, log, { pollMs: 1000 }).then((s) => { st.navSub = s; log.info('position (navigation): ' + (s.available ? 'available' : s.error || 'not available yet')); },
            (e) => { st.sub = 'failed: ' + e.message; log.warn('position: ' + e.message); });
        ctx.signals.watch('de.bmw.infotainment.GPSData', '1', {
            GPSPositionCAN: (v) => {
                if (demo || !v || mono() - navAt < FIX_STALE_MS) return;
                if (!st.raw) { st.raw = v; probe(v); }
                const lat = G.canDeg(v.statusGPSLatitudeCAN), lon = G.canDeg(v.statusGPSLongitudeCAN);
                if (!okDeg(lat, lon)) return;
                st.src = 'GPS';
                onFix(lat, lon, null);
            },
        }, log, { pollMs: 1000 }).then((s) => { st.gpsSub = s; log.info('position (GPS): ' + (s.available ? 'available' : s.error || 'not available yet')); },
            (e) => log.warn('GPS: ' + e.message));
        ctx.signals.watch('de.bmw.infotainment.vehicle.Vehicle2', '1', {
            statusCarSpeed2: (v) => {
                if (demo) return;
                const k = v && v.speedVehicleCentreOfGravity;
                if (typeof k === 'number' && k !== 65535) st.speed = k * 0.015625;
            },
        }, log, { pollMs: 1000 }).catch((e) => log.warn('speed: ' + e.message));

        /* ---------- demo: a drive along a road of the data ---------- */
        const startDemo = () => {
            if (!db || !db.ready) return null;
            const c = db.centre(), t = db.around(c[0], c[1]).concat(db.index.tiles.slice(0, 40).map((k) => db.tile(k)));
            let best = null;
            t.forEach((tl) => { if (tl) tl.w.forEach((w) => { if (w[0] && (!best || w.length > best.length)) best = w; }); });
            if (!best) return null;
            const pts = [];
            for (let i = 5; i + 1 < best.length; i += 2) pts.push([best[i] / 1e5, best[i + 1] / 1e5]);
            log.info('demo: driving ' + pts.length + ' points at 50 km/h');
            return { pts: pts, i: 0, u: 0, dir: 1 };
        };
        const demoStep = (dt) => {
            const d = demo, kmh = 50;
            let left = kmh / 3.6 * dt;
            while (left > 0) {
                const a = d.pts[d.i], b = d.pts[d.i + d.dir];
                if (!b) { d.dir = -d.dir; continue; }
                const seg = G.dist(a[0], a[1], b[0], b[1]), rest = seg * (1 - d.u);
                if (left < rest) { d.u += left / (seg || 1); left = 0; }
                else { left -= rest; d.i += d.dir; d.u = 0; }
            }
            const a = d.pts[d.i], b = d.pts[d.i + d.dir] || a;
            st.speed = kmh;
            onFix(a[0] + (b[0] - a[0]) * d.u, a[1] + (b[1] - a[1]) * d.u, G.bearing(a[0], a[1], b[0], b[1]));
        };

        /* ---------- every tick: where the car is, what's ahead, what the cluster shows ---------- */
        const place = () => {
            cluster.setPlace({ x: Number(settings.get('posX')) || DEF.x, y: Number(settings.get('posY')) || DEF.y, scale: Number(settings.get('size')) || DEF.size });
            cluster.setSli({ x: Number(settings.get('sliX')) || SLI.x, y: Number(settings.get('sliY')) || SLI.y, scale: Number(settings.get('sliSize')) || SLI.scale });
        };
        // once (0.3.2): the warning sign as big as the speed limit and on its line (photo of the cluster,
        // 2026-12-03: the roundabout sign was ~3 % bigger and a few px lower); its centre stays where it was
        const ALIGNED = path.join(ctx.dataDir, 'aligned-0.3.2');
        if (!fs.existsSync(ALIGNED)) {
            try {
                const n = (k, d) => { const v = Number(settings.get(k)); return isFinite(v) && v > 0 ? v : d; };
                const sc0 = n('size', DEF.size), sc1 = n('sliSize', SLI.scale);
                settings.set('posX', Math.round(n('posX', DEF.x) + 128 * (sc0 - sc1) / 2));
                settings.set('posY', Math.round(n('sliY', SLI.y)));
                settings.set('size', String(sc1));
                fs.writeFileSync(ALIGNED, new Date().toISOString() + '\n');
            } catch (e) { log.warn('align: ' + e); }
        }
        place();
        settings.onChange((k, v) => {
            if (['posX', 'posY', 'size', 'sliX', 'sliY', 'sliSize'].indexOf(k) >= 0) { place(); st.testUntil = mono() + TEST_MS; }
            if (k === 'test') st.testUntil = v ? mono() + TEST_MS : 0;
            if (k === 'demo') { demo = v === 'on' ? startDemo() : null; if (!demo) { st.fix = null; lastFix = null; } }
        });
        if (settings.get('demo') === 'on') demo = startDemo();
        // no position 15 s after the start: list the car's services that may carry it, on the app's screen
        const gpsScan = () => {
            try {
                const list = findGpsSources();
                st.gps = list.length ? list : ['nothing named like a position in ' + CATALOG];
                fs.writeFileSync(path.join(ctx.dataDir, 'gps-sources.log'), list.join('\n') + '\n');
                log.info('gps sources: ' + list.length);
            } catch (e) { st.gps = ['catalog: ' + e.message]; }
        };
        const started = mono();
        setInterval(() => { if (!st.gps && !st.fix && !demo && mono() - started > 15000) gpsScan(); }, 5000);
        let last = mono();
        const tick = () => {
            const now = mono(), dt = (now - last) / 1000;
            last = now;
            if (demo) demoStep(dt);
            const fresh = st.fix && now - st.fixAt < FIX_STALE_MS;
            let pos = null;
            if (fresh) {
                pos = st.fix;
                const ahead = Math.min(now - st.fixAt, DR_MAX_MS) / 1000;
                if (!demo && st.heading != null && st.speed > 3 && ahead > 0) pos = G.move(pos[0], pos[1], st.heading, st.speed / 3.6 * ahead);
            }
            st.pos = pos;
            if (pos && db && db.ready) {
                const r = db.road(pos[0], pos[1], st.heading);
                if (r) { st.road = r; st.roadAt = now; }
                else if (now - st.roadAt > ROAD_HOLD_MS) st.road = null;
                const lc = settings.get('level_crossing') !== false;
                const types = { stop: settings.get('stop') !== false, give_way: settings.get('give_way') !== false, signals: settings.get('signals') !== false, crossing_gates: lc, crossing_open: lc, roundabout: settings.get('roundabout') !== false };
                st.ahead = db.ahead(pos[0], pos[1], st.heading, Number(settings.get('range')) || 250, types);
                // no flicker: a sign lost for a moment (GPS heading noise, standing still) stays, its distance counted down;
                // not once it's near (passed), nor after HOLD_MS while moving
                if (st.ahead) { st.hold = { type: st.ahead.type, dist: st.ahead.dist, at: now }; }
                else if (st.hold && st.hold.dist > HOLD_MIN_M && (st.speed < 3 || now - st.hold.at < HOLD_MS)) {
                    const d = st.hold.dist - (st.speed || 0) / 3.6 * (now - st.hold.at) / 1000;
                    if (d > SIGN_GONE_M) st.ahead = { type: st.hold.type, dist: d };
                } else st.hold = null;
                const wrong = !demo && st.speed > WRONG_KMH && settings.get('wrongway') !== false && db.wrongWay(pos[0], pos[1], st.heading);
                st.wrongSince = wrong ? st.wrongSince || now : 0;
            } else { st.road = null; st.ahead = null; st.wrongSince = 0; }
            st.wrong = !!st.wrongSince && now - st.wrongSince >= WRONG_MS;

            // two places: [0] the speed limit, in BMW's own SLI circle (for cars without SLI coded on the KAFAS);
            // [1] one warning / prohibition sign at a time: the one ahead, else no overtaking
            let list = [null, null];
            if (pos) {
                if (settings.get('sli') === true && st.road && st.road.limit) list[0] = { kind: 'limit', kmh: st.road.limit };
                if (settings.get('enabled') !== false) {
                    if (st.wrong) list[1] = { kind: 'no_entry' };
                    else if (st.ahead) list[1] = { kind: st.ahead.type, dist: st.ahead.dist };
                    else if (settings.get('nopass') !== false && st.road && st.road.noPass) list[1] = { kind: 'nopass' };
                }
            }
            // while placing: the signs you see now stay; a demo sign only where the place being moved is empty,
            // and none in the other place, so BMW's own SLI stays visible as the reference
            if (st.testUntil > now) {
                const i = st.moving === 'sli' ? 0 : 1;
                if (!list[i]) list[i] = i === 0 ? { kind: 'limit', kmh: 50 } : { kind: 'stop', dist: 120 };
            }
            if (settings.get('test') && st.testUntil && st.testUntil <= now) { st.testUntil = 0; }
            // only over Iterio's Clusters (setting, default on): over BMW's own cluster the signs' layers dim its right
            // side; Waze on Cluster also uses cluster-render, so it's Iterio's own layers being shown that counts.
            // Unknown (no fresh renderer status yet) = not shown. Placing (test) still shows them.
            const iterio = cluster.iterioActive(10000);
            if (iterio !== st.iterio) { st.iterio = iterio; log.info('cluster: Iterio\'s Clusters ' + (iterio === null ? 'unknown' : iterio ? 'on' : 'off')); }
            if (settings.get('onlyIterio') !== false && iterio !== true && !(st.testUntil > now)) list = [null, null];
            st.shown = list;
            try { cluster.show(list); } catch (e) { log.warn('cluster: ' + (e.stack || e)); }
        };
        setInterval(() => { try { tick(); } catch (e) { log.warn('tick: ' + (e.stack || e)); } }, TICK_MS);
        // diagnostics (setting "Cluster slots"): every 3 s the cluster's slots as the renderer reports them, on the
        // app's screen and, when they change, in cluster-slots.log with whether our signs are shown
        const SLOTS_LOG = path.join(ctx.dataDir, 'cluster-slots.log');
        let slotsLast = '';
        setInterval(() => {
            if (settings.get('onlyIterio') !== false && cluster.available()) cluster.askSlots();   // Iterio's Clusters on? (tick)
            if (settings.get('slots') !== true) return;
            if (settings.get('onlyIterio') === false) cluster.askSlots();
            const rows = cluster.slots(), txt = rows.join('\n') + '\napps (shown): ' + JSON.stringify(cluster.apps());
            if (rows.length && txt !== slotsLast) {
                slotsLast = txt;
                const ours = st.shown.some((w) => !!w);
                try { fs.appendFileSync(SLOTS_LOG, new Date().toISOString() + ' signs on the cluster: ' + (ours ? 'yes' : 'no') + '\n' + txt + '\n\n'); } catch (e) { /* full */ }
            }
        }, 3000);

        return { attach(view) {
            const ui = view.ui;
            if (view.settingsRow) view.settingsRow({ label: 'Cluster renderer', value: () => cluster.available() ? cluster.state : 'not installed' });
            if (view.settingsRow) view.settingsRow({ label: 'Iterio\'s Clusters', value: () => (st.iterio === true ? 'on: signs shown'
                : st.iterio === false ? 'off: no signs' : 'unknown') + (settings.get('onlyIterio') === false ? ' (not required)' : '') });
            // moving the signs from the app's screen, as ETA Bar does: each tap saves the place and shows every sign
            // for 30 s (settings.onChange above), so you see where they land
            const num = (k, d) => { const v = Number(settings.get(k)); return isFinite(v) && v > 0 ? v : d; };
            const nudge = (k, d, lo, hi, def) => settings.set(k, Math.max(lo, Math.min(hi, Math.round((num(k, def) + d) * 100) / 100)));
            // the buttons move the warning sign or the speed limit (Move: sign / SLI)
            const tgt = () => (st.moving === 'sli' ? { x: 'sliX', y: 'sliY', s: 'sliSize', d: { x: SLI.x, y: SLI.y, size: SLI.scale } } : { x: 'posX', y: 'posY', s: 'size', d: DEF });
            // four buttons only (the car's bar shows no more): Sign/SLI picks what moves, Mode what changes
            // (height, side, size), - and + change it by 1 px (0.01 for the size); each tap shows both for 30 s
            const MODES = ['height', 'side', 'size'];
            const step = (dir) => {
                const g = tgt(), m = MODES[st.mode || 0];
                if (m === 'height') nudge(g.y, dir * NUDGE_PX, 20, 700, g.d.y);
                else if (m === 'side') nudge(g.x, dir * NUDGE_PX, 0, 1900, g.d.x);
                else settings.set(g.s, String(Math.max(0.3, Math.min(1.5, Math.round((num(g.s, g.d.size) + dir * 0.01) * 100) / 100))));
            };
            ui.onClick('BTN_MINUS', () => step(-1));
            ui.onClick('BTN_PLUS', () => step(1));
            ui.onClick('BTN_MODE', () => { st.mode = ((st.mode || 0) + 1) % MODES.length; st.testUntil = mono() + TEST_MS; });
            ui.onClick('BTN_TARGET', () => { st.moving = st.moving === 'sli' ? 'sign' : 'sli'; st.testUntil = mono() + TEST_MS; });
            const fmt = (x, n) => (x == null ? '-' : Number(x).toFixed(n));
            function render() {
                const now = mono();
                const t = view.theme();            // the kit's colour theme: M Tricolour (the kit's default; this app has no theme setting)
                const cv = view.canvas(W, H).clear(t.bg);
                const P = K.panel(cv, t, 24, 56, 760, 456, demo ? 'Status (demo drive)' : 'Status');
                const L = (label, value, y, c) => {
                    cv.text(label, P.x + 22, y, 21, t.dim, { literal: true });
                    cv.text(String(value), P.x + 260, y, 23, c || t.text, { literal: true });
                };
                let y = P.y + 84;
                const age = st.fix ? Math.round((now - st.fixAt) / 1000) : null;
                L('Position', st.pos ? fmt(st.pos[0], 5) + ', ' + fmt(st.pos[1], 5) + (st.src && !demo ? ' (' + st.src + ')' : '') : (st.raw ? 'no valid fix yet' : 'waiting: navigation ' + (st.navSub && st.navSub.available ? 'on' : 'off') + ', GPS ' + (st.gpsSub && st.gpsSub.available ? 'on' : 'off')), y, st.pos ? null : t.warn); y += 33;
                L('Last fix', age == null ? '-' : age + ' s ago (' + st.fixes + ')', y); y += 33;
                L('Heading, speed', fmt(st.heading, 0) + '°  ' + fmt(st.speed, 0) + ' km/h', y); y += 33;
                const r = st.road;
                L('Road', r ? (r.limit ? r.limit + ' km/h' : 'no limit in map') + (r.noPass ? ', no overtaking' : '') + '  (' + fmt(r.dist, 0) + ' m)' : '-', y); y += 33;
                L('Ahead', st.wrong ? 'WRONG WAY (motorway)' : st.ahead ? LABEL[st.ahead.type] + ' in ' + S.distText(st.ahead.dist) : '-', y); y += 33;
                const ix = db && db.index;
                L('Map data', ix && ix.region ? ix.region + ', OSM ' + String(ix.osm).slice(0, 10) + ', ' + (ix.tiles || []).length + ' tiles' : 'missing', y, ix && ix.region ? null : t.crit); y += 33;
                L('Covered here', st.pos && db ? (db.covers(st.pos[0], st.pos[1]) ? 'yes' : 'no: outside the map data') : '-', y); y += 33;
                const pl = (x, yy, sz, d, on) => (on ? '> ' : '') + (Number(settings.get(x)) || d.x) + ',' + (Number(settings.get(yy)) || d.y) + ' x' + (Number(settings.get(sz)) || d.size).toFixed(2);
                L('Place: SLI | sign', pl('sliX', 'sliY', 'sliSize', { x: SLI.x, y: SLI.y, size: SLI.scale }, st.moving === 'sli') + '  |  ' + pl('posX', 'posY', 'size', DEF, st.moving === 'sign'), y); y += 33;
                const md = ['height', 'side', 'size'][st.mode || 0];
                L('Buttons - / +', (st.moving === 'sli' ? 'speed limit' : 'warning sign') + ': ' + (md === 'height' ? 'up / down' : md === 'side' ? 'left / right' : 'smaller / bigger'), y, t.warn); y += 33;
                L('Cluster', cluster.available() ? cluster.state : 'Cluster renderer not installed', y, cluster.available() ? null : t.warn); y += 33;
                cv.text('Map data (c) OpenStreetMap contributors, ODbL', P.x + 22, P.y + P.h - 22, 17, t.dim, { literal: true });
                // the cluster's two places: the speed limit (BMW's SLI circle) and the warning / prohibition sign
                if (st.gps && !st.gpsHidden && !st.pos) {
                    // Find GPS source: the car's services that may carry the position (tap again to close)
                    const R = K.panel(cv, t, 800, 56, 776, 456, 'GPS sources in the car (' + st.gps.length + ')');
                    const rows = [];
                    st.gps.forEach((ln) => { const txt = ln.replace(/^de\.bmw\.(infotainment\.)?/, ''); for (let k = 0; k < txt.length; k += 64) rows.push((k ? '    ' : '') + txt.slice(k, k + 64)); });
                    rows.slice(0, 16).forEach((txt, i) => cv.text(txt, R.x + 18, R.y + 74 + i * 23, 17, t.text, { literal: true }));
                    if (rows.length > 16) cv.text('+ ' + (rows.length - 16) + ' more lines in gps-sources.log', R.x + 18, R.y + R.h - 16, 17, t.dim, { literal: true });
                    return ui.image('MAIN_GFX', cv);
                }
                if (settings.get('carsig') === true) {
                    // Car signals (diagnostics): the car's speed limit, no overtaking and lane departure, as they come
                    const c = car.summary(), v = (x) => (x == null ? '-' : String(x));
                    const R = K.panel(cv, t, 800, 56, 776, 456, 'Car signals (car-signals.log)');
                    // the signs the values make, live (da_car.js signs()): SLA limit, 13301 limit, no overtaking, LDW
                    car.signs().forEach((g, i) => {
                        const cx = R.x + 97 + i * 194, cy = R.y + 122, r = 34;
                        cv.text(g.label, cx, R.y + 72, 16, t.dim, { literal: true, align: 'center' });
                        if (g.ldw) {
                            const col = g.ldw === 'warning' ? t.crit : g.ldw === 'on' ? [70, 200, 100, 255] : g.ldw === 'off' || g.ldw === 'no data' ? t.track : t.warn;
                            cv.line(cx - 30, cy + r, cx - 12, cy - r, 6, col);
                            cv.line(cx + 30, cy + r, cx + 12, cy - r, 6, col);
                            cv.roundRect(cx - 9, cy - 4, 18, 26, 5, g.ldw === 'no data' ? t.track : t.text);
                        } else if (g.what) S.draw(cv, g.what, cx, cy, r);
                        else { cv.circle(cx, cy, r, t.track); cv.text('-', cx, cy + 8, 26, t.dim, { literal: true, align: 'center' }); }
                        if (g.note) cv.text(g.note, cx, cy + r + 24, 16, g.ldw === 'warning' || g.note === 'end' ? t.warn : t.text, { literal: true, align: 'center' });
                    });
                    const head = [
                        'limit ' + v(c.limit) + ' unit ' + v(c.limitUnit) + ' warn ' + v(c.limitWarn) + ' supp ' + v(c.limitSupp) + '  next ' + v(c.nextLimit),
                        'SLA ' + (c.sla ? v(c.sla.value) + ' unit ' + v(c.sla.unit) + ' state ' + v(c.sla.state) : '-') + '  no pass ' + v(c.noPass) + ' / cam ' + v(c.noPassCam),
                        'LDW ' + v(c.ldw) + ' moment ' + v(c.ldwMoment) + '  qualifier ' + v(c.ldwQual) + ' warning ' + v(c.ldwWarn),
                    ];
                    head.forEach((txt, i) => cv.text(txt.slice(0, 66), R.x + 14, R.y + 206 + i * 22, 17, t.warn, { literal: true }));
                    const rows = car.rows();
                    rows.slice(0, 7).forEach((txt, i) => cv.text(txt.slice(0, 74), R.x + 14, R.y + 282 + i * 21, 16, /: (no|waiting)/.test(txt) ? t.dim : t.text, { literal: true }));
                    if (rows.length > 7) cv.text('+ ' + (rows.length - 7) + ' more lines in car-signals.log', R.x + 14, R.y + R.h - 14, 16, t.dim, { literal: true });
                    return ui.image('MAIN_GFX', cv);
                }
                if (settings.get('slots') === true) {
                    // Cluster slots (diagnostics): each slot, its content, class and map state (1 shown, 0 not mapped, 3 hidden)
                    const sl = cluster.slots(), ours = st.shown.some((w) => !!w);
                    const R = K.panel(cv, t, 800, 56, 776, 456, 'Cluster slots (' + sl.length + '), our signs ' + (ours ? 'ON' : 'off'));
                    // the slot rows short, in two columns (34 rows on a G-series cluster): '0x200 2 1000500/0/m1'
                    const rows = [];
                    sl.forEach((ln) => {
                        const m = /slot (0x[0-9a-f]+) status (\d+):\s*(.*)$/i.exec(ln);
                        if (!m) return;
                        const c = m[3].split(',').map((x) => x.trim().replace(/^0x0?1?0*(?=[0-9a-f])/i, (h) => (h.length > 2 ? '' : h)).replace(/\s*class\s*/i, '/').replace(/\s*map\s*/i, '/m')).join(' ');
                        rows.push(m[1] + ' ' + m[2] + ' ' + c);
                    });
                    if (!rows.length) rows.push(cluster.available() ? 'asking the Cluster renderer...' : 'Cluster renderer not installed');
                    rows.slice(0, 36).forEach((txt, i) => {
                        const col = i < 18 ? 0 : 1, r = i % 18;
                        cv.text(txt.slice(0, 32), R.x + 14 + col * 380, R.y + 66 + r * 21, 16, /^0x20[03] /.test(txt) ? t.warn : t.text, { literal: true });
                    });
                    return ui.image('MAIN_GFX', cv);
                }
                const R = K.panel(cv, t, 800, 56, 776, 456, st.testUntil > now ? 'On the cluster (test)' : 'On the cluster');
                const places = [['Speed limit', settings.get('sli') === true], ['Warning sign', settings.get('enabled') !== false]];
                places.forEach((pl, i) => {
                    const cx = R.x + 200 + i * 380, cy = R.y + 250, rr = 70, w = st.shown[i];
                    const mv = (i === 0) === (st.moving === 'sli');
                    cv.text(pl[0] + (mv ? ' (moving)' : ''), cx, R.y + 100, 22, mv ? t.warn : t.dim, { literal: true, align: 'center' });
                    if (!pl[1] && !(st.testUntil > now)) { cv.text('off', cx, cy + 8, 26, t.dim, { literal: true, align: 'center' }); return; }
                    if (!w) { cv.circle(cx, cy, rr, t.track); cv.text('-', cx, cy + 10, 30, t.dim, { literal: true, align: 'center' }); return; }
                    S.draw(cv, w, cx, cy, rr);
                    const above = w.text || (w.dist != null ? S.distText(w.dist) : '');
                    if (above) cv.text(above, cx, cy - rr - 22, 30, w.text ? t.crit : t.text, { literal: true, font: 'bold', align: 'center' });
                });
                return ui.image('MAIN_GFX', cv);
            }
            view.loop('MAIN', 4, render);
            render().catch((e) => log.warn('first render: ' + e));
        } };
    },
    async start(ctx) {
        const engine = ctx.background || await this.background(ctx);
        engine.attach(ctx);
    },
});
