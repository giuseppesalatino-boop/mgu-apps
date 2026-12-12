'use strict';
/**
 * pista.js - the Pista screen on the instrument cluster (the 1920x720 "panel" target of cluster-render).
 *
 * 0.3: no picture is sent while driving. Everything that changes is drawn by the service from what was sent once:
 *   z 0  base      effect over an ETC2 RGB texture: frames, unlit dial, empty bars (base_fs.js)
 *   z 1  dial      effect: the lit band (ETC2 RGBA texture) up to the needle + the needle (dial_fs.js)
 *   z 1  pages     one effect a BC page over its ETC2 RGBA texture (labels, symbols, scales); shown / hidden
 *   z 2  bars      effects: fill + marker from one uniform (bar_fs.js), fuel, coolant and the MOTORE bars
 *   z 3  texts     cluster-render text layers over one glyph atlas (r8): only the string is sent when it changes
 *   z 4  sprites   G dot (moved with x/y), turn arrows and lamps (shown / hidden), uploaded once
 * Layers are made once; while running they are only updated (no drop + make again, the Rosso lesson).
 *
 * Safety:
 *   - the app's "Pista on the cluster" setting off = no layer at all (and every layer dropped at once);
 *   - no layer is made while the car is off / starting / switching off (VehicleCondition <= 5, 8, 12) and they are
 *     dropped at <= 5 and 12 (cluster-render's switch-off guard, as Redline and Cluster Themes);
 *   - nothing is written to the car.
 * Node 8 (the head unit's): no BigInt, no ?. / ??, no catch without a binding.
 */
const Car = require('./kit/car');
const { ClusterRender } = require('./cluster_render_client');
const gfx = require('./gfx');
const DIAL_FS = require('./dial_fs');
const BASE_FS = require('./base_fs');
const TEX_FS = require('./tex_fs');
const BAR_FS = require('./bar_fs');
const etc2 = require('./etc2dec');
const path = require('path');

const APP_RENDER_ID = 'pista_cluster';
const FPS = 30;
const YELLOW = [1.0, 0.831, 0.0], HOT = [1.0, 0.102, 0.063], FLASH_OFF = [0.16, 0.02, 0.015];
const MODE_BLUE = '#1c8fe8';
const PAGES = ['cons', 'motor', 'tyres'];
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
/* our lamps and the signal each needs (a lamp's layer is made only when app.json declares its signal) */
const LAMP_SIGNAL = {
    dsc: ['de.bmw.infotainment.drivingexcitement.FES', 'statusDSCSwitchHMI'],
    belt: ['de.bmw.infotainment.vehicle.CDS2', 'statusBeltContacts2'],
    autoh: ['de.bmw.chassis.VehicleStabilizationManagement', 'StandStillFunction'],
    park: ['de.bmw.chassis.VehicleStabilizationManagement', 'StandStillFunction'],
    airbag: ['de.bmw.dass.configurations.AirbagConfiguration', 'statusSuppressionAirbag'],
};
const hexRgb = (h) => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255];

class Pista {
    constructor(ctx) {
        this.ctx = ctx; this.log = ctx.log; this.s = ctx.settings;
        this.A = gfx.assets(path.join(__dirname, 'assets'));
        this.fonts = this.A.json('fonts.json.gz');
        this.sprites = {};
        const sm = this.A.json('sprites.json.gz');
        Object.keys(sm).forEach((k) => { const b = sm[k]; this.sprites[k] = { x: b[0], y: b[1], w: b[2], h: b[3], px: this.A.raw('spr_' + k + '.rgba.gz') }; });
        this.st = { mode: null, program: null, fuelL: null, rangeKm: null, ext: null, cNow: null, cAvg: null, turn: 0,
            boost: null, tyres: [[null, null], [null, null], [null, null], [null, null]],
            lamps: { autoh: false, park: false, parkBlink: false, belt: false, dsc: false, airbag: false } };
        this.page = 0;            // the BC page shown on the right (PAGES), the steering wheel's BC button turns it
        this.L = null;            // the layers made
        this.keys = {};           // what each text / bar / uniform shows now (sent only when it changes)
        this.frame = 0;
        this.ccLines = [];        // Check Control messages (their signals are off since 0.2.1; the QR button stays)
        this.diag = [];           // the short log for the QR: cluster-render's answers, warnings, errors
        this.car = new Car(ctx, ['rpm', 'speed', 'accel', 'temps', 'gear', 'condition'], this._declared(ctx, this._extra()));
        this.cr = null;
        this.timer = null;
        this.status = 'off';
    }

    /** A line for the short QR log (and the app's log). */
    _d(level, msg) {
        const t = new Date(), hh = (n) => String(n).padStart(2, '0');
        if (this.diag.length >= 60) this.diag.splice(10, 1);       // keep the first 10 (start) and the latest
        this.diag.push(hh(t.getHours()) + ':' + hh(t.getMinutes()) + ':' + hh(t.getSeconds()) + ' ' + msg);
        if (level === 'warn') this.log.warn(msg); else if (level === 'error') this.log.error(msg); else this.log.info(msg);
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
    _has(iface, field) { const s = (this.ctx.spec && this.ctx.spec.signals) || {}; return !!(s[iface] && s[iface][field]); }

    _extra() {
        const st = this.st, log = this.log;
        const cc = (src) => (v) => {            // the Check Control messages, logged for the CC-id -> lamp table (QR log)
            if (this.ccLines.length >= 400) return;
            const line = 'CC ' + src + ' ' + JSON.stringify(v).slice(0, 300);
            log.info(line);
            const t = new Date();
            this.ccLines.push(String(t.getHours()).padStart(2, '0') + ':' + String(t.getMinutes()).padStart(2, '0') + ':'
                + String(t.getSeconds()).padStart(2, '0') + ' ' + line.slice(3));
        };
        const tyre = (k) => (v) => {             // TPMS: pressure 0.1 x raw in the car's unit (bar or psi), temperature raw - 40
            ['FL', 'FR', 'RL', 'RR'].forEach((c, i) => {
                const raw = v && v[(k === 'p' ? 'actualValuePressureTyre' : 'actualValueTemperatureTyre') + c + 'H'];
                if (k === 'p') {
                    let b = isNum(raw) && raw > 0 && raw < 65532 ? raw / 10 : null;
                    if (b !== null && b > 10) b = b / 14.5038;
                    st.tyres[i][0] = b !== null && b > 0.3 && b < 6 ? b : null;
                } else st.tyres[i][1] = isNum(raw) && raw >= 0 && raw < 255 ? raw - 40 : null;
            });
        };
        return {
            'de.bmw.infotainment.drivingexcitement.FES': {
                statusFESVehicleDynamicSwitchHMI: (v) => {
                    const raw = v && v.actualValueModeDrivingExperience, m = modeLabel(raw);
                    if (!m && raw !== undefined) log.info('drive mode not known: ' + JSON.stringify(raw));
                    if (m) st.mode = m;
                },
                statusDSCSwitchHMI: (v) => { const n = enumNum(v && v.displayStatusDSC2, E.dsc); st.lamps.dsc = n === 1 || n === 4; },
                // boost: x 0.01 bar, 255 = none (Cluster Themes / Cockpit+ on this car)
                statusSwitchDriveDynamicSport2: (v) => { const r = v && v.displayBoostPressure; st.boost = isNum(r) && r !== 255 ? r * 0.01 : null; },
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
                // the BC button: statusActivationInstrumentPackBC changes on every press (Cockpit+'s reading)
                statusKombiSelection: (v) => {
                    const c = v && v.statusActivationInstrumentPackBC;
                    if (!isNum(c) || c >= 2147483647) return;
                    if (this.bcBase === undefined) { this.bcBase = c; return; }
                    if (c !== this.bcBase) { this.bcBase = c; this.page = (this.page + 1) % PAGES.length; }
                },
                // average consumption of the car's own trip computer (x 0.1 in the BC's unit; Cockpit+'s reading)
                statusBordcomputerAverage: (v) => {
                    const a = v && v.consumptionAverage1BC1, b = v && v.consumptionAverage2BC2;
                    const raw = isNum(a) && a > 0 && a < 4095 ? a : isNum(b) && b > 0 && b < 4095 ? b : null;
                    const u = v && v.statusUnitOfMeasurementConsumptionBC, us = String(u || '').toUpperCase(), x = raw === null ? null : raw * 0.1;
                    st.cAvg = x === null || u === 7 ? null : u === 3 || /MPG_?_?US/.test(us) ? 235.214583 / x
                        : u === 2 || /MPG_?_?UK/.test(us) ? 282.480936 / x : u === 4 || /KM_?_?S_?_?L/.test(us) ? 100 / x : x;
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
            'de.bmw.infotainment.vehicle.TPMS': { statusTyrePressure: tyre('p'), statusTyreTemperature: tyre('t') },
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
    gamma() { return this.s.get('colorFix') === 'on' ? 2.2 : 1; }

    start() {
        this.s.onChange((k) => this._setting(k));
        this.timer = setInterval(() => this._tick(), Math.round(1000 / FPS));
        this._d('info', 'Pista Cluster ' + ((this.ctx.spec && this.ctx.spec.version) || '') + ' started; on the cluster: ' + (this.enabled() ? 'yes' : 'no')
            + '; texture ' + (this.s.get('texture') || 'etc2') + ', colour fix ' + (this.s.get('colorFix') || 'off'));
        this._apply();
    }
    stop() { clearInterval(this.timer); this.timer = null; this._close('app stopping'); }

    _setting(k) {
        if (['enabled', 'camera', 'engine', 'units', 'texture', 'colorFix', 'clock24'].indexOf(k) >= 0) { this._close('setting ' + k); this._apply(); }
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
        cr.on('ready', () => {
            if (this.cr !== cr) return;
            this._d('info', 'cluster-render ready: text ' + (cr.texts ? 'yes' : 'NO') + ', canvas ' + (cr.canvases ? 'yes' : 'no'));
            if (!cr.texts) this._d('warn', 'this cluster-render draws no text layers: numbers will not show; update cluster-render');
            this.status = 'connected';
            if (!this.L) this._build();
        });
        cr.on('disconnected', () => { if (this.cr === cr) { this.status = 'disconnected'; this._d('info', 'cluster-render disconnected'); } });
        cr.on('layer', (ref, state, reason) => {
            if (this.cr !== cr) return;
            const k = ref + state;
            if (state === 'shown' && (this.seenShown = this.seenShown || {})[k]) return;
            if (state === 'shown') this.seenShown[k] = true;
            this._d(state === 'error' ? 'warn' : 'info', 'layer ' + ref + ' ' + (this.names && this.names[ref] || '') + ' ' + state + (reason ? ' ' + reason : ''));
        });
        cr.on('target', (name, state, holder, reason) => { if (this.cr === cr) this._d('info', 'target ' + name + ' ' + state + (holder ? ' held by ' + holder : '') + (reason ? ' ' + reason : '')); });
        cr.on('budget', (cap, max, reason) => { if (this.cr === cr) this._d('info', 'budget ' + cap + '/' + max + ' kb/s ' + (reason || '')); });
        cr.on('refused', (op, ref, reason, line) => {
            if (this.cr !== cr) return;
            this._d('warn', 'refused ' + op + ' ' + ref + ' ' + (this.names && this.names[ref] || '') + ' ' + reason + ' ' + (line || '').slice(0, 80));
            // a cluster-render without ETC2 textures: once, the same pictures decoded to RGBA (more memory)
            if (this.L && !this.rgbaOnly && this.etcRefs && this.etcRefs.indexOf(ref) >= 0) {
                this.rgbaOnly = true;
                this._d('warn', 'ETC2 textures refused: drawing them as RGBA');
                this._dropAll();
            }
        });
        cr.connect();
    }
    _close(why) {
        if (this.cr) { this._d('info', 'cluster layers off: ' + why); try { this.cr.close(); } catch (e) { /* closing */ } }
        this.cr = null; this.L = null; this.keys = {};
        if (this.status !== 'off (setting)') this.status = 'off';
    }

    _hold() { const c = this.car.data().condition; return isNum(c) && (c <= 5 || c === 8 || c === 12); }
    _drop() { const c = this.car.data().condition; return isNum(c) && (c <= 5 || c === 12); }

    /** Every layer away (the ETC2 fallback only); the next tick builds them again. */
    _dropAll() {
        const cr = this.cr;
        (this.made || []).slice().reverse().forEach((r) => { try { cr.drop(r); } catch (e) { /* gone */ } });
        this.made = []; this.L = null; this.keys = {};
    }

    /** A whole texture's upload; the client refuses a compressed one whose length isn't the texture's exactly. */
    _up(ref, px, name) { if (!this.cr.pixels(ref, null, px)) this._d('warn', 'texture refused by the client: ' + name + ' (' + px.length + ' bytes)'); }

    /** RGBA pixels with the colour fix applied (sprites, and the RGBA fallback's pictures). */
    _fix(px) {
        const gm = this.gamma();
        if (gm === 1) return px;
        if (!this.lut) { this.lut = Buffer.alloc(256); for (let i = 0; i < 256; i++) this.lut[i] = Math.round(255 * Math.pow(i / 255, 2.2)); }
        const o = Buffer.from(px);
        for (let i = 0; i < o.length; i += 4) { o[i] = this.lut[o[i]]; o[i + 1] = this.lut[o[i + 1]]; o[i + 2] = this.lut[o[i + 2]]; }
        return o;
    }
    _col(hex, a) { const gm = this.gamma(); return hexRgb(hex).map((c) => Math.pow(c, gm)).concat(a === undefined ? 1 : a); }

    // ---- the layers, made once
    _build() {
        const cr = this.cr, v = this.variant(), A = this.A, u = v.imp ? 'i' : 'm';
        if (this._hold()) { this.status = 'waiting for the car (vehicle state ' + this.car.data().condition + ')'; return; }
        const lay = this.lay = A.json('layout_' + v.cam + v.eng + '.json.gz');
        const P = { target: 'panel', klass: 'content' };
        const L = this.L = {}, made = this.made = [], names = this.names = {};
        const rgba = this.rgbaOnly || this.s.get('texture') === 'rgba', gm = this.gamma();
        this.etcRefs = [];
        const mk = (name, ref) => { made.push(ref); names[ref] = name; return ref; };
        // a texture: ETC2 as shipped, or decoded to RGBA (colour fix applied on the CPU then)
        const tex = (name, file, w, h, fmt) => {
            const ref = mk(name, cr.asset({ target: 'panel', format: rgba ? 'rgba8' : fmt, w, h, sampling: 'nearest' }));
            if (rgba) this._up(ref, this._fix(etc2.decode(A.raw(file), w, h, fmt)), name);
            else { this.etcRefs.push(ref); this._up(ref, A.raw(file), name); }
            return ref;
        };
        const g = rgba ? 1 : gm;      // the shaders' gamma (RGBA pictures are fixed on the CPU)
        try {
            // background
            const baseFile = 'base_' + v.cam + v.eng + u + '.etc2.gz';
            if (rgba) {
                L.base = mk('base', cr.image(Object.assign({ z: 0, x: 0, y: 0, w: 1920, h: 720, iw: 1920, ih: 720 }, P)));
                this._up(L.base, this._fix(etc2.decode(A.raw(baseFile), 1920, 720, 'etc2rgb')), 'base');
            } else {
                L.baseTex = tex('base texture', baseFile, 1920, 720, 'etc2rgb');
                L.base = mk('base', cr.effect(Object.assign({ z: 0, x: 0, y: 0, w: 1920, h: 720, fs: BASE_FS }, P)));
                cr.bind(L.base, 'u_base', L.baseTex);
                cr.uniform(L.base, 'u_gamma', [g]);
            }
            // rev counter
            const [dx, dy] = lay.dial.box, [dw, dh] = lay.dial.tex;
            L.lit = tex('dial texture', 'lit_' + v.cam + v.eng + '.etc2.gz', dw, dh, 'etc2rgba');
            L.dial = mk('dial', cr.effect(Object.assign({ z: 1, x: dx, y: dy, w: dw, h: dh, fs: DIAL_FS }, P)));
            cr.bind(L.dial, 'u_lit', L.lit);
            cr.uniform(L.dial, 'u_size', [dw, dh]);
            cr.uniform(L.dial, 'u_c', [lay.dial.cx - dx, lay.dial.cy - dy]);
            cr.uniform(L.dial, 'u_r', [lay.dial.rIn, lay.dial.rOut]);
            cr.uniform(L.dial, 'u_gamma', [g]);
            // BC pages: fixed parts as textures, shown one at a time
            const [px, py, pw, ph] = lay.pages.box;
            this.pageLayers = PAGES.map(() => []);
            PAGES.forEach((name, i) => {
                const file = 'page_' + name + '_' + u + '.etc2.gz';
                const t = tex('page ' + name + ' texture', file, pw, ph, 'etc2rgba');
                const e = mk('page ' + name, cr.effect(Object.assign({ z: 1, x: px, y: py, w: pw, h: ph, fs: TEX_FS, visible: false }, P)));
                cr.bind(e, 'u_tex', t);
                cr.uniform(e, 'u_gamma', [g]);
                this.pageLayers[i].push(e);
            });
            // bars: fill + marker from a uniform
            const bar = (name, r, style, pageI) => {
                const x = Math.floor(r[0] - 4), y = Math.floor(r[1] - 6), w = Math.ceil(r[2] + 8), h = Math.ceil(r[3] + 12);
                const e = mk('bar ' + name, cr.effect(Object.assign({ z: 2, x, y, w, h, fs: BAR_FS, visible: pageI === undefined }, P)));
                cr.uniform(e, 'u_size', [w, h]);
                cr.uniform(e, 'u_bar', [r[0] - x, r[1] - y, r[2], r[3]]);
                cr.uniform(e, 'u_style', [style]);
                cr.uniform(e, 'u_frac', [-1]);
                cr.uniform(e, 'u_red', [0]);
                cr.uniform(e, 'u_gamma', [g]);
                if (pageI !== undefined) this.pageLayers[pageI].push(e);
                return e;
            };
            L.fuel = bar('fuel', lay.bars.fuel, 0);
            L.cool = bar('coolant', lay.bars.cool, 0);
            L.mbar = lay.pages.motor.bars.map((r, i) => bar('motor ' + i, r, 1, 1));
            // texts: one glyph atlas, a font per size, a text layer per value
            this._texts(lay, P, mk);
            // sprites, uploaded once
            const spr = (name, z, visible) => {
                const s = this.sprites[name];
                const ref = mk(name, cr.image(Object.assign({ z, x: s.x, y: s.y, w: s.w, h: s.h, iw: s.w, ih: s.h, visible: !!visible }, P)));
                cr.pixels(ref, null, this._fix(s.px));
                return ref;
            };
            L.gdot = spr('gdot', 4, true);
            L.turnL = spr('turn_l', 4); L.turnR = spr('turn_r', 4);
            L.lamps = {};
            Object.keys(LAMP_SIGNAL).forEach((k) => { if (this._has(LAMP_SIGNAL[k][0], LAMP_SIGNAL[k][1])) L.lamps[k] = spr('lamp_' + k, 4); });
            this.vis = { turnL: false, turnR: false, page: -1, lamps: {} };
            this.keys = {};
            this.status = 'on the cluster';
            this._d('info', 'layers made: ' + made.length + ' (' + v.cam + v.eng + u + (rgba ? ', rgba' : ', etc2') + (gm !== 1 ? ', colour fix' : '') + ')');
        } catch (e) {
            this._d('error', 'layers: ' + (e && e.stack || e));
            this._close('layer error');
            this.status = 'error: ' + (e && e.message || e);
        }
    }

    /** The text layers: fonts over one r8 atlas (assets/font.a8.gz), then one layer per value. */
    _texts(lay, P, mk) {
        const cr = this.cr, F = this.fonts;
        const atlas = mk('glyph atlas', cr.asset({ target: 'panel', format: 'r8', w: F.w, h: F.h, sampling: 'bilinear', atlas: true }));
        this._up(atlas, this.A.raw('font.a8.gz'), 'glyph atlas');
        const fontRef = {};
        Object.keys(F.fonts).forEach((id) => {
            const f = F.fonts[id], gl = f.glyphs, ks = Object.keys(gl);
            const line = gl[ks[0]].h;
            const spec = ks.map((ch) => { const q = gl[ch]; return ch.charCodeAt(0) + ':' + q.x + ',' + q.y + ',' + q.w + ',' + q.h + ',' + Math.round(q.ox) + ',' + Math.round(q.oy + line / 2) + ',' + Math.round(q.adv); }).join(' ');
            fontRef[id] = { ref: mk('font ' + id, cr.font(atlas, { line, glyphs: spec })), line };
        });
        this.T = {};
        // a text: anchor (x, middle y) as the preview's italic(), aligned left / center / right on it
        const W = 440;
        const txt = (name, font, ax, ay, align, color, pageI) => {
            const f = fontRef[font], x = Math.round(align === 'center' ? ax - W / 2 : align === 'right' ? ax - W : ax);
            const o = Object.assign({ z: 3, x, y: Math.round(ay - f.line / 2), w: W, h: f.line, font: f.ref, max: 24, align, size: f.line,
                color: this._col(color), text: '', visible: pageI === undefined }, P);
            const ref = mk('text ' + name, cr.text(o));
            if (!ref) this._d('warn', 'text layer not made: ' + name);
            this.T[name] = { ref, ax, ay, align, x, color };
            if (pageI !== undefined) this.pageLayers[pageI].push(ref);
            return ref;
        };
        const H = lay.hub, S = lay.strip, PG = lay.pages;
        txt('gear', 'gear', H.gear[0], H.gear[1], 'center', '#ffffff');
        txt('gearL', 'gl', H.gearL[0], H.gearL[1], 'center', '#d9dbde');
        txt('speed', 'speed', H.speed[0], H.speed[1], 'center', '#ffffff');
        txt('mode', 'mode', H.mode[0], H.mode[1], 'center', '#ff2a1f');
        txt('mode2', 'mode2', H.mode2[0], H.mode2[1], 'center', '#ff2a1f');
        txt('ready', 'ready', H.ready[0], H.ready[1], 'center', '#ffffff');
        txt('gval', 'g', lay.gval.at[0], lay.gval.at[1], 'center', '#ffffff');
        txt('range', 'strip', S.range[0], S.range[1], 'left', '#ffffff');
        txt('clock', 'clock', S.clock[0], S.clock[1], 'center', '#ffffff');
        if (this.s.get('clock24') === false) txt('ampm', 'ampm', S.clock[0] + 62, S.clock[1] + 4, 'center', '#c9ccd0');
        txt('ext', 'strip', S.ext[0], S.ext[1], 'right', '#ffffff');
        PG.cons.rows.forEach((y, i) => txt('cons' + i, 'val', PG.cons.valX, y, 'right', '#ffffff', 0));
        PG.motor.vals.forEach((y, i) => txt('motor' + i, 'v34', PG.motor.valX, y, 'right', '#ffffff', 1));
        PG.tyres.forEach((t, i) => { txt('tp' + i, 'val', t[0], t[1], 'center', '#ffffff', 2); txt('tt' + i, 'strip', t[0], t[2], 'center', '#c9ccd0', 2); });
    }

    /** A text layer's string (sent only when it changes); x moves it (the gear next to its letter). */
    _t(name, str, x) {
        const t = this.T && this.T[name];
        if (!t || !t.ref) return;
        str = String(str);
        if (this.keys['t' + name] !== str) { this.keys['t' + name] = str; this.cr.setText(t.ref, str); }
        if (x !== undefined) {
            const nx = Math.round(t.align === 'center' ? x - 220 : t.align === 'right' ? x - 440 : x);
            if (nx !== t.x) { t.x = nx; this.cr.set(t.ref, { x: nx }); }
        }
    }
    _tc(name, hex) {
        const t = this.T && this.T[name];
        if (!t || !t.ref || t.color === hex) return;
        t.color = hex;
        this.cr.textStyle(t.ref, { color: this._col(hex) });
    }

    // ---- 30 times a second: uniforms and strings, only what changed
    _tick() {
        this.frame++;
        if (!this.cr) return;
        if (this.L && this._drop()) { this._close('the car is switching off'); this._apply(); return; }
        if (!this.L) { if (this.cr.ready && !this._hold()) this._build(); return; }
        try {
            const d = this.car.data();
            this._dial(d);
            if (this.frame % 3 === 0) this._values(d);
            this._gdot(d);
            this._turn();
        } catch (e) { if (!this.tickErr) { this.tickErr = true; this._d('error', 'tick: ' + (e && e.stack || e)); } }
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

    _units() {
        const imp = this.variant().imp;
        return {
            imp, spd: (v) => (imp ? v / 1.609344 : v), dist: (v) => (imp ? v / 1.609344 : v), distU: imp ? 'mi' : 'km',
            temp: (v) => (imp ? v * 9 / 5 + 32 : v), tempU: imp ? '°F' : '°C',
            cons: (v) => (imp ? (v > 0.05 ? 282.481 / v : 0) : v),
        };
    }

    _barSet(ref, name, frac, red) {
        const f = isNum(frac) ? Math.max(0, Math.min(1, frac)) : -1;
        const key = Math.round(f * 1000) + '|' + (red ? 1 : 0);
        if (this.keys['b' + name] === key) return;
        this.keys['b' + name] = key;
        this.cr.uniform(ref, 'u_frac', [f]);
        this.cr.uniform(ref, 'u_red', [red ? 1 : 0]);
    }

    _values(d) {
        const st = this.st, lay = this.lay, U = this._units(), demo = !!d.demo, L = this.L;
        const rpm = isNum(d.rpm) ? d.rpm : 0, f1 = (v) => v.toFixed(1).replace('.', ',');
        // hub: gear (programme letter small, number big), speed, drive mode, READY
        let num, letter = '';
        if (d.stage === 'P' || d.stage === 'R' || d.stage === 'N') num = d.stage;
        else if (isNum(d.gear) && d.gear > 0) { num = String(d.gear); letter = st.program || 'D'; }
        else if (d.gear === -1) num = 'R';
        else num = d.stage === 'D' ? 'D' : 'N';
        if (num === 'D') { num = ''; letter = 'D'; }
        const H = lay.hub;
        this._t('gear', num, H.gear[0] + (letter && num ? 26 : 0));
        this._tc('gear', num === 'R' ? '#ff3b30' : '#ffffff');
        this._t('gearL', letter, num ? H.gearL[0] : H.gear[0]);
        this._t('speed', String(isNum(d.speed) ? Math.round(U.spd(d.speed)) : 0));
        const mode = st.mode || (demo ? 'SPORT' : ''), col = /^SPORT/.test(mode) ? '#ff2a1f' : /^ECO/.test(mode) ? MODE_BLUE : '#ffffff';
        const m = mode.match(/^(.*?)\s+(INDIVIDUAL)$/);
        this._tc('mode', col); this._tc('mode2', col);
        const my = Math.round((m ? H.mode1[1] : H.mode[1]) - this.fonts.fonts.mode.glyphs.S.h / 2);
        if (this.keys.modeY !== my) { this.keys.modeY = my; this.cr.set(this.T.mode.ref, { y: my }); }
        this._t('mode', m ? m[1] : mode); this._t('mode2', m ? m[2] : '');
        this._t('ready', rpm < 50 ? 'READY' : '');
        // G value
        const g = this._g(d);
        this._t('gval', Math.hypot(g[0], g[1]).toFixed(2));
        // strip
        const range = demo ? 412 : st.rangeKm;
        const rStr = isNum(range) ? String(Math.min(9999, Math.round(U.dist(range)))) : '--';
        this._t('range', rStr + ' ' + U.distU);
        const now = new Date(), h = now.getHours(), mi = String(now.getMinutes()).padStart(2, '0'), h24 = this.s.get('clock24') !== false;
        this._t('clock', h24 ? String(h).padStart(2, '0') + ':' + mi : ((h + 11) % 12 + 1) + ':' + mi);
        if (!h24) this._t('ampm', h < 12 ? 'AM' : 'PM');
        const ext = demo ? 7.5 : st.ext;
        this._t('ext', isNum(ext) ? ((U.temp(ext) > 0 ? '+' : '') + f1(U.temp(ext)) + ' ' + U.tempU) : '--');
        const tank = Number(this.s.get('tankLitres')) || 68;
        const fuel = demo ? 0.62 : (isNum(st.fuelL) ? st.fuelL / tank : null);
        this._barSet(L.fuel, 'fuel', fuel, isNum(fuel) && fuel < 0.15);
        const cool = isNum(d.coolant) ? (d.coolant - 50) / 80 : null;
        this._barSet(L.cool, 'cool', cool, isNum(cool) && cool > 0.85);
        // BC page on the right: the button turns it (statusKombiSelection)
        if (this.vis.page !== this.page) {
            this.pageLayers.forEach((refs, i) => refs.forEach((r) => { if (r) this.cr.set(r, { visible: i === this.page }); }));
            this.vis.page = this.page;
            this._d('info', 'BC page ' + PAGES[this.page]);
        }
        const cf = (v) => (!isNum(v) ? '--' : U.imp ? (v > 0.05 ? String(Math.round(U.cons(v))) : '--') : (v > 0.05 ? f1(v) : '0,0'));
        const cNow = demo ? Math.max(0, 3 + rpm / 400) : st.cNow, cAvg = demo ? 7.4 : st.cAvg;
        this._t('cons0', cf(cNow)); this._t('cons1', cf(cAvg)); this._t('cons2', rStr);
        const oil = demo ? 95 + rpm / 400 : d.oil, boost = demo ? Math.min(1.9, rpm / 4000) : st.boost;
        const t0 = (v) => String(Math.round(v));
        this._t('motor0', isNum(oil) ? t0(U.temp(oil)) : '--');
        this._t('motor1', '--');
        this._t('motor2', isNum(boost) ? (U.imp ? t0(boost * 14.5038) : f1(boost)) : '--');
        this._barSet(L.mbar[0], 'm0', isNum(oil) ? (oil - 70) / 60 : null);
        this._barSet(L.mbar[1], 'm1', null);
        this._barSet(L.mbar[2], 'm2', isNum(boost) ? boost / 2 : null);
        const ty = demo ? [[2.9, 17], [2.8, 16], [3.0, 15], [3.0, 15]] : st.tyres;
        ty.forEach((p, i) => {
            this._t('tp' + i, isNum(p[0]) ? (U.imp ? t0(p[0] * 14.5038) : f1(p[0])) : '--');
            this._t('tt' + i, isNum(p[1]) ? t0(U.temp(p[1])) + '°' : '--');
        });
        // lamps (ours, under BMW's own)
        const lp = Object.assign({}, st.lamps);
        if (lp.parkBlink) lp.park = (this.frame % 30) < 15;
        Object.keys(L.lamps).forEach((k) => {
            const on = !!lp[k];
            if (this.vis.lamps[k] !== on) { this.vis.lamps[k] = on; this.cr.set(L.lamps[k], { visible: on }); }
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
