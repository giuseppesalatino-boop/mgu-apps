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

    /** A value arrived: kept, and logged when new or changed. */
    take(key, v) {
        const txt = short(v), o = this.values[key];
        if (!o) {
            this.values[key] = { v: v, txt: txt, at: this.now(), n: 1, changes: 0 };
            this.write(key + ' FIRST ' + txt);
            return;
        }
        o.n++; o.at = this.now(); o.v = v;
        if (o.txt !== txt) { o.txt = txt; o.changes++; this.write(key + ' ' + txt); }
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
        return {
            limit: num(pick(sl, 'displaySpeedLimit')),
            limitUnit: num(pick(sl, 'displaySpeedLimitUnit')),
            limitWarn: num(pick(sl, 'displaySpeedLimitWarning')),
            limitSupp: num(pick(sl, 'displaySpeedLimitSupplemental')),
            noPass: num(pick(sl, 'displayNoPassingRestriction')),
            noPassCam: num(pick(ov, 'recognitionNoPassing')),
            sla: dd === undefined ? undefined : {
                value: num(pick(dd, 'xSpeedLimitAssist.sliValue')), unit: num(pick(dd, 'xSpeedLimitAssist.sliUnit')),
                state: num(pick(dd, 'xSpeedLimitAssist.sliState')),
            },
            nextLimit: num(pick(nx, 'nextClassLimitSpeed')),
            ldw: num(pick(fs1, 'statusLaneDepartureWarning')),
            ldwMoment: num(pick(fs1, 'statusMomentOfWarningLaneDepartureWarning')),
            ldwQual: num(pick(lca, 'qualifierLaneDepartureWarning')),
            ldwWarn: num(pick(lca, 'extendedQualifierLaneDepartureWarning')),
        };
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
