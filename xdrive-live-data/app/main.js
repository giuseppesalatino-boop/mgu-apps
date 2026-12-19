'use strict';
/**
 * xDrive Live Data - how the xDrive transfer case shares the torque between the axles, live.
 *
 *   xDrive    a see-through car (Settings > Car model, the G31 Touring by default) with its driveline: engine, gearbox, transfer case, the
 *             prop shafts, differentials and half shafts. Where torque flows the parts light up in
 *             light blue: all rear -> gearbox, rear shaft and rear wheels; some to the front -> the
 *             front shaft and all four wheels too. An arrow at each tyre is as long as its share.
 *             Left: front / rear split in %, the torque at each axle, engine torque, gear, speed.
 *
 *   xDelete   EXPERIMENTAL, its setting ships Off: xDrive off (rear-wheel drive) until the next ignition
 *             cycle, over the DSC's own diagnostic job (xdrive.js, drawn by xdelete.js). The only page that
 *             writes to the car: one UDS 2E, after a double press, with the car stationary.
 *
 * Data, as M Vitals reads it (first source with data wins):
 *   1. the car's own torque split: BasicDataSet valueDistributionLongitudinalTorqueRearAxisFrontAxis
 *      (x 0.01 = % to the rear), taken while its qualifier says valid and it is neither 0 nor 65535;
 *   2. the transfer case (LMV, diagnostic address 0x19, read-only UDS 22 DB32 LMV_MOMENT: torque to the
 *      front axle, Nm = raw / 4) against the gearbox output (engine torque x gear ratio): an estimate;
 *      asked every 400 ms only while the screen is drawn and source 1 has nothing;
 *   3. none: no numbers rather than made-up ones.
 * Without a car: the demo drive (app/demo.js).
 *
 * Per wheel: xDrive's differentials are open, so each axle's torque goes half to each side; the
 * left / right difference from DSC brake interventions is not known to the app.
 */
const mgu = require('./kit/mgu');
const G = require('./kit/gauges');
const Car = require('./kit/car');
const { withAlpha } = require('./kit/canvas');
const { CarPicture } = require('./overlay');
const { demoAt, RATIOS } = require('./demo');
const { Diag } = require('./kit/diag');
const { DidReader } = require('./kit/dids');
const { XDriveControl } = require('./xdrive');
const { rescan, EVERY_MS: RESCAN_MS } = require('./rescan');
const XDelete = require('./xdelete');

const W = 1600, H = 520;
const TABS = ['xDrive', 'xDelete'];
const PANEL_X = 36;
const COL = { flow: '#3cc8ff' };

/** DisplayStatusDSC2 -> 'ON' / 'TRACTION' / 'OFF', null when invalid. ANFAHRHILFE_AKTIV (2, drive-off
 *  assistance) leaves the DSC on. */
const DSC_MODES = { 0: 'ON', DSC_EIN: 'ON', 2: 'ON', ANFAHRHILFE_AKTIV: 'ON', 4: 'TRACTION', TRAKTIONSMODUS_EIN: 'TRACTION', 1: 'OFF', DSC_AUS: 'OFF' };
const dscOf = (x) => DSC_MODES[x] || null;

/** The car's split counts while fresh, with a valid qualifier (or none sent). */
const SPLIT_STALE = 10000;
const SPLIT_OK = (q) => q === undefined || q === null || q === 2 || q === 10 ||
    q === 'SIGNALWERT_IST_GUELTIG' || q === 'SIGNALWERT_IST_GUELTIG__REKALIBRIERUNGSBEDARF';
/** Torque out of the gearbox: engine torque x the gear's ratio; with no gear in (P / N, as at start-up) the
 *  engine torque itself, so the rear axle still shows what the transfer case doesn't send forward. */
const gearboxOut = (engineNm, gear) => (G.isNum(engineNm) ? engineNm * (gear > 0 && RATIOS[gear - 1] ? RATIOS[gear - 1] : 1) : null);
/** Below this speed no split is worked out from the transfer case: pulling away the torque converter slips and
 *  multiplies the engine's torque by an amount the app doesn't know, so the front share would come out too high. */
const SLIP_KMH = 10;
const SOURCE_TEXT = {
    car: "Source: car's torque split signal",
    lmv: 'Source: transfer case (estimate)',
    none: 'No split from the car or the transfer case',
};
const DSC_LOOK = {
    ON: { text: 'DSC ON', fg: '#e6edf3', bg: withAlpha('#ffffff', 0.08) },
    TRACTION: { text: 'TRACTION', fg: '#ffc24a', bg: withAlpha('#ffb000', 0.16) },
    OFF: { text: 'DSC OFF', fg: '#1a1200', bg: '#ff9f1a' },
};

mgu.run({
    async start(ctx) {
        const { ui, log } = ctx;
        const car = new Car(ctx, ['speed', 'gear', 'torque', 'rpm', 'condition']);
        let page = 0;                        // index in TABS
        const scene = new CarPicture(W - 913 - 24, G.TOP, G);
        const t0 = Date.now();

        // DSC mode, as the DSC button's display shows it: FES statusDSCSwitchHMI.displayStatusDSC2
        // (someip-interfaces.json: DisplayStatusDSC2; the SDK may hand over the number or the name)
        let dsc = null;
        ctx.signals.watch('de.bmw.infotainment.drivingexcitement.FES', '1', {
            statusDSCSwitchHMI: (v) => { dsc = dscOf(v && v.displayStatusDSC2); },
        }, log).then((s) => log.info('signal DSC' + (s.error ? ' error: ' + s.error : ' subscribed')));

        /** The first raw values of each kind go to the log (a dozen each), to check the scaling on the car. */
        const rawLogged = {};
        const logRaw = (name, raw) => {
            const key = JSON.stringify(raw), l = rawLogged[name] || (rawLogged[name] = []);
            if (l.length >= 12 || l.indexOf(key) >= 0) return;
            l.push(key); log.info('raw ' + name + ': ' + key);
        };

        // 1. the car's own split (BasicDataSet): % to the rear axle
        let splitRear = null, splitAt = 0;
        ctx.signals.watch('de.bmw.infrastructure.analytics.BasicDataSet', '1', {
            basicDataSet: (v) => {
                const raw = v && v.valueDistributionLongitudinalTorqueRearAxisFrontAxis;
                const q = v && v.qualifierValueDistributionLongitudinalTorqueRearAxisFrontAxis;
                logRaw('torque split [value, qualifier]', [raw, q]);
                // a car that doesn't fill the field sends 0 or 65535
                if (SPLIT_OK(q) && G.isNum(raw) && raw > 0 && raw !== 65535) { splitRear = raw * 0.01; splitAt = Date.now(); }
            },
        }, log).then((s) => log.info('signal torque split' + (s.error ? ' error: ' + s.error : ' subscribed')));

        // 2. the transfer case over UDS (app.json config.xdrive), read-only
        const xcfg = Object.assign({ front: [] }, (ctx.spec.config && ctx.spec.config.xdrive) || {});
        const link = new Diag(ctx.signals, log);
        link.quiet = true;
        link.init();
        const rd = new DidReader(link, {});
        // lmvOut: the gearbox output when lmvNm was read, so the share compares two values of the same moment
        let lmvNm = null, lmvOut = null, lmvAt = 0, lmvFail = 0, lmvTry = 0, drawnAt = 0, lmvBusy = false;
        const carSplitFresh = () => G.isNum(splitRear) && Date.now() - splitAt < SPLIT_STALE;
        // xDelete: the same diagnostic link; one request at a time with the transfer case poll below
        const xdrive = new XDriveControl(ctx, car);
        xdrive.linkBusy = () => lmvBusy;
        const xlink = { diag: link, get available() { return link.available; } };
        async function pollLmv() {
            const now = Date.now();
            // only while the xDrive page is drawn and the car's own split is missing; after 3 failures, once every 30 s
            if (page === 0 && !xdrive.busy && !xdrive.reading && link.available && xcfg.front.length && now - drawnAt < 1500 && !carSplitFresh() && !(lmvFail >= 3 && now - lmvTry < 30000)) {
                lmvTry = now; lmvBusy = true;
                try {
                    const v = await rd.value('lmvFront', xcfg.front);
                    const c = xcfg.front[rd.pick.lmvFront || 0], r = c && rd.raws[rd.key(c)];
                    if (r) logRaw('transfer case 22 DB32', r.bytes ? r.bytes.split(' ').slice(3, 11).join(' ') : r.why);
                    if (v === null) lmvFail++;
                    else {
                        const d = car.data();
                        lmvFail = 0; lmvNm = v; lmvOut = gearboxOut(d.torque, d.gear); lmvAt = Date.now();
                        if (lmvOut > 50 && v > lmvOut) logRaw('front torque over the gearbox output [front Nm, output Nm, gear, km/h]', [v, Math.round(lmvOut), d.gear, Math.round(d.speed)]);
                    }
                } catch (e) { log.warn('transfer case: ' + e); }
                lmvBusy = false;
            }
            setTimeout(pollLmv, 400);
        }
        setTimeout(pollLmv, 1000);

        /** The live split: { front (0..1, null = not known), frontNm (measured, or null), out (the gearbox output that
         *  goes with frontNm), src }. From the transfer case a share over 100 % is an input that is too low, not a car
         *  driven by its front wheels (the rear axle is always connected): no split then, only the measured Nm. */
        function liveSplit(d) {
            const now = Date.now();
            if (carSplitFresh()) return { front: 1 - Math.max(0, Math.min(1, splitRear / 100)), frontNm: null, src: 'car' };
            if (G.isNum(lmvNm) && now - lmvAt < 3000) {
                const r = { front: null, frontNm: lmvNm, out: lmvOut, src: 'lmv' };
                if (lmvNm <= 5) r.front = 0;                                                  // clutch open: all rear
                else if (!(G.isNum(d.speed) && d.speed < SLIP_KMH) && lmvOut > 50 && lmvNm <= lmvOut) r.front = lmvNm / lmvOut;
                return r;
            }
            return { front: null, frontNm: null, src: 'none' };
        }
        let lastSrc = null;

        /** What the screen shows: from the demo, or from the car. */
        function sample() {
            const d = car.data();
            if (d.demo) {
                const s = demoAt(Date.now() - t0);
                return { demo: true, scene: s.scene, engineNm: s.engineNm, gear: s.gear, speed: s.speed, front: s.front, dsc: s.dsc };
            }
            const sp = liveSplit(d);
            if (sp.src !== lastSrc) { log.info('xDrive split from: ' + sp.src); lastSrc = sp.src; }
            // In the emulator's Manual mode the "xDrive front" slider stands in when neither source answers
            // (global.EMU_SIGNALS: set by kit/tools/hu-stub.js only, never on the car)
            const emu = global.EMU_SIGNALS;
            if (sp.src === 'none' && emu && G.isNum(emu.xdFront)) { sp.front = emu.xdFront / 100; sp.src = 'emu'; }
            return { demo: false, scene: null, engineNm: G.isNum(d.torque) ? d.torque : null, gear: d.gear, speed: d.speed,
                front: sp.front, frontNm: sp.frontNm, out: sp.out, src: sp.src, dsc };
        }

        function panel(cv, t, s, view) {
            const x = PANEL_X, colW = 210;
            cv.text('TORQUE SPLIT', x, 92, 18, t.dim, { font: 'bold', spacing: 2 });
            // DSC mode, on the title's line, right-aligned with the bar
            const look = DSC_LOOK[s.dsc] || { text: 'DSC --', fg: t.dim, bg: withAlpha('#ffffff', 0.05) };
            cv.roundRect(x + 400 - 140, 68, 140, 32, 16, look.bg);
            cv.text(look.text, x + 400 - 70, 92, 18, look.fg, { font: 'bold', align: 'center', spacing: 1.5, literal: true });
            const pct = (f) => (G.isNum(f) ? String(Math.round(f * 100)) : '--');
            [['FRONT', view.front], ['REAR', G.isNum(view.front) ? 1 - view.front : null]].forEach((r, i) => {
                const cx = x + i * colW;
                cv.text(r[0], cx, 132, 20, i === 0 ? COL.flow : t.text, { font: 'bold', spacing: 1.5 });
                const w = cv.text(pct(r[1]), cx, 214, 80, t.text, { font: 'num' });
                cv.text('%', cx + w + 6, 214, 30, t.dim, { font: 'bold' });
            });
            // the split bar: front part on the left, rear on the right
            const bx = x, by = 238, bw = 400, bh = 14;
            cv.roundRect(bx, by, bw, bh, 7, withAlpha('#ffffff', 0.08));
            if (G.isNum(view.front)) {
                const fw = Math.round(bw * view.front);
                cv.roundRect(bx + fw, by, bw - fw, bh, 7, withAlpha(COL.flow, 0.35));
                if (fw > 2) cv.roundRect(bx, by, fw, bh, 7, COL.flow);
                cv.fillRect(bx + fw - 1, by - 5, 2, bh + 10, t.text);
            }
            // the numbers behind it
            const out = G.isNum(s.out) ? s.out : gearboxOut(s.engineNm, s.gear);
            // Settings > Units: imperial shows lb-ft and mph
            const imp = ctx.settings.get('units') === 'imperial';
            const nm = (v) => (G.isNum(v) ? (imp ? Math.round(v * 0.737562) + ' lb-ft' : Math.round(v) + ' Nm') : '--');
            // front axle: the transfer case's own measure when it is the source, else the gearbox output x the split
            const frontNm = G.isNum(s.frontNm) ? Math.max(0, s.frontNm) : G.isNum(out) && G.isNum(view.front) ? out * view.front : null;
            const rows = [
                ['Front axle', nm(frontNm)],
                ['Rear axle', G.isNum(out) && G.isNum(frontNm) && G.isNum(view.front) ? nm(Math.max(0, out - frontNm)) : '--'],
                ['Engine', nm(s.engineNm)],
                ['Gear', s.gear > 0 ? 'D' + s.gear : '--'],
                ['Speed', G.isNum(s.speed) ? (imp ? Math.round(s.speed * 0.621371) + ' mph' : Math.round(s.speed) + ' km/h') : '--'],
            ];
            rows.forEach((r, i) => {
                const y = 300 + i * 36;
                cv.text(r[0], x, y, 22, t.dim);
                cv.text(r[1], x + bw, y, 24, t.text, { font: 'bold', align: 'right' });
                if (i < rows.length - 1) cv.fillRect(x, y + 12, bw, 1, withAlpha('#ffffff', 0.08));
            });
            if (s.demo) cv.text('Demo drive: ' + s.scene, x, 494, 18, t.dim);
            else if (s.src === 'emu') cv.text('Emulator: xDrive front slider', x, 494, 18, t.dim, { literal: true });
            else cv.text(SOURCE_TEXT[s.src] || SOURCE_TEXT.none, x, 494, 18, t.dim);
        }

        function repaint() { return loop.kick ? loop.kick() : render(); }
        // Stop all (kit/panic.js) from any app: no xDelete request goes out until it ends
        let panicked = false;
        if (ctx.onPanic) ctx.onPanic((on) => { panicked = on; });
        const press = (fn) => () => {
            if (panicked) return null;
            const p = fn();
            repaint();                               // shows "Sending..." at once, then the DSC's answer
            return p.then(repaint).catch((e) => log.error('xdelete', e));
        };
        const acts = { off: press(() => xdrive.requestOff()), on: press(() => xdrive.requestOn()) };

        async function render() {
            const t = ctx.theme(), now = Date.now();
            drawnAt = now;         // the transfer case is asked only while this screen is drawn
            const cv = ctx.canvas(W, H).clear(t.bg);
            if (page === 1) {
                const r = xdrive.tick();             // the DSC and the transfer case are read only on this page
                if (r) r.then(repaint).catch((e) => log.error('xdelete', e));
                XDelete.draw(cv, G, t, xdrive.view(), acts);
                G.frame(cv, t, TABS, page, [car.data().demo && { text: 'DEMO' }]);
                await ui.image('MAIN_GFX', cv);
                return;
            }
            const s = sample();
            // eased values: the split, whether torque flows at all, the front axle's light
            // torque flows once the engine gives some (5 Nm: the same threshold as the transfer case's open clutch)
            const on = G.isNum(s.engineNm) && s.engineNm > 5 && G.isNum(s.front) ? 1 : 0;
            const front = G.isNum(s.front) ? G.smooth('xd-front', on ? s.front : 0) : null;
            const view = { front: G.isNum(s.front) ? (on ? front : 0) : null };
            const f = G.isNum(front) ? front : 0;
            const known = G.isNum(front);
            // the picture lights and draws arrows only while the car moves: not in P / N (gear 0) and not at 0 km/h
            // (an unknown gear or speed doesn't hold it back); the numbers on the left stay as they are
            const moving = s.gear !== 0 && !(G.isNum(s.speed) && s.speed < 1) ? 1 : 0;
            const go = on * moving;
            // split not known but torque measured at the front (pulling away): both axles drive, so both light up
            const both = !known && G.isNum(s.frontNm) && s.frontNm > 5 && s.engineNm > 5 && !!moving;
            const st = { rearOn: !!go || both, frontOn: (!!go && f > 0.01) || both, rear: known ? go * (1 - f) : null, front: known ? go * f : null, t: (now - t0) / 1000 };
            // light blue where torque flows: the rear whenever the engine drives, the front when the transfer case sends some forward
            scene.setModel(ctx.settings.get('model'));
            scene.draw(cv, st);
            panel(cv, t, s, view);
            G.frame(cv, t, TABS, page, [s.demo && { text: 'DEMO' }]);
            await ui.image('MAIN_GFX', cv);
        }

        const loop = ctx.loop('MAIN', 30, render);
        ctx.onTab((i) => { if (TABS[i]) page = i; return render(); });
        ui.onClick('BTN_PAGE', () => { page = (page + 1) % TABS.length; return render(); });

        // xDelete: nothing is read or sent while its setting is Off
        ctx.settings.onChange((key) => { if (key === 'xdrive') xdrive.refresh().then(repaint).catch((e) => log.error('xdelete', e)); });
        link.on('available', () => xdrive.refresh().then(repaint).catch((e) => log.error('xdelete', e)));
        xdrive.start(xlink).then(repaint).catch((e) => log.error('xdelete', e));
        setInterval(() => xdrive.watchIgnition(), 250);
        // a DSC asleep at start-up is looked for again with the ignition on (the engine unit part isn't used here)
        setInterval(rescan({ car, dmeLost: () => false, xdrive, controller: { link: xlink }, log, repaint }), RESCAN_MS);
        render().then(() => log.info('xDrive Live Data: first frame')).catch((e) => log.warn('first render: ' + (e && e.stack || e)));
    },
});
