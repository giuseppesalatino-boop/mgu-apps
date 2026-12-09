'use strict';
/**
 * da_car.js - probe of the car's own road-sign and lane services (SOME/IP), read-only:
 *   speed limit      TrafficSignDisplayControl (what the cluster's SLI shows; with SLI coded "navigation only"
 *                    the navigation's limit), DisplayDataServer2 xSpeedLimitAssist, FASuS next limit
 *   no overtaking    TrafficSignDisplayControl displayNoPassingRestriction, FASuS statusOvertakeRecognition / NPI text
 *   other signs      the sign recognition events (TrafficSignRecognition, SignRecognitionFrontCamera[Legacy])
 *   lane departure   FASuS statusIDriveFAS (on / off, warning time, steering), LateralCollisionAvoidance
 *                    (qualifier, warning now; the steering wheel warning event), SettingsDriverAssistanceFunctions
 * Every service is optional (app.json "_optional"): what the car doesn't have stays "not available".
 * Each value is kept (latest, count, time) for the app's screen, and written to car-signals.log the first
 * time and whenever it changes (at most LOG_MAX_BYTES, then only the first value of what is new).
 * Nothing is written to the car. navigation.ADAS (the map's limits) is not read: on the MGU it has no
 * notifier and no real getter (the head unit itself sends it).
 * Node 8: no ?., ??, object spread or optional catch binding.
 */
const fs = require('fs');
const path = require('path');

const LOG_MAX_BYTES = 4 * 1024 * 1024;
const VALUE_MAX = 3000;          // characters of one value in the log

// iface, instance, fields (read with a getter: true; notify only: false), events
const SOURCES = [
    { id: 'TSDC', iface: 'de.bmw.dass.driverassistanceapplications.TrafficSignDisplayControl', inst: '1',
        fields: { displaySpeedLimitAndNoPassingRestriction: false, displayForesight: false } },
    { id: 'DDS2', iface: 'de.bmw.infotainment.displaydata.DisplayDataServer2', inst: '1',
        fields: { functionalLibraryData: true } },
    { id: 'FASuS', iface: 'de.bmw.infotainment.fasus.FASuS', inst: '1',
        fields: { statusIDriveFAS: true, statusIDriveFASExtended: true, statusNextSpeedLimitRecognition: true,
            statusOvertakeRecognition: true, statusRoadSignConfigStatus: true, statusSLITextMessage: true,
            statusNPITextMessage: true, displayForesight: false } },
    { id: 'LCA', iface: 'de.bmw.dass.driverassistanceapplications.LateralCollisionAvoidance', inst: '1',
        fields: { lateralCollisionAvoidanceQualifiers: false }, events: ['requestWarningSteeringWheelExteriorMirror'] },
    { id: 'SDAF', iface: 'de.bmw.dass.settingsdriverassistancefunctions.SettingsDriverAssistanceFunctions', inst: '1',
        fields: { settingLaneDepartureWarning: false, settingLaneDepartureWarningSteeringIntervention: false,
            settingSpeedLimitInfoPresentation: false, settingSpeedLimitInfoWarning: false, settingSpeedLimitAssist: false } },
    { id: 'TSR', iface: 'de.bmw.dass.TrafficSignRecognition', inst: '1', fields: {}, events: ['TrafficSignRecognition'] },
    { id: 'SRFC', iface: 'de.bmw.environmentalmodel.SignRecognitionFrontCamera', inst: '1', fields: {},
        events: ['TrafficSignRecognitionFrontCamera'] },
    { id: 'SRFCL', iface: 'de.bmw.environmentalmodel.SignRecognitionFrontCameraLegacy', inst: '1', fields: {},
        events: ['RecognitionTrafficSignCamera', 'recognitionTrafficSignCamera2'] },
    { id: 'GUID', iface: 'de.bmw.infotainment.navigation.guiding.Guidance', inst: 'Main_Instance',
        fields: { speedLimitWarningsEnabled: true, currentTrafficSituation: true } },
];

/** app.json "signals" entries for SOURCES (also checked by the tests against app.json). */
function appSignals() {
    const out = {};
    SOURCES.forEach((s) => {
        const e = { _optional: 'car signals probe (' + s.id + '): not shown without it' };
        if (s.inst !== '1') e._instances = s.inst;
        Object.keys(s.fields).forEach((f) => { e[f] = s.fields[f] ? 'rs' : 's'; });
        if (s.events && s.events.length) e._broadcasts = s.events.slice();
        out[s.iface] = e;
    });
    return out;
}

/** a.b.c of an object, or undefined. */
function pick(v, p) {
    return p.split('.').reduce((o, k) => (o != null && typeof o === 'object' ? o[k] : undefined), v);
}

/** A number, or the number in { value } / { valid, value } wrappers, else null. */
function num(v) {
    if (typeof v === 'number' && isFinite(v)) return v;
    if (v && typeof v === 'object' && typeof v.value === 'number') return v.value;
    return null;
}

/* The binding gives enums as their names (FASuS: "EIN", "NICHT_AKTIVIERBAR"; seen on the car 2026-12-09): back to the wire values */
const LDW_ENUM = { AUS: 0, EIN: 1, NICHT_AKTIVIERBAR: 2, SIGNAL_UNGUELTIG: 3 };
const NOPASS_ENUM = { KEIN_UEBERHOLVERBOT_ERKANNT: 0, AUFHEBUNG_UEBERHOLVERBOT_PKW_ERKANNT: 2,
    AUFHEBUNG_UEBERHOLVERBOT_PKW_MIT_ANHAENGER_ERKANNT: 4, AUFHEBUNG_UEBERHOLVERBOT_LKW: 6, ANDERE_UEBERHOLVERBOTE: 7,
    NPI_NICHT_VERFUEGBAR: 14, SIGNAL_UNGUELTIG: 15 };
/** num(), or an enum's name through map; an unknown no-passing name: AUFHEBUNG = its end (2), else UEBERHOLVERBOT = active (1). */
function code(v, map) {
    const n = num(v);
    if (n !== null || typeof v !== 'string') return n;
    if (map && map[v] !== undefined) return map[v];
    if (map === NOPASS_ENUM && /UEBERHOLVERBOT/.test(v)) return /AUFHEBUNG/.test(v) ? 2 : /KEIN/.test(v) ? 0 : 1;
    return null;
}

const short = (v) => {
    let s;
    try { s = JSON.stringify(v); } catch (e) { s = String(v); }
    if (s === undefined) s = String(v);
    return s.length > VALUE_MAX ? s.slice(0, VALUE_MAX) + '...' : s;
};

class CarSignals {
    /** opts: { signals (kit/runtime/signals), log, dataDir, now() ms } */
    constructor(opts) {
        this.signals = opts.signals;
        this.log = opts.log;
        this.file = opts.dataDir ? path.join(opts.dataDir, 'car-signals.log') : null;
        this.now = opts.now || Date.now;
        this.values = {};        // 'ID.name' -> { v, txt, at, n, changes }
        this.subs = {};          // ID -> 'available' / 'waiting' / error text
        this.bytes = 0;
        try { if (this.file && fs.existsSync(this.file)) this.bytes = fs.statSync(this.file).size; } catch (e) { /* none */ }
    }

    write(line) {
        if (!this.file) return;
        const full = this.bytes >= LOG_MAX_BYTES;
        if (full) return;
        const s = new Date(this.now()).toISOString() + ' ' + line + '\n';
        try { fs.appendFileSync(this.file, s); this.bytes += s.length; } catch (e) { /* full or read-only */ }
    }

    /** A value arrived: kept, and logged when new or changed (not the demo's: quiet). */
    take(key, v, quiet) {
        const txt = short(v), o = this.values[key];
        if (!o) {
            this.values[key] = { v: v, txt: txt, at: this.now(), n: 1, changes: 0 };
            if (!quiet) this.write(key + ' FIRST ' + txt);
            return;
        }
        o.n++; o.at = this.now(); o.v = v;
        if (o.txt !== txt) { o.txt = txt; o.changes++; if (!quiet) this.write(key + ' ' + txt); }
    }

    /** Demo drive (no car): made-up values, step by step, not logged; shows the screen working. */
    demo(step) {
        const k = step % 4;
        this.take('TSDC.displaySpeedLimitAndNoPassingRestriction', { displaySpeedLimit: [50, 70, 90, 130][k], displaySpeedLimitUnit: 0,
            displaySpeedLimitWarning: k === 3 ? 1 : 0, displayNoPassingRestriction: [0, 1, 2, 0][k] }, true);
        this.take('DDS2.functionalLibraryData', { xSpeedLimitAssist: { sliValue: [10, 14, 18, 26][k], sliUnit: 1, sliState: 1 } }, true);
        this.take('LCA.lateralCollisionAvoidanceQualifiers', { qualifierLaneDepartureWarning: 0, extendedQualifierLaneDepartureWarning: [1, 2, 1, 0][k] }, true);
        this.take('TSR!TrafficSignRecognition', { presentClassLimitSpeed: [6, 10, 14, 26][k], nextClassLimitSpeed: 254,
            recognitionNoPassing: [0, 1, 2, 0][k], unitOfMeasurementSpeedLimit: 0, controlSLIWarning: 0 }, true);
    }

    start() {
        this.write('--- start');
        SOURCES.forEach((s) => {
            this.subs[s.id] = 'waiting';
            const handlers = {};
            Object.keys(s.fields).forEach((f) => { handlers[f] = (v) => this.take(s.id + '.' + f, v); });
            const hasFields = Object.keys(handlers).length > 0;
            const events = (s.events || []);
            const subscribeEvents = (p) => Promise.all(events.map((ev) =>
                this.signals.on(p, ev, (v) => this.take(s.id + '!' + ev, v), this.log)
                    .catch((e) => this.write(s.id + '!' + ev + ' subscribe failed: ' + e))));
            const done = hasFields
                ? this.signals.watch(s.iface, s.inst, handlers, this.log, { pollMs: 5000 }).then((r) => {
                    if (r.error) throw new Error(r.error);
                    this._track(s, r.proxy);
                    return r.proxy ? subscribeEvents(r.proxy) : null;
                })
                : this.signals.proxy(s.iface, s.inst).then((p) => { this._track(s, p); return subscribeEvents(p); });
            done.catch((e) => {
                this.subs[s.id] = 'no: ' + String(e && e.message || e).slice(0, 80);
                this.write(s.id + ' ' + s.iface + ' not available: ' + (e && e.message || e));
            });
        });
        return this;
    }

    _track(s, p) {
        if (!p) return;
        this.signals.onAvailable(p, (a) => {
            const was = this.subs[s.id];
            this.subs[s.id] = a ? 'available' : 'waiting';
            if (was !== this.subs[s.id]) this.write(s.id + ' ' + (a ? 'available' : 'gone'));
        }).catch(() => { /* older binding: values still arrive */ });
    }

    get(key) { const o = this.values[key]; return o ? o.v : undefined; }

    /**
     * What the car says, as far as it's known: { limit, limitUnit, limitWarn, noPass, nextLimit, ldw, ldwWarn }.
     * Raw numbers (the enums' wire values); the screen shows them as they come until they're confirmed on the car.
     */
    summary() {
        const sl = this.get('TSDC.displaySpeedLimitAndNoPassingRestriction');
        const dd = this.get('DDS2.functionalLibraryData');
        const fs1 = this.get('FASuS.statusIDriveFAS');
        const lca = this.get('LCA.lateralCollisionAvoidanceQualifiers');
        const ov = this.get('FASuS.statusOvertakeRecognition');
        const nx = this.get('FASuS.statusNextSpeedLimitRecognition');
        // the camera's sign recognition (all UInt8): presentClassLimitSpeed is km/h / 5 (6 = 30, checked on the car
        // 2026-12-09 against the cluster), 0 / 254 / 255 none; recognitionNoPassing as FASuS's enum
        const tsr = this.get('TSR!TrafficSignRecognition');
        const camNp = num(pick(tsr, 'recognitionNoPassing'));
        return {
            cam: tsr === undefined ? undefined : {
                cls: num(pick(tsr, 'presentClassLimitSpeed')), unit: num(pick(tsr, 'unitOfMeasurementSpeedLimit')),
                next: num(pick(tsr, 'nextClassLimitSpeed')), warn: num(pick(tsr, 'controlSLIWarning')),
            },
            limit: num(pick(sl, 'displaySpeedLimit')),
            limitUnit: num(pick(sl, 'displaySpeedLimitUnit')),
            limitWarn: num(pick(sl, 'displaySpeedLimitWarning')),
            limitSupp: num(pick(sl, 'displaySpeedLimitSupplemental')),
            noPass: num(pick(sl, 'displayNoPassingRestriction')),
            noPassCam: camNp !== null ? camNp : code(pick(ov, 'recognitionNoPassing'), NOPASS_ENUM),
            sla: dd === undefined ? undefined : {
                value: num(pick(dd, 'xSpeedLimitAssist.sliValue')), unit: num(pick(dd, 'xSpeedLimitAssist.sliUnit')),
                state: num(pick(dd, 'xSpeedLimitAssist.sliState')),
            },
            nextLimit: num(pick(nx, 'nextClassLimitSpeed')),
            ldw: code(pick(fs1, 'statusLaneDepartureWarning'), LDW_ENUM),
            ldwMoment: num(pick(fs1, 'statusMomentOfWarningLaneDepartureWarning')),
            ldwQual: num(pick(lca, 'qualifierLaneDepartureWarning')),
            ldwWarn: num(pick(lca, 'extendedQualifierLaneDepartureWarning')),
        };
    }

    /**
     * The signs as the car's values say, for the app's screen next to the raw values (is it working?):
     * [{ label, what (da_signs: { kind: 'limit', kmh } | { kind: 'nopass' }) or null, note }, ..., { label: 'LDW', ldw }].
     *   SLA      DisplayDataServer2 xSpeedLimitAssist: sliValue is km/h / 5 (SLIValue: LIMIT_5 = 1 ... LIMIT_300 = 60),
     *            shown while sliState is a limit (1, 3, 4) or its end (2)
     *   13301    displaySpeedLimit as it comes (UInt8, its scale not known yet: compare with the SLA one and the road)
     *   no pass  13301 displayNoPassingRestriction, else FASuS recognitionNoPassing: 1, 3, 5, 7, 8 no overtaking,
     *            2, 4, 6 its end
     *   LDW      LateralCollisionAvoidance extendedQualifier: 0 off, 1 on, 2 / 3 / 6 warning, 4 / 5 not available,
     *            7 standby; else FASuS statusLaneDepartureWarning (0 off, 1 on, 2 not available)
     */
    signs() {
        const c = this.summary(), out = [];
        const sla = c.sla || {};
        const slaOn = [1, 2, 3, 4].indexOf(sla.state) >= 0 && sla.value >= 1 && sla.value <= 60;
        out.push({ label: 'SLA (45222)', what: slaOn ? { kind: 'limit', kmh: sla.value * 5 } : null,
            note: slaOn ? (sla.state === 2 ? 'end' : sla.unit === 2 ? 'mph' : '') : (c.sla ? 'value ' + sla.value + ' state ' + sla.state : 'no data') });
        if (c.cam) {   // the camera (TrafficSignRecognition): what the car's SLI really sends here
            const k = c.cam.cls, camOn = k != null && k >= 1 && k <= 60;
            out.push({ label: 'Camera (TSR)', what: camOn ? { kind: 'limit', kmh: k * 5 } : null,
                note: camOn ? (c.cam.next >= 1 && c.cam.next <= 60 ? 'next ' + c.cam.next * 5 : '') : 'class ' + k });
        } else {
            const raw = c.limit;
            const rawOn = raw != null && raw > 0 && raw < 255;
            out.push({ label: 'Limit (13301)', what: rawOn ? { kind: 'limit', kmh: raw } : null,
                note: raw == null ? 'no data' : rawOn ? (c.limitWarn ? 'warning ' + c.limitWarn : 'raw') : 'value ' + raw });
        }
        const np = c.noPass != null && c.noPass !== 0 ? c.noPass : c.noPassCam != null ? c.noPassCam : c.noPass;
        const npOn = [1, 3, 5, 7, 8].indexOf(np) >= 0, npEnd = [2, 4, 6].indexOf(np) >= 0;
        out.push({ label: 'No overtaking', what: npOn || npEnd ? { kind: 'nopass' } : null,
            note: np == null ? 'no data' : npEnd ? 'end' : npOn ? (np === 5 ? 'trucks' : '') : 'none' });
        let ldw = 'no data';
        if (c.ldwWarn != null) {
            ldw = [2, 3, 6].indexOf(c.ldwWarn) >= 0 ? 'warning' : c.ldwWarn === 1 ? 'on' : c.ldwWarn === 7 ? 'standby'
                : c.ldwWarn === 0 ? 'off' : 'n/a';
        } else if (c.ldw != null) ldw = c.ldw === 1 ? 'on' : c.ldw === 0 ? 'off' : c.ldw === 2 ? 'not activatable' : 'n/a';
        out.push({ label: 'Lane departure', ldw: ldw, note: ldw });
        return out;
    }

    /** Rows for the app's screen: each service's state, then each value (latest, how many, how long ago). */
    rows() {
        const now = this.now(), out = [];
        SOURCES.forEach((s) => {
            out.push(s.id + ': ' + (this.subs[s.id] || '-'));
            Object.keys(this.values).filter((k) => k.indexOf(s.id + '.') === 0 || k.indexOf(s.id + '!') === 0).forEach((k) => {
                const o = this.values[k];
                out.push('  ' + k.slice(s.id.length + 1) + ' x' + o.n + ' ' + Math.round((now - o.at) / 1000) + 's: ' + o.txt);
            });
        });
        return out;
    }
}

module.exports = { CarSignals, SOURCES, appSignals, pick, num };
