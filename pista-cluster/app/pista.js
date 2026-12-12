'use strict';
/**
 * pista.js - the Pista screen on the instrument cluster (the 1920x720 "panel" target of cluster-render).
 *
 * Layers, all made ONCE and then only updated (no drop + make again while running, the Rosso lesson):
 *   z 0  base     1920x720 opaque picture: frames, unlit dial, labels, empty bars (assets/base_*.rgba.gz)
 *   z 1  dial     effect: the lit band up to the needle + the needle (dial_fs.js, one texture read a pixel)
 *   z 2  pictures that change: hub (gear, speed, mode, READY), CONSUMI values, G value, strip texts, bars, lamps
 *   z 3  G dot (moved with x/y), turn arrows (shown / hidden)
 * A picture is drawn again (on the CPU, glyph copies into a small buffer) only when what it shows changed.
 *
 * Safety:
 *   - the app's "Pista on the cluster" setting off = no layer at all (and every layer dropped at once);
 *   - no layer is made while the car is off / starting / switching off (VehicleCondition <= 5, 8, 12) and they are
 *     dropped at <= 5 and 12 (cluster-render's switch-off guard, as Redline and Cluster Themes);
 *   - nothing is written to the car; the Check Control messages are only logged (QR log).
 */
const Car = require('./kit/car');
const { ClusterRender } = require('./cluster_render_client');
const gfx = require('./gfx');
const DIAL_FS = require('./dial_fs');
const BASE_FS = require('./base_fs');
const etc2 = require('./etc2dec');
const path = require('path');

const APP_RENDER_ID = 'pista_cluster';
const FPS = 30;
const YELLOW = [1.0, 0.831, 0.0], HOT = [1.0, 0.102, 0.063], FLASH_OFF = [0.16, 0.02, 0.015];
const MODE_BLUE = '#1c8fe8';
const isNum = (v) => typeof v === 'number' && isFinite(v);

/* FES statusFESVehicleDynamicSwitchHMI.actualValueModeDrivingExperience: names or wire numbers -> the label shown */
const MODE_BY_NUM = { 1: 'SPORT', 2: 'SPORT+', 3: 'SPORT INDIVIDUAL', 4: 'COMFORT', 5: 'COMFORT+', 6: 'COMFORT INDIVIDUAL',
    7: 'ECO PRO', 8: 'ECO PRO+', 9: 'ECO PRO INDIVIDUAL', 10: 'ADAPTIVE' };
const MODE_BY_NAME = { SPORT_DYNAMIC: 1, SPORT_EXPERT: 2, SPORT_INDIVIDUAL: 3, COMFORT: 4, COMFORT_PLUS: 5, COMFORT_INDIVIDUAL: 6,
    ECO_PRO_EFFICIENT: 7, ECO_PRO_PLUS: 8, ECO_PRO_INDIVIDUAL: 9, ADAPTIVE: 10 };
function modeLabel(raw) {
    const n = typeof raw === 'number' ? raw : MODE_BY_NAME[String(raw).trim().toUpperCase().replace(/^PHEV_/, '')];
    return MODE_BY_NUM[n] || null;
}
const PROGRAMS = { S_MINUS_PROGRAMM: 'S', M_MINUS_PROGRAMM: 'M', 1: 'S', 2: 'M' };
/* An enum value as its wire number, from the number or its name (table: name -> number). */
const enumNum = (v, table) => (typeof v === 'number' ? v : table[String(v)]);
const E = {
    autoLed: { LED_AUS: 0, LED_EIN: 1, AUTOHOLD_NICHT_VERBAUT: 2, SIGNAL_UNBEFUELLT: 3 },
    park: { PARKBREMSE_MECHANISCH_NICHT_FESTGESTELLT: 0, PARKBREMSE_MECHANISCH_FESTGESTELLT: 1, PARKBREMSE_IM_STELLVORGANG_LOESEN: 2,
        PARKBREMSE_IM_STELLVORGANG_FESTSTELLEN: 4, FUNKTIONSSCHNITTSTELLE_IST_NICHT_VERFUEGBAR: 13, FUNKTION_MELDET_FEHLER: 14, SIGNAL_UNBEFUELLT: 15 },
    belt: { SCHALTER_GURTSCHLOSS_NICHT_GESTECKT: 0, SCHALTER_GURTSCHLOSS_GESTECKT: 1, SCHALTER_GURTSCHLOSS_NICHT_VERBAUT: 2, SIGNAL_UNGUELTIG: 3 },
    dsc: { DSC_EIN: 0, DSC_AUS: 1, ANFAHRHILFE_AKTIV: 2, TRAKTIONSMODUS_EIN: 4, RESERVIERT_NICHT_VERFUEGBAR: 13, RESERVIERT_FEHLER: 14, SIGNAL_UNGUELTIG: 15 },
    turn: { BLINKEN_AUS: 0, TIPP_BLINKEN_LINKS_EIN: 1, TIPP_BLINKEN_RECHTS_EIN: 2, DAUER_BLINKEN_LINKS_EIN: 3, DAUER_BLINKEN_RECHTS_EIN: 4, BEIDSEITIGES_BLINKEN_EIN: 8 },
};
/* lamp groups: one picture each (left column, right column, bottom) */
const LAMP_GROUPS = { left: ['brake', 'tpms', 'abs', 'dsc'], right: ['autoh', 'park', 'steer'], bottom: ['belt', 'airbag'] };

class Pista {
    constructor(ctx, demoOverride) {
        this.ctx = ctx; this.log = ctx.log; this.s = ctx.settings;
        this.A = gfx.assets(path.join(__dirname, 'assets'));
        this.T = new gfx.Text(this.A);
        this.sprites = {};
        const sm = this.A.json('sprites.json.gz');
        Object.keys(sm).forEach((k) => { const b = sm[k]; this.sprites[k] = { x: b[0], y: b[1], w: b[2], h: b[3], px: this.A.raw('spr_' + k + '.rgba.gz') }; });
        this.st = { mode: null, program: null, fuelL: null, rangeKm: null, ext: null, cNow: null, cAvg: null, turn: 0,
            lamps: { autoh: false, park: false, parkBlink: false, belt: false, dsc: false, airbag: false, brake: false, abs: false, steer: false, tpms: false } };
        this.L = null;            // the layers made: { base, dial, lit, hub, ... } refs
        this.keys = {};           // what each picture shows now (redrawn only when it changes)
        this.frame = 0;
        this.ccSeen = 0;
        this.ccLines = [];        // the Check Control messages seen, for the plain QR export (Settings: CC log as QR)
        this.car = new Car(ctx, ['rpm', 'speed', 'accel', 'temps', 'gear', 'condition'], this._declared(ctx, this._extra()));
        this.cr = null;
        this.timer = null;
        this.status = 'off';
    }

    /** Only the interfaces and fields app.json declares (0.2.1 left out the ones not yet proven on the car's installer). */
    _declared(ctx, extra) {
        const sig = (ctx.spec && ctx.spec.signals) || {}, out = {};
        Object.keys(extra).forEach((i) => {
            if (!sig[i]) return;
            Object.keys(extra[i]).forEach((f) => { if (sig[i][f]) (out[i] = out[i] || {})[f] = extra[i][f]; });
        });
        return out;
    }

    _extra() {
        const st = this.st, log = this.log;
        const cc = (src) => (v) => {            // the Check Control messages, logged for the CC-id -> lamp table (QR log)
            if (this.ccSeen >= 400) return;
            this.ccSeen++;
            const line = 'CC ' + src + ' ' + JSON.stringify(v).slice(0, 300);
            log.info(line);
            const t = new Date();
            this.ccLines.push(String(t.getHours()).padStart(2, '0') + ':' + String(t.getMinutes()).padStart(2, '0') + ':'
                + String(t.getSeconds()).padStart(2, '0') + ' ' + line.slice(3));
        };
        return {
            'de.bmw.infotainment.drivingexcitement.FES': {
                statusFESVehicleDynamicSwitchHMI: (v) => {
                    const raw = v && v.actualValueModeDrivingExperience, m = modeLabel(raw);
                    if (!m && raw !== undefined) log.info('drive mode not known: ' + JSON.stringify(raw));
                    if (m) st.mode = m;
                },
                statusDSCSwitchHMI: (v) => { const n = enumNum(v && v.displayStatusDSC2, E.dsc); st.lamps.dsc = n === 1 || n === 4; },
            },
            'de.bmw.infotainment.misc.MDrive': {
                dataDisplayGearbox: (v) => { st.program = PROGRAMS[v && v.displayProgramGearbox] || null; },
            },
            'de.bmw.infotainment.KombiIF': {
                statusRangeTankStatus: (v) => {
                    const f = v && v.fluidLevelFuelTank, r = v && v.range;
                    st.fuelL = isNum(f) && f >= 0 && f < 255 ? f : null;
                    st.rangeKm = isNum(r) && r >= 0 && r < 4095 ? r : null;
                },
                standardCCMessage: cc('std'), extendedCCMessage: cc('ext'), statusActiveCCMessage: cc('active'),
            },
            'de.bmw.infotainment.KombiInterface_2': { newCCMessage: cc('new'), ccList: cc('list') },
            'de.bmw.infotainment.checkcontrol.CheckControlMaster': { basicList: cc('basic') },
            'de.bmw.infrastructure.EnvironmentalInformation': {
                ExteriorTemperature: (v) => { const t = v && v.temperatureExterior; st.ext = isNum(t) && t !== 255 ? t * 0.5 - 40 : null; },
            },
            'de.bmw.infotainment.resetlogic.ResetLogic': {
                currentConsumption: (v) => { st.cNow = this._cons(v, 'now'); },
                averageConsumption: (v) => { st.cAvg = this._cons(v, 'avg'); },
            },
            'de.bmw.body.Light': {
                StatusFunctionsIndicators: (v) => { const n = enumNum(v && v.controlIndicateDirection, E.turn); st.turn = isNum(n) ? n : 0; },
            },
            'de.bmw.chassis.VehicleStabilizationManagement': {
                StandStillFunction: (v) => {
                    const led = enumNum(v && v.dummy1, E.autoLed), pb = enumNum(v && v.statusParkingBrake, E.park);
                    st.lamps.autoh = led === 1;
                    st.lamps.park = pb === 1 || pb === 2 || pb === 4 || pb === 14;
                    st.lamps.parkBlink = pb === 2 || pb === 4;
                },
            },
            'de.bmw.infotainment.vehicle.CDS2': {
                statusBeltContacts2: (v) => { st.lamps.belt = enumNum(v && v.statusBeltBuckleSwitchDR, E.belt) === 0; },
            },
            'de.bmw.dass.configurations.AirbagConfiguration': {
                statusSuppressionAirbag: (v) => { st.lamps.airbag = (v && v.statusSuppressionAirbagPassenger) === 170; },
            },
        };
    }

    /** ResetLogic consumption: digit and scale, l/100 km. The scale's meaning isn't confirmed on a car: logged. */
    _cons(v, which) {
        const d = v && v.consumptionCombustionCurrentDigit, sc = v && v.consumptionCombustionCurrentScale;
        if (!this.consLogged) this.consLogged = {};
        if ((this.consLogged[which] || 0) < 8) { this.consLogged[which] = (this.consLogged[which] || 0) + 1; this.log.info('consumption ' + which + ' raw ' + JSON.stringify(v)); }
        if (!isNum(d) || d >= 65535) return null;
        const x = isNum(sc) && sc > 0 && sc < 6 ? d / Math.pow(10, sc) : d / 10;
        return x >= 0 && x < 100 ? x : null;
    }

    // ---- settings
    variant() {
        const cam = this.s.get('camera') === 'on' ? 'c' : 'a', eng = this.s.get('engine') === 'diesel' ? 'd' : 'p';
        return { cam, eng, imp: this.s.get('units') === 'imperial' };
    }
    enabled() { return this.s.get('enabled') === true || this.s.get('enabled') === 'on'; }

    start() {
        this.s.onChange((k) => this._setting(k));
        this.timer = setInterval(() => this._tick(), Math.round(1000 / FPS));
        this.log.info('Pista Cluster started; on the cluster: ' + (this.enabled() ? 'yes' : 'no'));
        this._apply();
    }
    stop() { clearInterval(this.timer); this.timer = null; this._close('app stopping'); }

    _setting(k) {
        if (['enabled', 'camera', 'engine', 'units'].indexOf(k) >= 0) { this._close('setting ' + k); this._apply(); }
        else this.keys = {};
    }
    /** Connect (or not) as the setting and the car say. */
    _apply() {
        if (!this.enabled()) { this.status = 'off (setting)'; return; }
        if (!this.cr) this._open();
    }
    _open() {
        const cr = this.cr = new ClusterRender(APP_RENDER_ID);
        this.status = 'connecting';
        cr.on('ready', () => { if (this.cr !== cr) return; this.log.info('cluster-render ready'); this.status = 'connected'; if (!this.L) this._build(); });
        cr.on('disconnected', () => { if (this.cr === cr) { this.status = 'disconnected'; this.log.info('cluster-render disconnected'); } });
        cr.on('layer', (ref, state, reason) => { if (this.cr === cr && (state !== 'shown' || this.frame < 300)) this.log.info('layer ' + ref + ' ' + state + (reason ? ' ' + reason : '')); });
        cr.on('target', (name, state, holder, reason) => { if (this.cr === cr) this.log.info('target ' + name + ' ' + state + (holder ? ' held by ' + holder : '') + (reason ? ' ' + reason : '')); });
        cr.on('budget', (cap, max, reason) => { if (this.cr === cr) this.log.info('budget ' + cap + '/' + max + ' kb/s ' + (reason || '')); });
        cr.on('refused', (op, ref, reason, line) => {
            if (this.cr !== cr) return;
            this.log.warn('refused ' + op + ' ' + ref + ' ' + reason + ' ' + (line || ''));
            // a cluster-render without ETC2 textures: once, the same pictures decoded to RGBA (0.1.0's way, more memory)
            const L = this.L;
            if (L && !this.rgbaOnly && [L.baseTex, L.lit, L.base, L.dial].indexOf(ref) >= 0) {
                this.rgbaOnly = true;
                this.log.warn('ETC2 textures refused: drawing them as RGBA pictures');
                this._dropAll();
            }
        });
        cr.connect();
    }
    _close(why) {
        if (this.cr) { this.log.info('cluster layers off: ' + why); try { this.cr.close(); } catch (e) { /* closing */ } }
        this.cr = null; this.L = null; this.keys = {};
        if (this.status !== 'off (setting)') this.status = 'off';
    }

    _hold() { const c = this.car.data().condition; return isNum(c) && (c <= 5 || c === 8 || c === 12); }
    _drop() { const c = this.car.data().condition; return isNum(c) && (c <= 5 || c === 12); }

    /** Every layer away (the ETC2 fallback only); the next tick builds them again. */
    _dropAll() {
        const cr = this.cr, L = this.L || {};
        Object.keys(L).forEach((k) => { try { cr.drop(L[k]); } catch (e) { /* gone */ } });
        Object.keys(this.pics || {}).forEach((k) => { try { cr.drop(this.pics[k].ref); } catch (e) { /* gone */ } });
        this.L = null; this.pics = {}; this.keys = {};
    }

    /** A whole texture's upload; the client refuses a compressed one whose length isn't the texture's exactly. */
    _up(ref, px, name) { if (!this.cr.pixels(ref, null, px)) this.log.warn('texture refused by the client: ' + name + ' (' + px.length + ' bytes)'); }

    // ---- the layers, made once
    _build() {
        const cr = this.cr, v = this.variant(), A = this.A;
        if (this._hold()) { this.status = 'waiting for the car (vehicle state ' + this.car.data().condition + ')'; return; }
        const lay = this.lay = A.json('layout_' + v.cam + v.eng + '.json.gz');
        const P = { target: 'panel', klass: 'content' };
        const L = this.L = {};
        try {
            const [dx, dy] = lay.dial.box, [dw, dh] = lay.dial.tex;
            const baseName = 'base_' + v.cam + v.eng + (v.imp ? 'i' : 'm') + '.etc2.gz', litName = 'lit_' + v.cam + v.eng + '.etc2.gz';
            if (!this.rgbaOnly) {
                // the background: an ETC2 RGB texture (0.7 MB on the KOMBI's GPU) drawn by a one-read effect, opaque
                L.baseTex = cr.asset({ target: 'panel', format: 'etc2rgb', w: 1920, h: 720, sampling: 'nearest' });
                this._up(L.baseTex, A.raw(baseName), 'base');
                L.base = cr.effect(Object.assign({ z: 0, x: 0, y: 0, w: 1920, h: 720, fs: BASE_FS }, P));
                cr.bind(L.base, 'u_base', L.baseTex);
                // the rev counter: the lit dial as ETC2 RGBA (its box padded to a multiple of 4 px: lay.dial.tex)
                L.lit = cr.asset({ target: 'panel', format: 'etc2rgba', w: dw, h: dh, sampling: 'nearest' });
                this._up(L.lit, A.raw(litName), 'lit');
            } else {
                L.base = cr.image(Object.assign({ z: 0, x: 0, y: 0, w: 1920, h: 720, iw: 1920, ih: 720 }, P));
                this._up(L.base, etc2.decode(A.raw(baseName), 1920, 720, 'etc2rgb'), 'base rgba');
                L.lit = cr.asset({ target: 'panel', format: 'rgba8', w: dw, h: dh, sampling: 'nearest' });
                this._up(L.lit, etc2.decode(A.raw(litName), dw, dh, 'etc2rgba'), 'lit rgba');
            }
            L.dial = cr.effect(Object.assign({ z: 1, x: dx, y: dy, w: dw, h: dh, fs: DIAL_FS }, P));
            cr.bind(L.dial, 'u_lit', L.lit);
            cr.uniform(L.dial, 'u_size', [dw, dh]);
            cr.uniform(L.dial, 'u_c', [lay.dial.cx - dx, lay.dial.cy - dy]);
            cr.uniform(L.dial, 'u_r', [lay.dial.rIn, lay.dial.rOut]);
            this.pics = {};
            const pic = (name, box, z) => {
                const x = Math.max(0, Math.round(box[0])), y = Math.max(0, Math.round(box[1]));
                const w = Math.min(1920 - x, Math.round(box[2])), h = Math.min(720 - y, Math.round(box[3]));
                const img = gfx.image(w, h); img.x = x; img.y = y;
                img.ref = cr.image(Object.assign({ z: z || 2, x, y, w, h, iw: w, ih: h }, P));
                cr.pixels(img.ref, null, img.px);
                this.pics[name] = img;
            };
            pic('hub', lay.hub.box); pic('cons', lay.cons.box); pic('gval', lay.gval.box);
            pic('range', lay.strip.rangeBox); pic('clock', lay.strip.clockBox); pic('ext', lay.strip.extBox);
            pic('fuel', [lay.strip.fuel[0] - 4, lay.strip.fuel[1] - 6, lay.strip.bw + 8, 22]);
            pic('cool', [lay.strip.cool[0] - 4, lay.strip.cool[1] - 6, lay.strip.bw + 8, 22]);
            Object.keys(LAMP_GROUPS).forEach((g) => {
                const bs = LAMP_GROUPS[g].map((k) => this.sprites['lamp_' + k]);
                const x0 = Math.min.apply(null, bs.map((b) => b.x)), y0 = Math.min.apply(null, bs.map((b) => b.y));
                const x1 = Math.max.apply(null, bs.map((b) => b.x + b.w)), y1 = Math.max.apply(null, bs.map((b) => b.y + b.h));
                pic('lamps_' + g, [x0, y0, x1 - x0, y1 - y0]);
            });
            const spr = (name, z) => {
                const s = this.sprites[name];
                const ref = cr.image(Object.assign({ z, x: s.x, y: s.y, w: s.w, h: s.h, iw: s.w, ih: s.h, visible: false }, P));
                cr.pixels(ref, null, s.px);
                return ref;
            };
            L.gdot = spr('gdot', 3); cr.set(L.gdot, { visible: true });
            L.turnL = spr('turn_l', 3); L.turnR = spr('turn_r', 3);
            this.vis = { turnL: false, turnR: false };
            this.keys = {};
            this.status = 'on the cluster';
            this.log.info('layers made: ' + Object.keys(L).length + ' + ' + Object.keys(this.pics).length + ' pictures (' + v.cam + v.eng + (v.imp ? 'i' : 'm') + ')');
        } catch (e) {
            this.log.error('layers: ' + (e && e.stack || e));
            this._close('layer error');
            this.status = 'error: ' + (e && e.message || e);
        }
    }

    // ---- 30 times a second: uniforms always cheap, pictures only on change
    _tick() {
        this.frame++;
        if (!this.cr) return;
        if (this.L && this._drop()) { this._close('the car is switching off'); this._apply(); return; }
        if (!this.L) { if (this.cr.ready && !this._hold()) this._build(); return; }
        try {
            const d = this.car.data();
            this._dial(d);
            if (this.frame % 3 === 0) this._pictures(d);
            this._gdot(d);
            this._turn();
        } catch (e) { if (!this.tickErr) { this.tickErr = true; this.log.error('tick: ' + (e && e.stack || e)); } }
    }

    _angOf(rpm) { const D = this.lay.dial; return D.a0 + D.sweep * Math.min(1, Math.max(0, rpm / (D.max * 1000))); }
    _dial(d) {
        const cr = this.cr, L = this.L, D = this.lay.dial;
        const rpm = isNum(d.rpm) ? d.rpm : 0, rad = Math.PI / 180;
        const ba0 = D.a0 - 11, red0 = D.red0;
        const span = rpm > 0 ? Math.min(this._angOf(rpm), this._angOf(red0)) - ba0 : -1;
        const needle = this._angOf(rpm);
        const flashing = rpm >= red0, on = (this.frame % 6) < 3;
        const tint = flashing ? (on ? HOT.concat(1) : FLASH_OFF.concat(1)) : rpm >= red0 - 200 ? HOT.concat(1) : rpm >= red0 - 500 ? YELLOW.concat(1) : [0, 0, 0, 0];
        const key = Math.round(needle * 10) + '|' + tint.join(',');
        if (key === this.keys.dial) return;
        this.keys.dial = key;
        cr.uniform(L.dial, 'u_a', [ba0 * rad, span < 0 ? -1 : span * rad, needle * rad]);
        cr.uniform(L.dial, 'u_tint', tint);
        cr.uniform(L.dial, 'u_needle', [1]);
    }

    /** Redraw a picture when its key changes, and send it. */
    _pic(name, key, paint) {
        if (this.keys[name] === key) return;
        this.keys[name] = key;
        const img = this.pics[name];
        gfx.clear(img);
        paint(img, (font, str, ax, ay, align, color) => this.T.draw(img, font, str, ax - img.x, ay - img.y, align, color));
        this.cr.pixels(img.ref, null, img.px);
    }

    _units() {
        const imp = this.variant().imp;
        return {
            imp, spd: (v) => (imp ? v / 1.609344 : v), dist: (v) => (imp ? v / 1.609344 : v), distU: imp ? 'mi' : 'km',
            temp: (v) => (imp ? v * 9 / 5 + 32 : v), tempU: imp ? '°F' : '°C',
            cons: (v) => (imp ? (v > 0.05 ? 282.481 / v : 0) : v), consU: imp ? 'mpg' : 'l/100km',
        };
    }

    _pictures(d) {
        const st = this.st, lay = this.lay, U = this._units(), demo = !!d.demo;
        const rpm = isNum(d.rpm) ? d.rpm : 0;
        // hub: gear (programme letter small, number big), speed, drive mode, READY
        let num, letter = '';
        if (d.stage === 'P' || d.stage === 'R' || d.stage === 'N') num = d.stage;
        else if (isNum(d.gear) && d.gear > 0) { num = String(d.gear); letter = st.program || 'D'; }
        else if (d.gear === -1) num = 'R';
        else num = d.stage === 'D' ? 'D' : 'N';
        if (num === 'D') { num = ''; letter = 'D'; }
        const spd = isNum(d.speed) ? Math.round(U.spd(d.speed)) : 0;
        const mode = st.mode || (demo ? 'SPORT' : '');
        const ready = rpm < 50;
        const H = lay.hub;
        this._pic('hub', [num, letter, spd, mode, ready].join('|'), (img, txt) => {
            txt('gear', num, H.gear[0] + (letter && num ? 26 : 0), H.gear[1], 'center', num === 'R' ? '#ff3b30' : '#ffffff');
            if (letter) txt('gl', letter, num ? H.gearL[0] : H.gear[0], num ? H.gearL[1] : H.gear[1], 'center', '#d9dbde');
            txt('speed', String(spd), H.speed[0], H.speed[1], 'center', '#ffffff');
            const col = /^SPORT/.test(mode) ? '#ff2a1f' : /^ECO/.test(mode) ? MODE_BLUE : '#ffffff';
            const m = mode.match(/^(.*?)\s+(INDIVIDUAL)$/);
            if (m) { txt('mode', m[1], H.mode1[0], H.mode1[1], 'center', col); txt('mode2', m[2], H.mode2[0], H.mode2[1], 'center', col); }
            else if (mode) txt('mode', mode, H.mode[0], H.mode[1], 'center', col);
            if (ready) txt('ready', 'READY', H.ready[0], H.ready[1], 'center', '#ffffff');
        });
        // CONSUMI values (labels are in the base)
        const f1 = (v) => v.toFixed(1).replace('.', ',');
        const cf = (v) => (!isNum(v) ? '--' : U.imp ? (v > 0.05 ? String(Math.round(U.cons(v))) : '--') : (v > 0.05 ? f1(v) : '0,0'));
        const cNow = demo ? Math.max(0, 3 + rpm / 400) : st.cNow, cAvg = demo ? 7.4 : st.cAvg;
        const range = demo ? 412 : st.rangeKm;
        const rStr = isNum(range) ? String(Math.min(9999, Math.round(U.dist(range)))) : '--';
        const C = lay.cons;
        this._pic('cons', [cf(cNow), cf(cAvg), rStr, U.imp].join('|'), (img, txt) => {
            [[cf(cNow), U.consU], [cf(cAvg), U.consU], [rStr, U.distU]].forEach(([val, unit], i) => {
                const w = txt('val', val, C.x, C.rows[i], 'left', '#ffffff');
                txt('unit', unit, C.x + w + 12, C.rows[i] + 4, 'left', '#c9ccd0');
            });
        });
        // G value
        const g = this._g(d), gStr = Math.hypot(g[0], g[1]).toFixed(2);
        this._pic('gval', gStr, (img, txt) => txt('g', gStr, lay.gval.at[0], lay.gval.at[1], 'center', '#ffffff'));
        // strip: range, clock, outside temperature, fuel and coolant bars
        const S = lay.strip;
        this._pic('range', rStr + U.distU, (img, txt) => txt('strip', rStr + ' ' + U.distU, S.range[0], S.range[1], 'left', '#ffffff'));
        const now = new Date(), h = now.getHours(), mi = String(now.getMinutes()).padStart(2, '0'), h24 = this.s.get('clock24') !== false;
        const tt = h24 ? String(h).padStart(2, '0') + ':' + mi : ((h + 11) % 12 + 1) + ':' + mi;
        this._pic('clock', tt + h24, (img, txt) => {
            const w = txt('clock', tt, S.clock[0], S.clock[1], 'center', '#ffffff');
            if (!h24) txt('ampm', h < 12 ? 'AM' : 'PM', S.clock[0] + w / 2 + 22, S.clock[1] + 4, 'center', '#c9ccd0');
        });
        const ext = demo ? 7.5 : st.ext;
        const es = isNum(ext) ? ((U.temp(ext) > 0 ? '+' : '') + U.temp(ext).toFixed(1).replace('.', ',') + ' ' + U.tempU) : '--';
        this._pic('ext', es, (img, txt) => txt('strip', es, S.ext[0], S.ext[1], 'right', '#ffffff'));
        const tank = Number(this.s.get('tankLitres')) || 68;
        const fuel = demo ? 0.62 : (isNum(st.fuelL) ? st.fuelL / tank : null);
        this._bar('fuel', fuel, true);
        const cool = isNum(d.coolant) ? (d.coolant - 50) / 80 : null;
        this._bar('cool', cool, false);
        // lamps (ours, under BMW's own; off = nothing drawn)
        const lp = Object.assign({}, st.lamps);
        if (lp.parkBlink) lp.park = (this.frame % 30) < 15;
        Object.keys(LAMP_GROUPS).forEach((gname) => {
            const on = LAMP_GROUPS[gname].filter((k) => lp[k]);
            this._pic('lamps_' + gname, on.join(','), (img) => on.forEach((k) => {
                const s = this.sprites['lamp_' + k];
                gfx.blit(img, s, s.x - img.x, s.y - img.y);
            }));
        });
    }

    /** A strip bar: the fill and the marker over the empty bar of the base (outline kept: 1 px inside). */
    _bar(name, frac, redLeft) {
        const f = isNum(frac) ? Math.max(0, Math.min(1, frac)) : null;
        this._pic(name, f === null ? 'none' : String(Math.round(f * 440)), (img) => {
            if (f === null) return;
            const bw = img.w - 8, fw = f * bw, low = redLeft ? f < 0.15 : f > 0.85;
            for (let r = 1; r < 9; r++) {
                const t = r / 9, c = low ? [255, 42, 31] : [Math.round(255 - 71 * t), Math.round(255 - 67 * t), Math.round(255 - 63 * t)];
                gfx.rect(img, 4, 6 + r, fw, 1, c);
            }
            gfx.rect(img, 4 + fw - 1.5, 2, 3, 18, [255, 255, 255]);
        });
    }

    /** Lateral and longitudinal g (car.js gives g), the G-meter's x (right +) and y (accelerating +). Signs to check on the car. */
    _g(d) {
        return [isNum(d.gLat) ? d.gLat : 0, isNum(d.gLong) ? d.gLong : 0];
    }
    _gdot(d) {
        const gm = this.lay.gm, s = this.sprites.gdot, g = this._g(d), k = gm.r / gm.max;
        const c = (v) => Math.max(-gm.max, Math.min(gm.max, v));
        const x = Math.round(s.x + c(g[0]) * k), y = Math.round(s.y - c(g[1]) * k), key = x + ',' + y;
        if (key === this.keys.gdot) return;
        this.keys.gdot = key;
        this.cr.set(this.L.gdot, { x, y });
    }
    _turn() {
        const t = this.st.turn, lit = (this.frame % 20) < 10;   // ~1.5 Hz on the cluster's 30 fps
        const l = (t === 1 || t === 3 || t === 8) && lit, r = (t === 2 || t === 4 || t === 8) && lit;
        if (l !== this.vis.turnL) { this.vis.turnL = l; this.cr.set(this.L.turnL, { visible: l }); }
        if (r !== this.vis.turnR) { this.vis.turnR = r; this.cr.set(this.L.turnR, { visible: r }); }
    }

    statusText() { return this.status; }
}

module.exports = Pista;
