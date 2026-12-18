'use strict';
/**
 * DPF Monitoring - sas46's DPF Monitor (github.com/sas46/idrive7_dpf_app, 0.1.16, MIT), itself grown from
 * 2bhacker9's DPF prototype (cauliflowermossgrape/idrive7-apps issue #88), in the look of BMW's own iDrive 7 screens.
 * Settings "Monitor DPF in background" (off by default) and "Background: read every" (backgroundRate) are this
 * collection's: with the app's screens closed it reads the engine unit only if enabled, at its own slower pace.
 *
 * The HMI draws the title and the button bar itself (setting "Screen layout" = iDrive, optional);
 * the app draws only the page between them, in BMW's style: black, thin lines, light type, the
 * slanted silver bars with the accent needle, and a drawing of the filter on the right.
 *
 * Pages (the HMI's buttons Overview / Live data / History; tabs in the full-screen layout):
 *   Overview    soot load and exhaust temperature as bars, the filter drawing with soot, ash, heat and
 *               the pressure difference, the status (filter OK / regeneration due / running) under it
 *   Live data   soot, pressure difference and both exhaust temperatures with their last 5 minutes,
 *               every other value as a list (with "show raw replies": every identifier and its reply)
 *   History     regenerations this app has watched (soot before / after, duration, distance, peak heat), the
 *               intervals from the engine unit's memory and the soot over the last 1,000 km
 *   AdBlue      range and level (the AdBlue unit 0x0B), NOx before / after the SCR catalyst, conversion, quality
 *   Engine      the EGR valves against their targets, air mass, rail pressure, boost, injector corrections
 *   Details     every value with its identifier (and the reply when there is no value)
 *   Regeneration (Settings > Experimental, off by default) what one needs, and a request for one: the only write
 *               the app sends (regen-request.js), after a second press to confirm it
 *
 * Reading: UDS 0x22 over the kit's read-only link (app.json config.dpf; identifiers from the public SGBDs). The
 * engine unit's family (its SGBD index) picks the layouts that differ between DDE 7 and DDE 8; the setting "Engine
 * unit" can name the family instead. A value whose every identifier the engine unit refuses as not there (NRC 31,
 * 11 or 12, twice) is not shown and no longer read, nor a page left without any (setting "Hide values this car
 * doesn't have", on by default); the list is kept per engine unit and starts again when the setting or the engine
 * unit changes.
 */
const fs = require('fs');
const path = require('path');
const mgu = require('./kit/mgu');
const G = require('./kit/gauges');
const { withAlpha } = require('./kit/canvas');
const { ReadOnlyDiag } = require('./kit/readonly-diag');
const { DidReader } = require('./kit/dids');
const Car = require('./kit/car');
const { DemoDpf } = require('./demo');
const ID7 = require('./id7');
const { Notifications } = require('./cluster_notifications');
const { RegenRequest } = require('./regen-request');
const { drawDpf } = require('./illustration');

const W = 1600, H = 520;
const PAGES = ['Overview', 'Live data', 'History', 'AdBlue', 'Engine', 'Details'];
const BUTTONS = ['BTN_OVERVIEW', 'BTN_LIVE', 'BTN_HISTORY', 'BTN_ADBLUE', 'BTN_ENGINE', 'BTN_DETAILS', 'BTN_REGEN'];
const REGEN_PAGE = 6;              // (Settings > Experimental)
const DETAILS_PAGE = 5;            // Details: it scrolls (a finger, the controller)
// the values that make the AdBlue and Engine pages: with all of them hidden, the page's tab goes too
const SCR_KEYS = ['scrEta1', 'scrEta2', 'scrEta3', 'scrThr1', 'scrThr2', 'scrThr3', 'scrAdap', 'adCons', 'scrReady', 'scrErr', 'adTankT'];
const PAGE_OWN = { 3: ['adRange', 'adQual', 'adMass', 'adLevel', 'scrT', 'tScr', 'scrEff'].concat(SCR_KEYS),
    4: ['egrHp', 'egrHpSet', 'egrLp', 'egrLpSet', 'egrRate', 'fuel', 'fuelSet', 'rail', 'railSet', 'boost', 'boostSet', 'inj1', 'inj2', 'inj3', 'inj4', 'inj5', 'inj6'] };
const NA_TIMES = 2;                // refused as not there this many times in a row: hidden
// what is read: the regeneration tracker's values always (in the background too), each page's while it is shown;
// FAST every round, the rest every 5th
const TRACK = ['soot', 'regenReq', 'tDpf', 'distSince', 'opMode', 'pid8b', 'loadPct', 'lock'];
const TRACK_SLOW = ['avgStart', 'avgEnd', 'avgInterval', 'regens'];
const PAGE_FAST = [
    ['dp', 'tOxi'],
    ['dp', 'tOxi', 'sootMeas', 'sootSim'],
    [],
    ['scrT', 'tScr', 'adCons', 'scrReady', 'scrErr'],
    ['egrHp', 'egrHpSet', 'egrLp', 'egrLpSet', 'egrRate', 'fuel', 'fuelSet', 'rail', 'railSet', 'boost', 'boostSet'],
    null,                          // Details: everything
    [],
];
const PAGE_SLOW = [
    ['ash', 'fuelSince', 'avgInterval', 'lifeKm'],
    ['ash', 'fuelSince', 'interrupted', 'flowRes', 'timeSince', 'lifeKm'],
    ['ash', 'interrupted'],
    ['adLevel', 'adRange', 'adQual', 'adMass', 'scrEff', 'scrEta1', 'scrEta2', 'scrEta3', 'scrThr1', 'scrThr2', 'scrThr3', 'scrAdap', 'adTankT'],
    ['ambient', 'inj1', 'inj2', 'inj3', 'inj4', 'inj5', 'inj6'],
    null,
    ['interrupted'],
];
const NAMES = {
    soot: 'Soot mass', sootMeas: 'Soot mass (pressure drop)', sootSim: 'Soot mass (model)', ash: 'Oil ash mass', distSince: 'Distance since regeneration',
    avgInterval: 'Average regeneration interval', fuelSince: 'Fuel since regeneration', regenReq: 'Regeneration request',
    interrupted: 'Regeneration interruption status', lock: 'Regeneration lock status', dp: 'Pressure difference',
    tDpf: 'Exhaust temperature before DPF', tOxi: 'Exhaust temperature before oxi cat', flowRes: 'Flow resistance (filtered)', timeSince: 'Engine time since regeneration',
    regens: 'Successful regenerations', lifeKm: 'Filter life left', opMode: 'Operating mode', pid8b: 'After-treatment status',
    loadPct: 'Soot load (of the regeneration point)', avgStart: 'Average soot at a regeneration start', avgEnd: 'Average soot at a regeneration end',
    adRange: 'AdBlue range', adQual: 'AdBlue quality', adMass: 'AdBlue in the tank (engine unit)', adLevel: 'AdBlue level (AdBlue unit)',
    scrT: 'SCR catalyst temperature', tScr: 'Before the SCR catalyst',
    scrEff: 'SCR conversion (average)', scrEta1: 'SCR efficiency, range 1', scrEta2: 'SCR efficiency, range 2', scrEta3: 'SCR efficiency, range 3',
    scrThr1: 'SCR fault threshold, range 1', scrThr2: 'SCR fault threshold, range 2', scrThr3: 'SCR fault threshold, range 3',
    scrAdap: 'AdBlue dosing correction', adCons: 'AdBlue used since engine start', scrReady: 'AdBlue dosing ready', scrErr: 'SCR system fault',
    adTankT: 'AdBlue temperature in the tank', egrHp: 'EGR valve, high pressure', egrHpSet: 'EGR high pressure, target', egrLp: 'EGR valve, low pressure',
    egrLpSet: 'EGR low pressure, target', egrRate: 'EGR rate', air: 'Air mass per stroke', airSet: 'Air mass, target', fuel: 'Fuel injected per stroke', fuelSet: 'Fuel requested per stroke', rail: 'Rail pressure',
    railSet: 'Rail pressure, target', boost: 'Boost pressure (absolute)', boostSet: 'Boost target (absolute)', ambient: 'Ambient pressure',
    inj1: 'Injector correction 1', inj2: 'Injector correction 2', inj3: 'Injector correction 3', inj4: 'Injector correction 4',
    inj5: 'Injector correction 5', inj6: 'Injector correction 6',
};
const ALL = Object.keys(NAMES);
const UNITS = {
    soot: 'g', sootMeas: 'g', sootSim: 'g', ash: 'g', distSince: 'km', avgInterval: 'km', fuelSince: 'l', dp: 'mbar', tDpf: '°C', tOxi: '°C',
    flowRes: 'hPa/(m3/h)', timeSince: 's', lifeKm: 'km', loadPct: '%', avgStart: 'g', avgEnd: 'g', adRange: 'km', adQual: '%', adMass: 'g',
    adLevel: 'l', scrEta1: '%', scrEta2: '%', scrEta3: '%', scrThr1: '%', scrThr2: '%', scrThr3: '%', adCons: 'g', adTankT: '°C', scrT: '°C', tScr: '°C', scrEff: '%', egrHp: '%', egrHpSet: '%', egrLp: '%', egrLpSet: '%',
    egrRate: '%', air: 'mg', airSet: 'mg', fuel: 'mg', fuelSet: 'mg', rail: 'bar', railSet: 'bar', boost: 'hPa', boostSet: 'hPa', ambient: 'hPa',
    inj1: 'mg', inj2: 'mg', inj3: 'mg', inj4: 'mg', inj5: 'mg', inj6: 'mg',
};
const DEFAULT_THRESHOLD = 24;      // g, until the engine unit or the app's log tells it (setting "Regeneration starts at")
// regenerations by the heat, where the engine unit's flag isn't known yet: the exhaust before the filter from HOT_C for
// HOT_MS (with the soot at least half way to the regeneration point) starts one, under COOL_C for HOT_MS ends it
const HOT_C = 500, COOL_C = 420, HOT_MS = 30000;
const SETTLE_MS = 180000;          // a pause shorter than this goes on as the same regeneration; after it, not reset = interrupted
const RUN_RPM = 400;               // engine running from here
const HIST_KM = 1000;              // History's soot line: the last 1,000 km
const AD_DENSITY = 1090;           // g per litre of AdBlue
/** The AdBlue in the tank, in litres: the AdBlue unit's level, else from the engine unit's mass. */
const adLitres = (d) => (G.isNum(d.adLevel) ? d.adLevel : G.isNum(d.adMass) ? d.adMass / AD_DENSITY : null);
const AD_SOON_KM = 2400, AD_NOW_KM = 1000;
const ADAP_WARN = 20;              // %: a dosing correction larger than this is marked (injector or AdBlue to check)
const CONS_KM = 3;                 // km driven before the AdBlue consumption shows
const EGR_OPEN = 3;                // % from which an EGR valve counts as open
const INJ_WARN = 1;                // mg/stroke: a larger injector correction is marked
const FIRING = { 4: [1, 3, 4, 2], 6: [1, 5, 3, 6, 2, 4] };   // the injector corrections come in firing order
const KM_MI = 0.621371;
const TRACE_S = 2, TRACE_N = 900;  // a trace point every 2 s, 30 min
const SPARK_N = 150;               // the history lines: the last 5 min

mgu.run({
    async background(ctx) {
        const { settings, log } = ctx;
        let foreground = false;
        const enabled = () => settings.get('backgroundMonitor') !== false || foreground;
        const canRead = () => enabled() && !parked && settings.get('demo') !== 'on' && link.ready && link.available;
        log.info('DPF background monitor initialized (automatic=' + (settings.get('backgroundMonitor') !== false) + ')');
        let coolant = null, coolantAt = 0;
        const cfg = Object.assign({ ecu: 18, history: [] }, (ctx.spec.config && ctx.spec.config.dpf) || {});
        const mono = () => { const h = process.hrtime(); return h[0] * 1000 + h[1] / 1e6; };   // steady clock (the wall clock jumps at start-up)
        const t0 = mono();
        const cluster = new Notifications(settings, log, mono);
        // Test notifications are user-triggered; do not gate them on vehicle speed.
        const stationary = () => true;
        settings.onChange((k,v) => { if(k==='clusterTest') { cluster.test(!!v); log.info('cluster: test '+(v?'enabled':'disabled')+' by user'); } });
        cluster.test(settings.get('clusterTest') === true);
        process.on('exit',()=>cluster.close());
        let rpm = null, parked = false;
        ctx.signals.watch('de.bmw.infotainment.vehicle.CDS', '1', {statusEngineTemperature: (v) => {
            const raw = v.temperatureEngineDrive;
            coolant = Number.isFinite(raw) && raw >= 0 && raw < 255 ? raw - 48 : null;
            coolantAt = mono();
        }, statusEngineSpeed2: (v) => {
            const r = v && v.actualValueRPMEngineCrankshaft;
            if (typeof r === 'number' && r !== 65535) rpm = r * 0.25;
        }}, log).catch(e => log.warn('engine signals: ' + e));
        // the car locked and left (BMW's vehicle states 1..3): nothing is read, so it can sleep
        Promise.resolve(ctx.signals.watch('de.bmw.infrastructure.VehicleCondition', '1', {VehicleCondition: (v) => {
            const n = Car.conditionOf(v && v.statusConditionVehicle);
            if (n === undefined || parked === (n <= 3)) return;
            parked = n <= 3;
            log.info(parked ? 'car locked and left: nothing read' : 'car in use again');
        }}, log)).catch(e => log.warn('vehicle condition: ' + e));
        const engineOn = () => (typeof rpm === 'number' ? rpm >= RUN_RPM : undefined);

        /* ---------- what the app remembers (data/dpf.json) ---------- */
        const FILE = path.join(ctx.dataDir, 'dpf.json');
        let store = { log: [], learned: [], samples: [], dist: 0, seen0: {}, seen1: {}, thrLoad: null };
        try { store = Object.assign(store, JSON.parse(fs.readFileSync(FILE, 'utf8'))); } catch (e) { /* first start */ }
        const save = () => { try { fs.writeFileSync(FILE, JSON.stringify(store)); } catch (e) { log.warn('saving ' + FILE + ': ' + e); } };

        /* ---------- reading the engine unit ---------- */
        const link = new ReadOnlyDiag(ctx.signals, log);
        link.init().catch(e => log.warn('diagnostic init: ' + e));                                   // in the background: the screen must not wait for it
        const rd = new DidReader(link, { ecu: cfg.ecu });
        const live = {}, at = {}, fail = {}, tryAt = {}, logged = {};
        let histOdo = [], histAt = 0, lastReal = 0;

        /* The engine unit's family (its SGBD index, 22 F1 50, in config.dpf.families): which layouts the identifiers
         * marked "dde" have. d94 and an unknown index are read with d83's, shown as unverified. */
        const FAM = cfg.families || {};
        let ddeIndex = null, family = null, identAt = 0;
        // setting "Engine unit": auto (the SGBD index), or the family named
        const forced = () => { const e = settings.get('engine'); return e === 'd83' || e === 'd7x' ? e : null; };
        const layout = () => ((forced() || family) === 'd7x' ? 'd7x' : 'd83');
        const verified = () => !!forced() || family === 'd83' || family === 'd7x';
        async function identify() {
            identAt = mono();
            let u = null;
            try { u = await link.physical(cfg.ecu, 0x22, [0xF1, 0x50], 1500, (x) => x[0] === 0x62 && x[1] === 0xF1 && x[2] === 0x50); } catch (e) { return; }
            if (!u || u.length < 6) return;
            ddeIndex = [u[3], u[4], u[5]].map((b) => (b < 16 ? '0' : '') + b.toString(16).toUpperCase()).join('');
            family = Object.keys(FAM).find((f) => Array.isArray(FAM[f]) && FAM[f].indexOf(ddeIndex) >= 0) || 'unknown';
            log.info('engine unit: SGBD index ' + ddeIndex + ' -> ' + family + (verified() ? '' : ' (read as DDE 8.3, unverified)'));
        }
        /* The AdBlue unit (0x0B) tells which SGBD it has by its own index (22 F1 50, in config.dpf.scrFamilies): its tank
         * level is E439 on SCR04 and D4D1 on SCR03, another identifier on each. So the level is read only once the unit is
         * known, from its own identifier: a unit whose index isn't there has no level read (the engine unit's estimate
         * shows instead). Method of Hubert Rybak's Diesel app (github.com/Hubert-Rybak/bmw-apps, hr_diesel). */
        const SCR_ECU = 11, SCR_RETRY_MS = 300000;
        const SCR_FAM = cfg.scrFamilies || {};
        let scrIndex = null, scrFamily, scrAt = 0;     // scrFamily: undefined = not asked yet, null = no unit / not known
        /** The values read from the AdBlue unit (their candidates are marked "scr"). */
        const onScr = (k) => Array.isArray(cfg[k]) && cfg[k].some((c) => !!(c && c.scr));
        async function identifyScr() {
            scrAt = mono();
            let u = null;
            try { u = await link.physical(SCR_ECU, 0x22, [0xF1, 0x50], 1500, (x) => x[0] === 0x62 && x[1] === 0xF1 && x[2] === 0x50); } catch (e) { u = null; }
            const index = u && u.length >= 6 ? [u[3], u[4], u[5]].map((b) => (b < 16 ? '0' : '') + b.toString(16).toUpperCase()).join('') : null;
            const fam = index ? Object.keys(SCR_FAM).find((f) => Array.isArray(SCR_FAM[f]) && SCR_FAM[f].indexOf(index) >= 0) || null : null;
            const first = scrFamily === undefined || index !== scrIndex;
            scrIndex = index; scrFamily = fam;
            if (fam) {
                // a level hidden by the earlier reads (both identifiers tried blind, both refused) is asked again
                Object.keys(cfg).filter(onScr).forEach((k) => { if (naKeys()[k]) markNa(k, false); delete surveyed[k]; delete rd.pick[k]; fail[k] = 0; });
            }
            if (first) log.info(index ? 'AdBlue unit: SGBD index ' + index + (fam ? ' -> ' + fam.toUpperCase() : ' (no known layout, its tank level not read)') : 'AdBlue unit: no answer at 0x0B');
        }
        const scrDue = () => scrFamily === undefined || (!scrIndex && mono() - scrAt > SCR_RETRY_MS);

        /** A value's candidates for this engine unit (those marked "dde" only for their family, "scr" only for the AdBlue unit's). */
        const cands = (k) => (cfg[k] || []).filter((c) => (!c.dde || c.dde.indexOf(layout()) >= 0) && (!c.scr || (!!scrFamily && c.scr.indexOf(scrFamily) >= 0)));

        /* Values this engine unit doesn't have: every candidate refused with NRC 31 / 11 / 12, NA_TIMES times in a row.
         * Kept in dpf.json for this engine unit (its SGBD index and the setting "Engine unit"), so they are hidden and
         * not read every round; they are asked again at the start and every NA_RECHECK_MS (keysNow), and one that
         * answers comes back. The AdBlue unit's values are never hidden here: whether it has them is its identification's. */
        const naId = () => (forced() || 'auto') + ':' + (ddeIndex || '');
        const naCount = {};
        // the survey: with the app on screen, every value not known yet is asked for, a few each round, until it either
        // answers or is found not there; so a page without any (AdBlue on a car without SCR) goes before it is opened
        const surveyed = {};
        const SURVEY_N = 4;
        const naKeys = () => (store.na && store.na.id === naId() ? store.na.keys : {});
        const notThere = (k) => {
            const r = cands(k).map((c) => rd.raws[rd.key(c)]);
            return r.length > 0 && r.every((x) => x && /NRC (31|11|12)/.test(x.why));
        };
        function markNa(k, on) {
            if (!ddeIndex && !forced()) return;                // (not before the engine unit is known)
            if (on && onScr(k)) return;                        // the AdBlue unit's values: not the engine unit's to hide (its identification decides)
            if (!store.na || store.na.id !== naId()) store.na = { id: naId(), keys: {} };
            if (!!store.na.keys[k] === on) return;
            if (on) store.na.keys[k] = true; else delete store.na.keys[k];
            log.info('engine unit ' + naId() + ': ' + k + (on ? ' not there, hidden' : ' answers again, shown'));
            save();
        }
        const hideOn = () => settings.get('hideMissing') !== false;

        /** The reply bytes of a value go to the log the first time it answers and the first time it doesn't. */
        function logRaw(k, c, ok) {
            const key = k + (ok ? ':ok' : ':fail');
            if (logged[key] || !c) return;
            logged[key] = true;
            const r = rd.raws[rd.key(c)];
            log.info('DDE ' + k + ' 22 ' + DidReader.label(c) + ': ' + (r ? r.bytes || r.why : '?') + (ok ? ' -> ' + live[k] : ''));
        }

        async function readKey(k) {
            const list = cands(k);
            if (!list.length) { surveyed[k] = true; return; }      // (an AdBlue unit value before the unit is known, or without a known one)
            if (!canRead()) return;
            // a value the engine unit refused three times in a row is only asked again once a minute
            if ((fail[k] || 0) >= 3 && mono() - (tryAt[k] || 0) < 60000) return;
            tryAt[k] = mono();
            const v = await rd.value(k, list), c = list[rd.pick[k] || 0];
            if (!enabled()) return;
            if (v === null) {
                fail[k] = (fail[k] || 0) + 1; logRaw(k, c, false);
                if (notThere(k)) { naCount[k] = (naCount[k] || 0) + 1; if (naCount[k] >= NA_TIMES) { markNa(k, true); surveyed[k] = true; } }
                else { naCount[k] = 0; surveyed[k] = true; }
                return;
            }
            surveyed[k] = true;
            naCount[k] = 0; if (naKeys()[k]) markNa(k, false);
            fail[k] = 0; live[k] = v; at[k] = mono(); lastReal = mono();
            logRaw(k, c, true);
        }

        /** The engine unit's odometer readings at its last five regenerations (km, newest first). */
        async function readHistory() {
            const out = [];
            for (const did of cfg.history || []) {
                if (!canRead()) break;
                const misses = link.stats.missed;
                const v = await rd.value('hist' + did, [{ did, bytes: 4, factor: 0.001, min: 1, max: 2000000 }]);
                if (!enabled()) return;
                out.push(v);
                if (link.stats.missed > misses) break;
            }
            histAt = mono();
            if (out.some(G.isNum)) histOdo = out;
        }

        let viewPage = 0;          // the page on screen (attach() sets it): its values are read too while it is shown
        /** The keys of this round: the tracker's, and the page's while the app is on screen. */
        function keysNow(slow) {
            let out = TRACK.concat(slow ? TRACK_SLOW : []);
            if (foreground) {
                const f = PAGE_FAST[viewPage], sl = PAGE_SLOW[viewPage];
                out = f === null ? ALL : out.concat(f || [], slow ? sl || [] : []);
            }
            const na = Object.assign({}, hideOn() ? naKeys() : {});
            // the values hidden as not there are asked again at the start and every NA_RECHECK_MS: one refused only for a
            // while (the unit busy or waking) comes back as soon as it answers
            if (hideOn() && (family || forced()) && Object.keys(na).length && (!naCheckAt || mono() - naCheckAt > NA_RECHECK_MS)) {
                naCheckAt = mono();
                // in the background only the tracker's own: the pages' values are asked again once the app is open
                Object.keys(na).forEach((k) => { if (cfg[k] && out.indexOf(k) < 0 && (foreground || TRACK.indexOf(k) >= 0 || TRACK_SLOW.indexOf(k) >= 0)) out.push(k); delete na[k]; });
            }
            if (foreground && hideOn() && (family || forced())) out = out.concat(ALL.filter((k) => cfg[k] && !surveyed[k] && !na[k] && out.indexOf(k) < 0).slice(0, SURVEY_N));
            return out.filter((k, i) => out.indexOf(k) === i && cfg[k] && !na[k]);
        }
        const NA_RECHECK_MS = 600000;
        let naCheckAt = 0;
        let round = 0, pollTimer = null, wantHistory = true, wantSlow = false;
        let polling = false, offline = 0, paused = !enabled();
        function schedule(ms) {
            if (pollTimer !== null) clearTimeout(pollTimer);
            pollTimer = setTimeout(poll, ms);
        }
        async function poll() {
            pollTimer = null;
            if (polling) return;
            polling = true;
            try {
                if (canRead()) {
                    // A sleeping DDE gets a single probe, not an entire batch of timeouts.
                    const misses = link.stats.missed;
                    const replies = link.stats.replies;
                    if (offline) {
                        // Bypass the per-DID rejection cache for this one recovery probe.
                        fail.regenReq = 0;
                        await readKey('regenReq');
                    } else if (!family && mono() - identAt > (identAt ? 30000 : 0)) {
                        await identify();
                    } else if (foreground && scrDue()) {               // the AdBlue unit: only for the AdBlue page, never in the background
                        await identifyScr();
                    } else {
                        round++;
                        const keys = keysNow(round % 5 === 1 || wantSlow);
                        wantSlow = false;
                        for (const k of keys) {
                            if (!canRead()) break;
                            await readKey(k);
                            if (link.stats.missed > misses) break;
                        }
                        if (canRead() && link.stats.missed === misses && (wantHistory || mono() - histAt > 300000)) {
                            wantHistory = false; await readHistory();
                        }
                    }
                    if (link.stats.missed > misses && link.stats.replies === replies) {
                        offline = Math.min(3, offline + 1);
                    } else if (link.stats.replies > replies) {
                        if (offline) { log.info('DDE communication restored'); wantSlow = true; wantHistory = true; }
                        offline = 0;
                    } else if (link.stats.missed > misses) offline = Math.max(1, offline);
                }
            } catch (e) { offline = Math.min(3, offline + 1); log.warn('engine unit poll: ' + e); }
            finally {
                polling = false;
                schedule(!enabled() ? 1000 : offline ? [0,10000,20000,60000][offline] :
                    Math.max(1, (foreground ? settings.get('rate') || 2 : settings.get('backgroundRate') || 30)) * 1000);
            }
        }
        function refreshPolicy() {
            const next = !enabled();
            if (next === paused) return;
            paused = next;
            log.info('DPF monitor ' + (paused ? 'paused (background disabled)' : 'resumed'));
            // Never interpret stale data as a regeneration end after a pause.
            regen = null;
            Object.keys(at).forEach(k => delete at[k]);
            if (paused) { cluster.testUntil = 0; cluster.update(null, false, false); }
            else { offline = 0; wantSlow = true; wantHistory = true; if (!polling) schedule(0); }
        }
        settings.onChange(k => { if (k === 'backgroundMonitor') refreshPolicy(); });
        // another engine family: its identifiers are tried afresh (and the list of values not there is its own)
        settings.onChange((k) => {
            if (k !== 'engine' && k !== 'hideMissing') return;
            if (k === 'engine') { Object.keys(rd.pick).forEach((x) => delete rd.pick[x]); Object.keys(fail).forEach((x) => delete fail[x]); log.info('engine unit: ' + (forced() || 'auto (' + (family || 'identifying') + ')')); }
            Object.keys(naCount).forEach((x) => delete naCount[x]);
            Object.keys(surveyed).forEach((x) => delete surveyed[x]);
            wantSlow = true; if (!polling && !paused) schedule(0);
        });
        schedule(1500);

        /* ---------- demo (PC preview, emulator, bench unit) ---------- */
        let demo = null, demoVals = null;
        function demoOn() {
            const m = settings.get('demo');
            if (!foreground && m !== 'on' && ctx.app) return false;
            if (m === 'on') return true;
            if (m === 'off') return false;
            // auto: after 8 s at start without one real reply, or 20 s without one later on
            return lastReal ? mono() - lastReal > 20000 : mono() - t0 > 8000;
        }

        /** One snapshot of every value in real units (null = no recent reading). */
        const curRate = () => Math.max(1, foreground ? settings.get('rate') || 2 : settings.get('backgroundRate') || 30);
        const isFast = (k) => TRACK.indexOf(k) >= 0 || PAGE_FAST.some((a) => a && a.indexOf(k) >= 0);
        function data() {
            if (demoOn()) {
                if (!demo) demo = new DemoDpf(DEFAULT_THRESHOLD);
                if (!demoVals) demoVals = demo.sample();
                return Object.assign({ demo: true }, demoVals);
            }
            demo = null; demoVals = null;
            const out = { demo: false, history: histOdo, coolant: mono() - coolantAt < 15000 ? coolant : null };
            const fastMax = Math.max(15000, curRate() * 3000), slowMax = Math.max(120000, curRate() * 25000);
            ALL.forEach((k) => { out[k] = at[k] && mono() - at[k] < (isFast(k) ? fastMax : slowMax) ? live[k] : null; });
            return out;
        }

        /* ---------- regenerations ----------
         * Running: the engine unit's own flag (467E operating mode bit 1, else 5372 after-treatment status bit 0), once it
         * has been seen both at 0 and at 1 (a flag stuck at either tells nothing); until then the flag or the heat before
         * the filter. Requested: 44BB not 0 while none runs (both of its observed encodings). Ended: a pause under
         * SETTLE_MS goes on as the same regeneration; completed when the distance since the last regeneration (44BF)
         * starts again from 0 (or most of the soot is burnt), interrupted after SETTLE_MS of engine running without. */
        const demoStore = () => ({ log: [], learned: [], samples: [], dist: 0, seen0: {}, seen1: {}, thrLoad: null, adMax: 16 });
        let dstore = demoStore();
        let snap = null;
        const S = () => (snap && snap.demo ? dstore : store);
        // full = the most seen in the tank so far (a refill fills it): the units read only part of the AdBlue
        // (13.4 l in a full 20 l tank), so the level shows as a share of full, never in litres
        const adFull = () => (G.isNum(S().adMax) ? S().adMax : null);
        let regen = null, latch = false, askedUntil = 0;
        const heat = { hot: false, hotMs: 0, coolMs: 0 };

        /** The regeneration point (g) and where it comes from. */
        function thresholdInfo() {
            const set = settings.get('sootMax');
            if (set > 0) return { g: set, by: 'set' };
            if (regen && regen.thr) return regen.thr;              // while one runs: the point it started at
            const st = S();
            if (G.isNum(st.thrLoad)) return { g: st.thrLoad, by: 'engine unit' };
            const a = snap && snap.avgStart;
            if (G.isNum(a) && a >= 5 && a <= 80) return { g: a, by: 'engine unit average' };
            const L = (st.learned || []).filter(G.isNum);
            if (L.length) return { g: L.reduce((x, y) => x + y, 0) / L.length, by: 'learned' };
            return { g: DEFAULT_THRESHOLD, by: 'typical' };
        }
        const threshold = () => thresholdInfo().g;
        const thresholdSource = () => thresholdInfo().by;

        let lastDist = G.isNum(store.lastDist) ? store.lastDist : null, lastTrace = 0, lastTick = mono();
        const running = () => !!regen && !regen.endedAt;
        const requested = (d) => !running() && G.isNum(d.regenReq) && d.regenReq >= 1 && d.regenReq <= 6;
        const trace = [];                               // [mono, soot, tDpf, tOxi, dp, demo, (unused), scrT]
        // the AdBlue used: the engine unit counts it from the engine start (4395); with the distance the app measures from
        // the first reading (or the counter's restart) on, it makes l/1000 km
        let adTrip = null;                              // { g0, km0, g, demo }
        snap = data();

        /** The engine unit's regeneration bit now (1 / 0 / null), and whether it can be trusted alone. */
        function flag(d, st) {
            const bits = { opMode: G.isNum(d.opMode) ? (d.opMode >>> 1) & 1 : null, pid8b: G.isNum(d.pid8b) ? d.pid8b & 1 : null };
            Object.keys(bits).forEach((k) => {
                if (bits[k] === 0) st.seen0[k] = true;
                if (bits[k] === 1 && st.seen0[k]) st.seen1[k] = true;
            });
            const k = bits.opMode !== null || st.seen0.opMode ? 'opMode' : 'pid8b';
            return { bit: bits[k], trusted: !!(st.seen0[k] && st.seen1[k]) };
        }

        function finish(r, d, how) {
            const st = r.demo ? dstore : store;
            const entry = {
                date: r.date, sootStart: r.sootStart, sootEnd: d.soot, durS: Math.round(((r.endedAt || mono()) - r.t0) / 1000),
                peakT: r.peakT || null, result: how, km: Math.round((st.dist - r.km0) * 10) / 10, interval: r.interval, by: r.by, asked: r.asked || undefined,
            };
            log.info('regeneration ' + how + ': ' + JSON.stringify(entry));
            if (how === 'heat only') return;                  // hot, but no soot burnt (towing, a long climb): not a regeneration
            if (how === 'completed' && !r.demo) cluster.complete();
            st.log.unshift(entry);
            st.log.length = Math.min(st.log.length, 30);
            if (how === 'completed' && G.isNum(r.sootStart) && r.sootStart > 5) {
                st.learned.unshift(r.sootStart);
                st.learned.length = Math.min(st.learned.length, 5);
            }
            if (r.demo) return;
            save();
            wantHistory = true;
        }

        function tick() {
            const now = mono(), dt = Math.min(5000, now - lastTick);
            lastTick = now;
            if (!enabled()) { snap = data(); return; }
            if (demo) demoVals = demo.sample();
            const was = snap && snap.demo, d = snap = data();
            if (was !== d.demo) { regen = null; latch = false; lastDist = d.demo || !G.isNum(store.lastDist) ? null : store.lastDist; heat.hot = false; heat.hotMs = heat.coolMs = 0; if (d.demo) dstore = demoStore(); }
            const st = S(), engine = d.demo ? true : engineOn();
            const live0 = d.demo || (link.available && lastReal && now - lastReal < Math.max(15000, curRate() * 3000));
            if (!live0) {
                if (regen && !regen.endedAt && now - lastReal > 60000) regen = null;
                cluster.update(null, false, stationary());
                return;
            }
            // the app's own distance axis, from the distance since the last regeneration
            let reset = false;
            if (G.isNum(d.distSince)) {
                if (G.isNum(lastDist)) {
                    reset = d.distSince < lastDist - 0.5 && d.distSince < 2;
                    const step = reset ? d.distSince : d.distSince - lastDist;
                    if (step > 0 && step < 50) st.dist += step;
                }
            }
            if (G.isNum(d.soot)) {
                const p = st.samples[st.samples.length - 1];
                if (!p || st.dist - p[0] >= 2 || Math.abs(d.soot - p[1]) >= 0.5) {
                    st.samples.push([Math.round(st.dist * 10) / 10, Math.round(d.soot * 100) / 100]);
                    while (st.samples.length && (st.samples[0][0] < st.dist - HIST_KM || st.samples.length > 800)) st.samples.shift();
                }
            }
            // the regeneration point from the engine unit's load % (not while one runs: the load stays up as the soot burns)
            if (!regen && G.isNum(d.loadPct) && G.isNum(d.soot) && d.loadPct >= 15 && d.soot >= 2) {
                const g = d.soot * 100 / d.loadPct;
                if (g >= 5 && g <= 80) st.thrLoad = G.isNum(st.thrLoad) ? st.thrLoad * 0.8 + g * 0.2 : g;
            }
            // the heat before the filter
            if (engine === false) { heat.hot = false; heat.hotMs = heat.coolMs = 0; }
            else if (G.isNum(d.tDpf)) {
                if (d.tDpf >= HOT_C) { heat.coolMs = 0; heat.hotMs += dt; if (heat.hotMs >= HOT_MS && (running() || !G.isNum(d.soot) || d.soot >= threshold() * 0.5)) heat.hot = true; }
                else if (d.tDpf < COOL_C) { heat.hotMs = 0; heat.coolMs += dt; if (heat.coolMs >= HOT_MS) heat.hot = false; }
            }
            // the AdBlue tank: the most seen in it
            const adL = adLitres(d);
            if (G.isNum(adL) && adL >= 1 && adL <= 40 && !(G.isNum(st.adMax) && adL <= st.adMax + 0.05)) { st.adMax = Math.round(adL * 10) / 10; if (!d.demo) save(); }
            if (G.isNum(d.adCons)) {
                if (!adTrip || adTrip.demo !== !!d.demo || d.adCons < adTrip.g - 1) adTrip = { g0: d.adCons, km0: st.dist, demo: !!d.demo };
                adTrip.g = d.adCons;
            }
            const f = flag(d, st);
            const on = engine === false ? false : f.trusted ? (f.bit === null ? running() : f.bit === 1) : f.bit === 1 || heat.hot;
            if (on) {
                if (regen && regen.endedAt) { delete regen.endedAt; regen.ranMs = 0; log.info('regeneration goes on'); }
                else if (!regen && !latch) {
                    regen = { t0: now, date: Date.now(), sootStart: d.soot, peakT: d.tDpf, demo: d.demo, by: f.bit === 1 ? 'engine unit' : 'heat',
                        km0: st.dist, interval: G.isNum(d.distSince) ? Math.round(d.distSince) : null, asked: askedUntil > now, thr: thresholdInfo() };
                    askedUntil = 0;
                    log.info('regeneration started (' + regen.by + ') at ' + G.fmt(d.soot, 1) + ' g soot');
                }
                if (regen) {
                    if (G.isNum(d.tDpf)) regen.peakT = Math.max(regen.peakT || 0, d.tDpf);
                    if (!G.isNum(regen.sootStart) && G.isNum(d.soot)) regen.sootStart = d.soot;
                }
            } else {
                latch = false;
                if (regen && !regen.endedAt) { regen.endedAt = now; regen.ranMs = 0; wantSlow = true; }
            }
            if (reset && regen) {
                if (!regen.endedAt) regen.endedAt = now;
                finish(regen, d, 'completed'); regen = null; latch = on;
            } else if (regen && regen.endedAt) {
                if (engine !== false) regen.ranMs += dt;
                const burnt = G.isNum(d.soot) && G.isNum(regen.sootStart) && d.soot < regen.sootStart * 0.4;
                if (burnt && regen.ranMs >= 30000) { finish(regen, d, 'completed'); regen = null; latch = on; }
                else if (regen.ranMs >= (d.demo ? 20000 : SETTLE_MS)) {
                    const none = regen.by === 'heat' && G.isNum(regen.sootStart) && G.isNum(d.soot) && d.soot > regen.sootStart - 1;
                    finish(regen, d, none ? 'heat only' : 'interrupted'); regen = null;
                }
            } else if (reset && !d.demo && lastDist > 10) {
                // a regeneration the app didn't see (it ran while the app was closed or the head unit slept)
                store.log.unshift({ date: Date.now(), result: 'not watched', kmBefore: Math.round(lastDist) });
                store.log.length = Math.min(store.log.length, 30);
                wantHistory = true;
                save();
            }
            if (G.isNum(d.distSince)) {
                lastDist = d.distSince;
                if (!d.demo && store.lastDist !== Math.round(d.distSince)) { store.lastDist = Math.round(d.distSince); if (Math.round(d.distSince) % 5 === 0) save(); }
            }
            const state = running() ? 'running' : requested(d) ? 'requested' : null;
            try { cluster.update(state, !d.demo, stationary()); } catch(e) { cluster.close(); log.warn('cluster notification: '+e); }
            if (now - lastTrace >= TRACE_S * 1000) {
                lastTrace = now;
                trace.push([lastTrace, d.soot, d.tDpf, d.tOxi, d.dp, d.demo, null, d.scrT]);
                while (trace.length > TRACE_N) trace.shift();
            }
        }
        setInterval(tick, 1000);

        /* ---------- units and words ---------- */
        const F = () => settings.get('tempUnit') === 'f';
        const T = (c) => (G.isNum(c) ? (F() ? c * 9 / 5 + 32 : c) : null);
        const tU = () => (F() ? '°F' : '°C');
        const pad2 = (n) => (n < 10 ? '0' : '') + n;
        const dur = (s) => (G.isNum(s) ? Math.floor(s / 60) + ':' + pad2(Math.floor(s % 60)) : '--');
        const date = (ms) => { const d = new Date(ms); return d.getFullYear() < 2020 ? '--' : pad2(d.getDate()) + '.' + pad2(d.getMonth() + 1) + '.' + d.getFullYear() + '  ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()); };
        const thousands = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
        const num = (v, d, unit) => (G.isNum(v) ? ID7.fmt(v, d) + (unit ? ' ' + unit : '') : '--');
        const MI = () => settings.get('distUnit') === 'mi';
        const Dk = (km) => (G.isNum(km) ? (MI() ? km * KM_MI : km) : null);
        const dU = () => (MI() ? 'mi' : 'km');
        const dist = (km, d) => num(Dk(km), d || 0, dU());

        /** Why a value is missing: plain words (the reply codes are on Live data with raw replies, and in the log). */
        function why(k) {
            if (snap.demo) return '';
            if (!link.ready) return link.error ? 'No diagnostic link' : 'Connecting...';
            if (!link.available) return 'Diagnostic link down';
            if (onScr(k) && !scrFamily) return scrFamily === undefined ? 'Reading...' : scrIndex ? 'AdBlue unit not known' : 'No AdBlue unit';
            const r = cands(k).map((c) => rd.raws[rd.key(c)]).filter(Boolean);
            if (!r.length) return 'Reading...';
            if (r.every((x) => /NRC (31|11|12)/.test(x.why))) return 'Not available on this vehicle';
            if (r.every((x) => x.why === 'no reply')) return 'No reply - is the ignition on?';
            return 'No reading from the engine unit';
        }

        /** hidden(k): a value this car doesn't have (setting "Hide values this car doesn't have"; never in the demo). */
        const hidden = (k) => hideOn() && !(snap && snap.demo) && !!naKeys()[k];
        /** shows(...keys): at least one of them is shown */
        const shows = (...ks) => ks.some((k) => !hidden(k));

        /** km until the soot reaches the threshold, from the soot built up since the last regeneration. */
        function kmLeft(d, thr) {
            if (!G.isNum(d.soot) || !G.isNum(d.distSince) || d.distSince < 10 || d.soot < 0.5) return null;
            return Math.max(0, (thr - d.soot) / (d.soot / d.distSince));
        }
        /** The last 5 minutes of trace column idx (this source: demo or car). */
        const recent = (idx, conv) => trace.slice(-SPARK_N).filter((p) => p[5] === snap.demo).map((p) => (conv ? conv(p[idx]) : p[idx]));

        /* ---------- pages ---------- */
        function drawOverview(cv, P, d) {
            const thr = threshold(), max = Math.max(10, Math.ceil(thr * 1.25 / 5) * 5);
            // soot load: the item in focus, framed as BMW's first gauge
            ID7.card(cv, P, 40, 46, 750, 196);
            cv.text('Soot load', 64, 84, 24, P.text2);
            cv.text(G.isNum(d.soot) ? 'Regeneration at approx. ' + G.fmt(thr, 0) + ' g (' + thresholdSource() + ')' : why('soot'), 766, 84, 20, P.dim, { align: 'right' });
            ID7.value(cv, P, 64, 136, d.soot, 'g', 46, { decimals: 1 });
            ID7.slantBar(cv, P, 64, 154, 702, 26, { value: d.soot, min: 0, max, mark: thr, zoneFrom: thr });

            // exhaust temperature before the filter
            const tMax = F() ? 1500 : 800;
            cv.text('Exhaust temperature before DPF', 64, 290, 24, P.text2);
            cv.text('Regeneration from approx. ' + Math.round(T(550)) + ' ' + tU(), 766, 290, 20, P.dim, { align: 'right' });
            ID7.value(cv, P, 64, 342, T(d.tDpf), tU(), 46);
            ID7.slantBar(cv, P, 64, 360, 702, 26, { value: T(d.tDpf), min: 0, max: tMax, zoneFrom: T(550), ticks: 4 });

            // a line under it, like BMW's "Recommended rev limit" (km and fuel since, the usual interval)
            let x = 64;
            const seg = (label, val) => { x += cv.text(label, x, 488, 22, P.dim) + 8; x += cv.text(val, x, 488, 22, P.text2) + 34; };
            if (shows('distSince')) seg('Since regeneration', dist(d.distSince));
            if (shows('fuelSince')) seg('Fuel', num(d.fuelSince, 1, 'l'));
            if (shows('avgInterval')) seg('Average', dist(d.avgInterval));

            // the filter drawing, its status under it
            drawDpf(cv, P, 830, 40, { soot: d.soot, sootMax: thr, ash: d.ash, tDpf: d.tDpf, dp: d.dp, regen: running(), T, tUnit: tU() });
            cv.fillRect(830, 404, 730, 1, '#3a3a3a');
            let title, sub, dot = null;
            if (running()) {
                title = 'Regeneration running'; dot = P.heat;
                const burnt = G.isNum(d.soot) && G.isNum(regen.sootStart) ? Math.max(0, regen.sootStart - d.soot) : null;
                sub = 'For ' + dur((mono() - regen.t0) / 1000) + ' min' + (burnt !== null ? '  -  ' + G.fmt(burnt, 1) + ' g burnt' : '') + '  -  keep driving, don\'t switch the engine off';
            } else if (requested(d) || askedUntil > mono()) {
                title = 'Regeneration requested'; dot = P.warn;
                sub = (askedUntil > mono() && !requested(d) ? 'Asked for from the app.  ' : '') + '20-30 min at a steady 60 km/h or more lets it run';
            }
            else if (!G.isNum(d.soot)) { title = 'No data'; sub = why('soot'); }
            else if (d.soot >= thr * 0.9 || (G.isNum(d.loadPct) && d.loadPct >= 100)) { title = 'Regeneration due'; dot = P.warn; sub = 'A longer drive at a steady speed helps the filter to clean itself'; }
            else {
                const left = kmLeft(d, thr);
                title = 'Particulate filter OK';
                sub = left === null ? 'Soot ' + num(d.soot, 1, 'g') + ' of approx. ' + G.fmt(thr, 0) + ' g' + (G.isNum(d.loadPct) ? ' (' + Math.round(d.loadPct) + ' %)' : '')
                    : 'Next regeneration in approximately ' + thousands(Math.round(Dk(left) / 10) * 10) + ' ' + dU();
            }
            let tx = 846;
            if (dot) { cv.circle(856, 440, 8 + (running() ? 2 * Math.sin(Date.now() / 300) : 0), withAlpha(dot, 0.3)); cv.circle(856, 440, 6, dot); tx = 876; }
            cv.text(title, tx, 450, 28, running() ? '#FC9D03' : P.text);
            cv.text(sub, 846, 488, 21, P.dim);
        }

        const statusWord = (d) => (running() ? 'Running' : requested(d) ? 'Requested' : G.isNum(d.regenReq) || G.isNum(d.opMode) ? 'Inactive' : '--');

        function drawLive(cv, P, d) {
            const items = [
                { label: 'Soot load', value: d.soot, unit: 'g', decimals: 1, history: recent(1), k: 'soot' },
                { label: 'Pressure difference', value: d.dp, unit: 'mbar', history: recent(4), k: 'dp' },
                { label: 'Before DPF', value: T(d.tDpf), unit: tU(), history: recent(2, T), k: 'tDpf' },
                { label: 'Before oxidation catalyst', value: T(d.tOxi), unit: tU(), history: recent(3, T), k: 'tOxi' },
            ].filter((g) => shows(g.k));
            items.forEach((g, i) => {
                const x = 40 + (i % 2) * 480, y = 52 + Math.floor(i / 2) * 230;
                ID7.stat(cv, P, x, y, 420, Object.assign({ caption: 'History  -  last 5 min', sub: G.isNum(g.value) ? null : why(g.k) }, g));
            });
            cv.fillRect(1004, 52, 1, 440, P.line);
            const rows = [
                ['Oil ash mass', num(d.ash, 1, 'g'), ['ash']],
                ['Soot (pressure drop / model)', num(d.sootMeas, 1) + ' / ' + num(d.sootSim, 1, 'g'), ['sootMeas', 'sootSim']],
                ['Since regeneration', dist(d.distSince, 1), ['distSince']],
                ['Fuel since regeneration', num(d.fuelSince, 1, 'l'), ['fuelSince']],
                ['Engine time since regeneration', G.isNum(d.timeSince) ? (d.timeSince / 3600).toFixed(1) + ' h' : '--', ['timeSince']],
                ['Average interval', dist(d.avgInterval), ['avgInterval']],
                ['Successful regenerations', num(d.regens, 0), ['regens']],
                ['Filter life left', G.isNum(d.lifeKm) ? thousands(Dk(d.lifeKm)) + ' ' + dU() : '--', ['lifeKm']],
                ['Regeneration', statusWord(d) + (G.isNum(d.regenReq) ? '  (44BB ' + d.regenReq + ')' : ''), ['regenReq', 'opMode', 'pid8b']],
                ['Locked / interrupted', (G.isNum(d.lock) ? (d.lock === 1 ? 'Yes' : 'No') : '--') + ' / ' + (G.isNum(d.interrupted) ? (d.interrupted === 1 ? 'Yes' : 'No') : '--'), ['lock', 'interrupted']],
            ].filter((r) => shows(...r[2]));
            rows.forEach((r, i) => ID7.row(cv, P, 1030, 46 + i * 46, 530, 46, r[0], r[1], { size: 21, valueSize: 23 }));
        }

        function drawHistory(cv, P, d) {
            // what this app has watched, as a two-line list
            cv.text('Regenerations', 56, 72, 22, P.dim);
            const list = (S().log || []).slice();
            if (regen) list.unshift({ date: regen.date, sootStart: regen.sootStart, sootEnd: d.soot, durS: ((regen.endedAt || mono()) - regen.t0) / 1000, peakT: regen.peakT,
                km: Math.round((S().dist - regen.km0) * 10) / 10, interval: regen.interval, asked: regen.asked, result: regen.endedAt ? 'checking' : 'running' });
            const COL = { completed: P.good, interrupted: P.warn, running: P.heat, checking: P.dim };
            const WORD = { completed: 'Completed', interrupted: 'Interrupted', running: 'Running', checking: 'Paused, checking...', 'not watched': 'While the app was closed' };
            if (!list.length) {
                cv.text(d.demo ? 'Demo: the first one comes in a minute' : 'No regeneration recorded yet', 56, 130, 26, P.text2);
                cv.text('With background monitoring on, every one is recorded.', 56, 166, 21, P.dim);
            }
            list.slice(0, 5).forEach((e, i) => {
                const sub = e.result === 'not watched' ? 'Seen afterwards, after ' + dist(e.kmBefore)
                    : 'Soot ' + num(e.sootStart, 1) + (G.isNum(e.sootEnd) ? ' > ' + num(e.sootEnd, 1) : '') + ' g   ' + dur(e.durS) + ' min'
                        + (G.isNum(e.km) ? '   ' + dist(e.km, 1) : '') + '   Peak ' + (G.isNum(e.peakT) ? Math.round(T(e.peakT)) + ' ' + tU() : '--')
                        + (G.isNum(e.interval) ? '   after ' + dist(e.interval) : '');
                ID7.row(cv, P, 40, 84 + i * 70, 880, 70, (e.date ? date(e.date) : '--') + (e.asked ? '   (requested)' : ''), WORD[e.result] || e.result,
                    { sub, valueColor: COL[e.result] || P.dim, valueSize: 22, focus: i === 0 && e.result === 'running' });
            });
            const logged = (S().log || []).filter((e) => e.result === 'completed' || e.result === 'interrupted');
            cv.text('Engine unit: ' + num(d.regens, 0) + ' successful   Logged here: ' + logged.length + ', ' + logged.filter((e) => e.result === 'interrupted').length + ' interrupted',
                56, 488, 20, P.dim);

            // the engine unit's memory: the last intervals as bars, the current one growing
            cv.fillRect(950, 52, 1, 440, P.line);
            cv.text('Distance between regenerations (' + dU() + ')', 980, 72, 22, P.dim);
            const h = d.history || [];
            const bars = [];
            for (let i = Math.min(h.length - 1, 4) - 1; i >= 0; i--) {
                if (G.isNum(h[i]) && G.isNum(h[i + 1]) && h[i] > h[i + 1]) bars.push({ km: h[i] - h[i + 1], label: i === 0 ? 'Last' : '#' + (i + 1) });
            }
            if (G.isNum(d.distSince)) bars.push({ km: d.distSince, now: true });
            const avg = d.avgInterval;
            const top = Math.max(100, ...bars.map((b) => b.km), G.isNum(avg) ? avg : 0) * 1.15;
            const bx = 990, bw = 560, by = 100, bh = 130, slot = bw / Math.max(1, bars.length), base = by + bh;
            cv.fillRect(bx, base, bw, 2, P.scale);
            if (!bars.length) cv.text(d.demo ? '' : why('distSince') || 'Reading...', bx, by + 70, 22, P.dim);
            bars.forEach((b, i) => {
                const cx = bx + slot * i + slot / 2, hh = Math.max(3, (b.km / top) * bh), w = Math.min(64, slot * 0.5);
                if (b.now) {
                    cv.strokeRoundRect(cx - w / 2, base - hh, w, hh, 2, 2, P.accent);
                    cv.fillRect(cx - w / 2 + 2, base - hh + 2, w - 4, hh - 2, withAlpha(P.accent, 0.18));
                } else cv.card(cx - w / 2, base - hh, w, hh, 2, [[0, P.silver[0]], [1, P.silver[3]]]);
                cv.text(thousands(Dk(b.km)), cx, base - hh - 10, 20, P.text, { align: 'center' });
                cv.text(b.now ? 'Now' : b.label, cx, base + 26, 17, P.dim, { align: 'center' });
            });
            if (G.isNum(avg) && bars.length) {
                const ay = base - (avg / top) * bh;
                for (let k = bx; k < bx + bw; k += 18) cv.fillRect(k, ay, 10, 2, P.accent);
                cv.text('Average ' + thousands(Dk(avg)), bx + bw, ay - 8, 17, P.accent, { align: 'right' });
            }
            // the soot over the last 1,000 km: a sawtooth, each drop a regeneration
            cv.text('Soot  -  last ' + thousands(Dk(HIST_KM)) + ' ' + dU(), 980, 300, 22, P.dim);
            const sm = S().samples || [], cy = 320, ch = 150, now = S().dist;
            cv.fillRect(bx, cy + ch, bw, 2, P.scale);
            if (sm.length < 2) cv.text('Recorded as you drive', bx, cy + 80, 20, P.faint);
            else {
                const sMax = Math.max(threshold() * 1.15, ...sm.map((p) => p[1]));
                const X = (km) => bx + bw - (now - km) / HIST_KM * bw, Y = (g) => cy + ch - g / sMax * ch;
                const ty = Y(threshold());
                for (let k = bx; k < bx + bw; k += 18) cv.fillRect(k, ty, 10, 1, P.faint);
                cv.polyline(sm.map((p) => [X(p[0]), Y(p[1])]), 2, '#a6a6a6');
                cv.text(G.fmt(threshold(), 0) + ' g', bx + 4, ty - 6, 16, P.dim);
            }
            cv.text('-' + thousands(Dk(HIST_KM)), bx, cy + ch + 24, 16, P.dim);
            cv.text('Now', bx + bw, cy + ch + 24, 16, P.dim, { align: 'right' });
        }

        function drawAdblue(cv, P, d) {
            const level = adLitres(d), full = adFull();
            const pct = G.isNum(level) && full ? G.clamp(level / full * 100, 0, 100) : null;
            const est = !G.isNum(d.adLevel) && G.isNum(level);
            ID7.card(cv, P, 40, 46, 750, 196);
            cv.text('AdBlue range', 64, 84, 24, P.text2);
            ID7.value(cv, P, 64, 136, G.isNum(d.adRange) ? thousands(Dk(d.adRange)) : null, dU(), 46);
            ID7.slantBar(cv, P, 64, 154, 702, 26, { value: Dk(d.adRange), min: 0, max: MI() ? 5000 : 8000, ticks: 4 });
            cv.text('AdBlue level' + (est ? ' (from the engine unit, approx.)' : ''), 64, 290, 24, P.text2);
            ID7.value(cv, P, 64, 342, G.isNum(pct) ? Math.round(pct) : null, '%', 46);
            ID7.slantBar(cv, P, 64, 360, 702, 26, { value: pct, min: 0, max: 100, ticks: 4 });
            let title, dot = null, sub;
            if (!G.isNum(d.adRange) && !G.isNum(level)) { title = 'No AdBlue data'; sub = d.demo ? '' : why('adRange'); }
            else if (G.isNum(d.adRange) && d.adRange <= AD_NOW_KM) { title = 'Refill AdBlue now'; dot = P.heat; sub = 'Range ' + dist(d.adRange); }
            else if (G.isNum(d.adRange) && d.adRange <= AD_SOON_KM) { title = 'Refill AdBlue soon'; dot = P.warn; sub = 'Range ' + dist(d.adRange); }
            else { title = 'AdBlue OK'; sub = 'Quality ' + num(d.adQual, 1, '%'); }
            if (dot) cv.circle(72, 480, 6, dot);
            cv.text(title, dot ? 88 : 64, 488, 24, P.text);
            cv.text(sub, 766, 488, 20, P.dim, { align: 'right' });

            cv.fillRect(820, 52, 1, 440, P.line);
            // SCR health: its measured efficiency in each temperature range against the engine unit's fault threshold there
            const bands = [1, 2, 3].map((i) => ({ eta: d['scrEta' + i], thr: d['scrThr' + i] })).filter((b) => G.isNum(b.eta) && b.eta > 0);
            const worst = bands.reduce((w, b) => (!w || (G.isNum(b.thr) ? b.eta - b.thr : b.eta) < (G.isNum(w.thr) ? w.eta - w.thr : w.eta) ? b : w), null);
            const margin = worst && G.isNum(worst.thr) ? worst.eta - worst.thr : null;
            if (shows('scrEta1', 'scrEta2', 'scrEta3')) ID7.stat(cv, P, 850, 52, 330, { label: 'SCR efficiency', value: worst ? worst.eta : null, unit: '%',
                color: G.isNum(margin) && margin < 10 ? P.warn : undefined,
                sub: !worst ? (d.demo ? '' : bands.length || !G.isNum(d.scrEta1) ? why('scrEta1') : 'Not measured yet') : G.isNum(worst.thr) ? 'Fault below ' + num(worst.thr, 0, '%') : 'Weakest range' });
            const adap = G.isNum(d.scrAdap) && d.scrAdap > 0 ? (d.scrAdap - 1) * 100 : null;
            if (shows('scrAdap')) ID7.stat(cv, P, 1220, 52, 330, { label: 'Dosing correction', value: G.isNum(adap) ? (adap >= 0.5 ? '+' : '') + ID7.fmt(adap, 0) : null, unit: '%',
                color: G.isNum(adap) && Math.abs(adap) > ADAP_WARN ? P.warn : undefined,
                sub: !G.isNum(adap) ? (d.demo ? '' : why('scrAdap')) : Math.abs(adap) > ADAP_WARN ? 'Check the injector or the AdBlue' : 'Normal' });
            const km = adTrip ? S().dist - adTrip.km0 : 0, used = adTrip ? adTrip.g - adTrip.g0 : null;
            const cons = adTrip && km >= CONS_KM && used >= 0 ? used / AD_DENSITY / km * 1000 : null;
            const err = G.isNum(d.scrErr) && d.scrErr > 0, ready = G.isNum(d.scrReady) ? d.scrReady > 0 : null;
            const rows = [
                ['Efficiency per temperature range', bands.length ? [1, 2, 3].map((i) => (G.isNum(d['scrEta' + i]) && d['scrEta' + i] > 0 ? ID7.fmt(d['scrEta' + i], 0) : '--')).join(' / ') + ' %' : '--', ['scrEta1', 'scrEta2', 'scrEta3']],
                ['AdBlue consumption', G.isNum(cons) ? num(MI() ? cons * 1.609344 : cons, 2, MI() ? 'l/1000 mi' : 'l/1000 km') : G.isNum(d.adCons) ? num(d.adCons, 0, 'g') + ' since start' : '--', ['adCons']],
                ['AdBlue dosing', err ? 'SCR system fault' : ready === null ? '--' : ready ? 'Ready' : 'Not ready', ['scrReady', 'scrErr']],
                ['SCR catalyst / before it', num(T(d.scrT), 0, '') + ' / ' + num(T(d.tScr), 0, tU()), ['scrT', 'tScr']],
                ['AdBlue in the tank', num(T(d.adTankT), 0, tU()), ['adTankT']],
            ].filter((r) => shows(...r[2]));
            rows.forEach((r, i) => ID7.row(cv, P, 840, 252 + i * 48, 720, 48, r[0], r[1], { size: 22, valueColor: r[2][0] === 'scrReady' && err ? P.warn : undefined }));
        }

        /** An EGR valve: OPEN / CLOSED, its opening against the target. */
        function egr(cv, P, x, y, label, pos, target, k) {
            cv.text(label, x, y, 24, P.text2);
            const open = G.isNum(pos) ? pos >= EGR_OPEN : null;
            cv.text(open === null ? (snap.demo ? '--' : why(k)) : open ? 'Open' : 'Closed', x + 702, y, 22, open ? P.good : P.dim, { align: 'right' });
            ID7.value(cv, P, x, y + 52, pos, '%', 42);
            if (G.isNum(target)) cv.text('Target ' + num(target, 0, '%'), x + 702, y + 52, 20, P.dim, { align: 'right' });
            ID7.slantBar(cv, P, x, y + 70, 702, 22, { value: pos, min: 0, max: 100, mark: target, ticks: 4 });
        }

        function drawEngine(cv, P, d) {
            let ey = 84;
            if (shows('egrHp', 'egrHpSet')) { egr(cv, P, 64, ey, 'EGR valve, high pressure', d.egrHp, d.egrHpSet, 'egrHp'); ey += 180; }
            if (shows('egrLp', 'egrLpSet')) egr(cv, P, 64, ey, 'EGR valve, low pressure', d.egrLp, d.egrLpSet, 'egrLp');
            const amb = G.isNum(d.ambient) ? d.ambient : 1013;
            const bar = (v) => (G.isNum(v) ? (v - amb) / 1000 : null);
            const pair = (a, b, dec, unit) => num(a, dec) + (G.isNum(b) ? ' / ' + num(b, dec) : '') + ' ' + unit;
            const rows = [
                ['EGR rate', num(d.egrRate, 1, '%'), ['egrRate']],
                ['Fuel injected / requested', pair(d.fuel, d.fuelSet, 1, 'mg'), ['fuel', 'fuelSet']],
            ].filter((r) => shows(...r[2]));
            rows.forEach((r, i) => ID7.row(cv, P, 48, 420 + i * 44, 730, 44, r[0], r[1], { size: 21, valueSize: 23 }));

            cv.fillRect(820, 52, 1, 440, P.line);
            const right = [
                ['Rail pressure / target', pair(d.rail, d.railSet, 0, 'bar'), ['rail', 'railSet']],
                ['Boost / target', pair(bar(d.boost), bar(d.boostSet), 2, 'bar'), ['boost', 'boostSet']],
            ].filter((r) => shows(...r[2]));
            right.forEach((r, i) => ID7.row(cv, P, 840, 46 + i * 50, 720, 50, r[0], r[1], { size: 22 }));
            // injector quantity corrections, each under its cylinder (they come in firing order)
            if (!shows('inj1', 'inj2', 'inj3', 'inj4', 'inj5', 'inj6')) return;
            cv.text('Injector corrections (mg/stroke)', 856, 186, 22, P.dim);
            const inj = ['inj1', 'inj2', 'inj3', 'inj4', 'inj5', 'inj6'].map((k) => d[k]);
            const n = inj.slice(4).some((v) => G.isNum(v) && Math.abs(v) > 0.005) ? 6 : 4;
            // DDE 8.3: the learned corrections (FBC I parts, 5591-5596) come by cylinder number; the live FBC output
            // (5570-5575, zero off idle) and DDE 7's in firing order
            const ic = cands('inj1')[rd.pick.inj1 || 0], byCyl = !!(ic && ic.order === 'cyl') || !!snap.demo;
            const cyl = byCyl ? [1, 2, 3, 4, 5, 6].slice(0, n) : FIRING[n];
            const ix = 870, iw = 670, slot = iw / n, mid = 330, hh = 90, full = INJ_WARN * 1.5;
            cv.fillRect(ix, mid, iw, 2, P.scale);
            const order = cyl.map((c, i) => ({ c, v: inj[i] })).sort((a, b) => a.c - b.c);
            order.forEach((o, i) => {
                const cx = ix + slot * i + slot / 2, w = Math.min(60, slot * 0.45);
                if (G.isNum(o.v)) {
                    const hgt = G.clamp(Math.abs(o.v) / full, 0, 1) * hh, col = Math.abs(o.v) > INJ_WARN ? P.warn : P.silver[1];
                    cv.fillRect(cx - w / 2, o.v >= 0 ? mid - hgt : mid + 2, w, Math.max(2, hgt), col);
                    const t = ID7.fmt(o.v, 2);
                    cv.text((t[0] === '-' ? '' : '+') + t, cx, o.v >= 0 ? mid + 34 : mid - 14, 18, Math.abs(o.v) > INJ_WARN ? P.warn : P.text2, { align: 'center' });
                } else cv.text('--', cx, mid - 14, 18, P.dim, { align: 'center' });
                cv.text('Cyl ' + o.c, cx, 470, 18, P.dim, { align: 'center' });
            });
            if (!inj.some(G.isNum)) cv.text(snap.demo ? '' : why('inj1'), ix, 300, 20, P.dim);
            cv.text('Beyond +/- ' + INJ_WARN + ' mg marked', ix + iw, 500, 16, P.faint, { align: 'right' });
        }

        // Details: the values in groups, large enough to read while driving; a finger or the controller scrolls them
        const DETAIL_GROUPS = [
            ['Particulate filter', ['soot', 'sootMeas', 'sootSim', 'ash', 'loadPct', 'dp', 'flowRes', 'tDpf', 'tOxi', 'lifeKm']],
            ['Regenerations', ['distSince', 'timeSince', 'fuelSince', 'avgInterval', 'regens', 'avgStart', 'avgEnd', 'regenReq', 'interrupted', 'lock', 'opMode', 'pid8b']],
            ['AdBlue and SCR', ['adRange', 'adLevel', 'adMass', 'adQual', 'adCons', 'adTankT', 'scrT', 'tScr', 'scrEff', 'scrEta1', 'scrEta2', 'scrEta3',
                'scrThr1', 'scrThr2', 'scrThr3', 'scrAdap', 'scrReady', 'scrErr']],
            ['EGR, air and boost', ['egrHp', 'egrHpSet', 'egrLp', 'egrLpSet', 'egrRate', 'air', 'airSet', 'boost', 'boostSet', 'ambient']],
            ['Injection', ['fuel', 'fuelSet', 'rail', 'railSet', 'inj1', 'inj2', 'inj3', 'inj4', 'inj5', 'inj6']],
        ];
        const DET_TOP = 44, DET_GROUP_H = 58, DET_ROW_H = 56, DET_COL_W = 750, DET_COLS = [40, 810];
        let detScroll = 0, detMax = 0, detTurnT = 0, detCanScroll = false;   // detCanScroll: the kit scrolls pages (ui.onScroll)
        /** Scroll Details by dy px (+ = further down); false at its end already. */
        function detailScroll(dy) {
            const y = G.clamp(detScroll + dy, 0, detMax);
            if (Math.abs(y - detScroll) < 0.5) return false;
            detScroll = y; detTurnT = Date.now();
            return true;                                // (the kit draws the page again)
        }
        function detailValue(k, d) {
            const v = d[k];
            if (G.isNum(v)) return { text: G.fmt(v, Math.abs(v) < 10 && v % 1 ? 2 : Math.abs(v) < 1000 && v % 1 ? 1 : 0) + (UNITS[k] ? ' ' + UNITS[k] : ''), ok: true };
            if (d.demo) return { text: '--' };
            const c = cands(k)[rd.pick[k] || 0], r = c && rd.raws[rd.key(c)];
            // no value: the identifier and why, as the diagnosis needs it
            return { text: r ? (r.bytes ? r.bytes.split(' ').slice(3, 9).join(' ') : r.why) : 'not asked yet', did: c ? (c.ecu === 11 ? '0B ' : '') + DidReader.label(c) : '' };
        }
        function drawDetails(cv, P, d) {
            const s = link.stats;
            const fam = d.demo ? 'demo' : family ? family + (verified() ? '' : ' (read as DDE 8.3, unverified)') : 'identifying...';
            const grouped = [].concat(...DETAIL_GROUPS.map((g) => g[1]));
            const groups = DETAIL_GROUPS.concat([['Other', ALL.filter((k) => grouped.indexOf(k) < 0)]])
                .map((g) => [g[0], g[1].filter((k) => NAMES[k] && !hidden(k))]).filter((g) => g[1].length);
            const nHidden = ALL.filter(hidden).length;
            const conn = [
                ['Engine unit', '0x12' + (ddeIndex ? '  ' + ddeIndex : '') + '  ' + fam],
                d.demo || scrFamily === undefined ? null : ['AdBlue unit', '0x0B' + (scrIndex ? '  ' + scrIndex + (scrFamily ? ' (' + scrFamily.toUpperCase() + ')' : ' (not known)') : '  no answer')],
                ['Link', (link.ready ? link.available ? 'Link up' : 'Link down' : link.error || 'Connecting')],
                ['Requests / replies / no answer', s.sent + ' / ' + s.replies + ' / ' + s.missed],
                nHidden ? ['Values hidden (Settings)', String(nHidden)] : null,
            ].filter(Boolean);
            // the layout: a group's title across, its values two to a line
            const items = [];
            let y = 0;
            const addGroup = (title, rows) => {
                items.push({ title, y }); y += DET_GROUP_H;
                rows.forEach((r, i) => items.push(Object.assign({ y: y + Math.floor(i / 2) * DET_ROW_H, col: i % 2 }, r)));
                y += Math.ceil(rows.length / 2) * DET_ROW_H + 10;
            };
            groups.forEach((g) => addGroup(g[0], g[1].map((k) => Object.assign({ label: NAMES[k] }, detailValue(k, d)))));
            addGroup('Connection', conn.map((c) => ({ label: c[0], text: c[1], ok: true })));
            const viewH = H - DET_TOP;
            detMax = Math.max(0, y - viewH);
            // without a finger or the controller to scroll it (no kit screen): it moves on by itself, a screen every 8 s
            if (!detCanScroll && Date.now() - detTurnT > 8000) { detTurnT = Date.now(); detScroll = detScroll >= detMax ? 0 : Math.min(detMax, detScroll + viewH - DET_ROW_H); }
            detScroll = G.clamp(detScroll, 0, detMax);
            if (cv.clip) cv.clip(0, DET_TOP, W, viewH);
            items.forEach((it) => {
                const yy = DET_TOP + it.y - detScroll;
                if (yy > H || yy + DET_GROUP_H < DET_TOP) return;
                if (it.title) {
                    cv.text(it.title, 52, yy + 40, 27, P.text);
                    cv.fillRect(40, yy + DET_GROUP_H - 6, 1520, 2, P.accent);
                    return;
                }
                const x = DET_COLS[it.col];
                cv.text(it.label, x + 12, yy + 36, 24, P.text2);
                if (it.did) cv.text(it.did, x + 12, yy + 54, 14, P.faint);
                cv.text(it.text, x + DET_COL_W - 12, yy + 37, 27, it.ok ? P.text : P.dim, { align: 'right' });
                cv.fillRect(x, yy + DET_ROW_H - 1, DET_COL_W, 1, P.line);
            });
            if (cv.noclip) cv.noclip();
            // the scroll bar, and where a finger or the controller scrolls (cv.scroll: the kit's)
            if (detMax > 0) {
                const bh = Math.max(40, viewH * viewH / (viewH + detMax)), by = DET_TOP + (viewH - bh) * detScroll / detMax;
                cv.roundRect(1582, DET_TOP + 4, 6, viewH - 8, 3, P.line);
                cv.roundRect(1582, by + 4, 6, bh - 8, 3, P.text2);
                cv.scroll = { y: DET_TOP, bar: { x: 1582, y: by + 4, w: 6, h: bh - 8 } };
            }
        }

        function drawRegeneration(cv, P, d, req) {
            cv.text('What a regeneration needs', 40, 65, 25, P.text);
            const items = [
                ['Engine coolant', num(T(d.coolant), 0, tU()), 'Needs: over ' + Math.round(T(RegenRequest.WARM_C)) + ' ' + tU()],
                ['Exhaust before DPF', num(T(d.tDpf), 0, tU()), 'Runs at about ' + Math.round(T(600)) + ' ' + tU()],
                ['Since the last regeneration', dist(d.distSince, 1), 'Soot ' + num(d.soot, 1, 'g') + (G.isNum(d.loadPct) ? ' (' + Math.round(d.loadPct) + ' %)' : '')],
                ['Regenerations blocked', G.isNum(d.lock) ? (d.lock === 1 ? 'Yes' : 'No') : '--', 'Needs: No'],
            ];
            items.forEach((a, i) => {
                const x = 40 + (i % 2) * 465, y = 90 + Math.floor(i / 2) * 175;
                cv.fillRect(x, y, 435, 1, P.line);
                cv.text(a[0], x, y + 35, 23, P.dim);
                cv.text(a[1], x, y + 95, 43, P.text);
                cv.text(a[2], x, y + 135, 20, P.dim);
            });
            cv.text('Then 20-30 min at a steady 60 km/h or more, without switching the engine off.', 40, 470, 20, P.dim);
            cv.text('Fuel not on reserve, no exhaust or sensor faults stored.', 40, 498, 20, P.dim);
            cv.fillRect(975, 52, 1, 440, P.line);
            cv.text('Request a regeneration', 1010, 85, 25, P.warn);
            cv.text('Sends one write to the engine unit (2E 5F B4,', 1010, 130, 20, P.dim);
            cv.text('as BimmerLink): it then counts one as due and', 1010, 156, 20, P.dim);
            cv.text('runs it as soon as the driving allows.', 1010, 182, 20, P.dim);
            const label = req.phase === 'armed' ? 'Confirm: send the request' : req.phase === 'sending' ? 'Sending...' : 'Request regeneration';
            const off = !!req.blocked && req.phase !== 'armed';
            cv.roundRect(1010, 300, 535, 78, 8, off ? '#3a3a3a' : req.phase === 'armed' ? '#b3541e' : '#861546');
            cv.text(label, 1277, 350, 27, off ? P.dim : '#ffffff', { align: 'center' });
            if (cv.own) cv.target(1010, 300, 535, 78, req.onPress, 'request-regen');
            const msg = req.phase === 'sent' ? (d.demo ? 'Demo: nothing was sent.' : 'Accepted. Keep driving: it starts once the conditions allow.')
                : req.phase === 'failed' ? 'Not sent: ' + req.why : req.phase === 'armed' ? 'Press again within 10 s to send it.' : req.blocked ? req.blocked : 'Press, then confirm.';
            cv.text(msg, 1010, 420, 21, req.phase === 'sent' ? P.good : req.phase === 'failed' ? P.warn : P.dim);
            cv.text('Use at your own risk. Not tried on every engine unit.', 1010, 498, 18, P.faint);
        }

        return { attach(view) {
        const ctx = view, ui = view.ui;
        // the regeneration request (Regeneration page): '' -> armed (10 s) -> sending -> sent / failed
        const rq = new RegenRequest({ signals: ctx.signals, log });
        const req = { phase: '', why: '', until: 0, blocked: null };
        const resetForce = () => { if (req.phase !== 'sending') { req.phase = ''; req.why = ''; } };
        const liveNow = () => !!(link.available && lastReal && mono() - lastReal < 15000);
        req.onPress = () => {
            if (page !== REGEN_PAGE || !settings.get('experimentalRegen') || req.phase === 'sending') return;
            const d = snap;
            const blocked = rq.blocked({ family, live: liveNow(), running: running(), lock: d.lock, coolant: d.coolant, demo: d.demo });
            if (req.phase !== 'armed' || req.until < mono()) {
                if (blocked) { req.phase = 'failed'; req.why = blocked; } else { req.phase = 'armed'; req.until = mono() + 10000; }
                return render();
            }
            if (blocked) { req.phase = 'failed'; req.why = blocked; return render(); }
            req.phase = 'sending';
            rq.send(family, d.demo).then((res) => {
                if (res.ok) { req.phase = 'sent'; askedUntil = mono() + 3600000; wantSlow = true; } else { req.phase = 'failed'; req.why = res.why; }
                render();
            });
            return render();
        };
        const refreshForeground = () => {
            const was = foreground;
            foreground = ['MAIN','SETTINGS'].some(n => ui.isVisible(n) && (!ui.hasFocus || ui.hasFocus(n)));
            if (!foreground) resetForce();
            refreshPolicy();
            // back on screen: read now, not at the end of a slower background interval
            if (foreground && !was) naCheckAt = 0;              // the pages' hidden values: asked again now (the background skips them)
            if (foreground && !was && !polling && !paused) { wantSlow = true; schedule(0); }
        };
        ui.onVisible(refreshForeground);
        // the kit's page scrolling (a finger dragged on the page, the controller turned on it) is ctx.onScroll, not ui's
        detCanScroll = typeof ctx.onScroll === 'function';
        if (detCanScroll) ctx.onScroll((dy) => (page === DETAILS_PAGE ? detailScroll(dy) : false));
        if (ui.onFocus) ui.onFocus(refreshForeground);
        refreshForeground();
        if (ctx.settingsRow) ctx.settingsRow({label:'Cluster Render status',value:()=>cluster.status()});
        // the pages shown (their indexes in PAGES / DRAW): AdBlue and Engine only while one of their values is there
        const shownPages = () => PAGES.concat(settings.get('experimentalRegen') ? ['Regeneration'] : [])
            .map((n, i) => i).filter((i) => !PAGE_OWN[i] || shows(...PAGE_OWN[i]));
        const pages = () => shownPages().map((i) => (i === REGEN_PAGE ? 'Regeneration' : PAGES[i]));
        const DRAW = [drawOverview, drawLive, drawHistory, drawAdblue, drawEngine, drawDetails];
        /* ---------- screen ---------- */
        let page = 0;
        async function render() {
            const P = ID7.palette(settings.get('accent')), d = snap;
            const cv = ctx.canvas(W, H).clear(P.bg);
            if (shownPages().indexOf(page) < 0) page = 0;
            viewPage = page;
            if (page === REGEN_PAGE) {
                if (req.phase === 'armed' && req.until < mono()) req.phase = '';
                req.blocked = rq.blocked({ family, live: liveNow(), running: running(), lock: d.lock, coolant: d.coolant, demo: d.demo });
                drawRegeneration(cv, P, d, req);
            } else {
                resetForce();
                DRAW[page](cv, P, d);
            }
            if (cv.chrome) {
                // full-screen layout: the kit's header with the pages as tabs
                G.frame(cv, P, pages(), shownPages().indexOf(page), [d.demo && { text: 'DEMO' }, running() && { text: 'REGENERATING', color: P.heat }, requested(d) && { text: 'REQUESTED', color: P.warn }]);
            } else {
                // iDrive layout: the HMI's title is over the page; the badges go top right of the page
                // (a running regeneration: Overview says so in its status, the other pages here)
                let xr = 1560;
                if (running() && page !== 0) {
                    const s = 'Regeneration running  ' + dur((mono() - regen.t0) / 1000);
                    cv.text(s, xr, 30, 20, '#FC9D03', { align: 'right' });
                    xr -= cv.textWidth(s, 20) + 18;
                    cv.circle(xr, 23, 5, P.heat);
                    xr -= 22;
                }
                if (d.demo) ID7.pill(cv, P, xr, 9, 'DEMO');
            }
            return ui.image('MAIN_GFX', cv);
        }
        // go(i): page i of PAGES (the bar's buttons); a tab is the i-th of the pages shown
        const go = (i) => {
            if (shownPages().indexOf(i) >= 0 && i !== page) { page = i; viewPage = i; wantSlow = true; if (!polling && !paused) schedule(0); }
            return render();
        };
        BUTTONS.forEach((b, i) => {
            ui.onClick(b, () => go(i));
            ctx.hideButton(b);
        });
        ctx.onTab((t) => go(shownPages()[t]));
        settings.onChange((k) => { if (k === 'sootMax' && demo) demo.thr = threshold(); if (k === 'demo') { regen = null; } if (k === 'experimentalRegen') { if (!settings.get(k) && page === REGEN_PAGE) page = 0; } });
        // every screen refresh (60 fps) with the GPU renderer; 4 fps in software (PNG frames)
        ctx.loop('MAIN', 4, render);
        snap = data();
        render().then(() => log.info('first frame done')).catch((e) => log.warn('first render: ' + e));
        } };
    },
    async start(ctx) {
        // PC tools use start directly; the real kit supplies the single background instance.
        const engine = ctx.background || await this.background(ctx);
        engine.attach(ctx);
    },
});
