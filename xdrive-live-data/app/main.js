'use strict';
/**
 * xDrive Live Data - how the xDrive transfer case shares the torque between the axles, live.
 *
 *   xDrive    a see-through G31 Touring with its driveline: engine, gearbox, transfer case, the
 *             prop shafts, differentials and half shafts. Where torque flows the parts light up in
 *             light blue: all rear -> gearbox, rear shaft and rear wheels; some to the front -> the
 *             front shaft and all four wheels too. An arrow at each tyre is as long as its share.
 *             Left: front / rear split in %, the torque at each axle, engine torque, gear, speed.
 *
 * Data: for now the demo drive (app/demo.js). The car's own source comes next: the transfer case
 * (LMV, diagnostic address 0x19, UDS 22 DB32 LMV_MOMENT, torque to the front axle) against the
 * engine torque (FES) and the gear; until then a car shows no numbers rather than made-up ones.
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

const W = 1600, H = 520;
const TABS = ['xDrive'];
const PANEL_X = 36;
const COL = { flow: '#3cc8ff' };

/** DisplayStatusDSC2 -> 'ON' / 'TRACTION' / 'OFF', null when invalid. ANFAHRHILFE_AKTIV (2, drive-off
 *  assistance) leaves the DSC on. */
const DSC_MODES = { 0: 'ON', DSC_EIN: 'ON', 2: 'ON', ANFAHRHILFE_AKTIV: 'ON', 4: 'TRACTION', TRAKTIONSMODUS_EIN: 'TRACTION', 1: 'OFF', DSC_AUS: 'OFF' };
const dscOf = (x) => DSC_MODES[x] || null;
const DSC_LOOK = {
    ON: { text: 'DSC ON', fg: '#e6edf3', bg: withAlpha('#ffffff', 0.08) },
    TRACTION: { text: 'TRACTION', fg: '#ffc24a', bg: withAlpha('#ffb000', 0.16) },
    OFF: { text: 'DSC OFF', fg: '#1a1200', bg: '#ff9f1a' },
};

mgu.run({
    async start(ctx) {
        const { ui, log } = ctx;
        const car = new Car(ctx, ['speed', 'gear', 'torque']);
        const scene = new CarPicture(W - 913 - 24, G.TOP, G);
        const t0 = Date.now();

        // DSC mode, as the DSC button's display shows it: FES statusDSCSwitchHMI.displayStatusDSC2
        // (someip-interfaces.json: DisplayStatusDSC2; the SDK may hand over the number or the name)
        let dsc = null;
        ctx.signals.watch('de.bmw.infotainment.drivingexcitement.FES', '1', {
            statusDSCSwitchHMI: (v) => { dsc = dscOf(v && v.displayStatusDSC2); },
        }, log).then((s) => log.info('signal DSC' + (s.error ? ' error: ' + s.error : ' subscribed')));

        /** What the screen shows: from the demo, or (to come) from the car. */
        function sample() {
            const d = car.data();
            if (d.demo) {
                const s = demoAt(Date.now() - t0);
                return { demo: true, scene: s.scene, engineNm: s.engineNm, gear: s.gear, speed: s.speed, front: s.front, dsc: s.dsc };
            }
            // live: the transfer case is not read yet, so no split; speed and gear are the car's.
            // In the emulator's Manual mode the "xDrive front" slider stands in for it (global.EMU_SIGNALS:
            // set by kit/tools/hu-stub.js only, never on the car)
            const emu = global.EMU_SIGNALS, front = emu && G.isNum(emu.xdFront) ? emu.xdFront / 100 : null;
            return { demo: false, scene: null, engineNm: G.isNum(d.torque) ? d.torque : null, gear: d.gear, speed: d.speed, front, dsc };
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
            const out = G.isNum(s.engineNm) && s.gear > 0 ? s.engineNm * RATIOS[s.gear - 1] : null;
            // Settings > Units: imperial shows lb-ft and mph
            const imp = ctx.settings.get('units') === 'imperial';
            const nm = (v) => (G.isNum(v) ? (imp ? Math.round(v * 0.737562) + ' lb-ft' : Math.round(v) + ' Nm') : '--');
            const rows = [
                ['Front axle', G.isNum(out) && G.isNum(view.front) ? nm(out * view.front) : '--'],
                ['Rear axle', G.isNum(out) && G.isNum(view.front) ? nm(out * (1 - view.front)) : '--'],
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
            const src = s.demo ? 'Demo drive: ' + s.scene : 'Transfer case not read yet: no split';
            cv.text(src, x, 494, 18, t.dim);
        }

        async function render() {
            const t = ctx.theme(), now = Date.now();
            const cv = ctx.canvas(W, H).clear(t.bg);
            const s = sample();
            // eased values: the split, whether torque flows at all, the front axle's light
            const on = G.isNum(s.engineNm) && s.engineNm > 15 && G.isNum(s.front) ? 1 : 0;
            const front = G.isNum(s.front) ? G.smooth('xd-front', on ? s.front : 0) : null;
            const view = { front: G.isNum(s.front) ? (on ? front : 0) : null };
            const f = G.isNum(front) ? front : 0;
            const known = G.isNum(front);
            const st = { rearOn: !!on, frontOn: !!on && f > 0.01, rear: known ? on * (1 - f) : null, front: known ? on * f : null, t: (now - t0) / 1000 };
            // light blue where torque flows: the rear whenever the engine drives, the front when the transfer case sends some forward
            scene.draw(cv, st);
            panel(cv, t, s, view);
            G.frame(cv, t, TABS, 0, [s.demo && { text: 'DEMO' }]);
            await ui.image('MAIN_GFX', cv);
        }

        ctx.loop('MAIN', 30, render);
        render().then(() => log.info('xDrive Live Data: first frame')).catch((e) => log.warn('first render: ' + (e && e.stack || e)));
    },
});
