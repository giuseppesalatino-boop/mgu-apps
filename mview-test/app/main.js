'use strict';
/**
 * M-View Test 0.6 - observatory + command bench + context diagnostics.
 *
 * Ground truth: Vehicle2.statusDisplayKombi.statusDisplayInstrumentPackM reports
 * the cluster's real view state (STANDARD_VIEW / M_VIEW / M_VIEW_PLUS). Read-only.
 *
 * What 0.4 established: the KombiIF write LANDS (0.3 toggled dual km/h+mph because
 * operationActivationInstrumentPackContent2 is a raw UInt32 content bitmask, not a
 * no-op). 0.4+ does read-modify-write of content2 and moves only the preselect.
 * But a single preselect=M_ANSICHT does NOT flip the view. Two candidate causes:
 *   A) WRITE RACE - the HU keeps re-asserting INDIVIDUAL and overwrites our one shot.
 *   B) CONTEXT GATE - the cluster refuses M_ANSICHT until M context is "available".
 *
 * 0.5 adds the instrument to tell A from B, plus a passive event probe:
 *   - HOLD M 10s: re-sends preselect=M_ANSICHT at 5 Hz for 10 s. If VIEW STATE ever
 *     shows M_VIEW during the window => race (A). If it never does => gate (B).
 *   - RESET COUNTERS: zeroes the per-interface event counters; then press the
 *     tunnel Sport/Comfort button and watch which line ticks + its enum => that is
 *     the signal the cluster actually consumes to drive the view.
 *   - also reads MDrive modustafel (FAHRMODUSTAFEL*) - a strong M-context tell.
 *
 * Writes are volatile (dropped at the next terminal-15 cycle).
 */
const mgu = require('./kit/mgu');
const G = require('./kit/gauges');

const IF_KOMBI = 'de.bmw.infotainment.KombiIF';
const IF_MDRIVE = 'de.bmw.infotainment.misc.MDrive';
const IF_FES = 'de.bmw.infotainment.drivingexcitement.FES';
const IF_VEH2 = 'de.bmw.infotainment.vehicle.Vehicle2';

const U32_UNFILLED = 4294967295;   // 0xFFFFFFFF, used only if content2 unknown
const HOLD_MS = 10000;

const KOMBI_SIBLINGS = {
    operationNavigationDisplayType: 'KEINE_AENDERUNG',
    brightnessOffsetInstrumentPack2: 'KEINE_AENDERUNG',
    operationEntertainmentSTGDisplay: 'KEINE_AENDERUNG',
    operationDZMorPowermeterDisplay: 'KEINE_AENDERUNG',
};
const MSYS_NOOP = {
    controlAllWheelSetup: 'KEINE_AENDERUNG', controlEPSSetup: 'KEINE_AENDERUNG',
    controlVDCSetup: 'KEINE_AENDERUNG', controlEngineSetup: 'KEINE_AENDERUNG',
    controlASRSetup: 'KEINE_AENDERUNG', controlDrivingModeInquiry: 'KEINE_AENDERUNG',
    controlBrakePedalSetup: 'KEINE_AENDERUNG', controlDriftSupportLevelSetup: 'NICHT_GENUTZT',
    controlDriftMControlPlusTractionLevelSetup: 'NICHT_GENUTZT',
    controlDriftMControlPlusBrakeBalanceLevelSetup: 'NICHT_GENUTZT',
    controlDriftSetup: 'KEINE_AENDERUNG', controlDriftReset: 'KEINE_BEDIENUNG',
    controlDriftRecording: 'KEINE_BEDIENUNG', controlMModeSetup: 'NO_CHANGE',
};
const OPM_NOOP = {
    operationMSystemsDriftAufzeichnungMDrive: 'KEINE_BEDIENUNG', operationMSystemsDriftResetMDrive: 'KEINE_BEDIENUNG',
    operationMSystemsFahrmodusDriftMDrive: 'KEINE_BEDIENUNG', operationMSystemsFahrmodusINQYMDrive: 'KEINE_BEDIENUNG',
    operationMSystemsTRCLMDrive: 'KEINE_AENDERUNG', operationMSystemsBBLMDrive: 'KEINE_AENDERUNG',
    operationMSystemsAWMDrive: 'KEINE_AENDERUNG', operationMSystemsBRPDMDrive: 'KEINE_AENDERUNG',
    operationMSystemsENGMDrive: 'KEINE_AENDERUNG', operationMSystemsVDCMDrive: 'KEINE_AENDERUNG',
    operationMSystemsEPSMDrive: 'KEINE_AENDERUNG', operationMSystemsADRMDrive: 'KEINE_AENDERUNG',
    operationMSystemsRECUMDrive: 'KEINE_AENDERUNG', operationMSystemsFahrmodusMDrive: 'KEIN_FAHRMODUS',
    operationMSystemsDLMDrive: 'NO_CHANGE', operationMSystemsSOUMDrive: 'NO_CHANGE',
};
const withField = (base, field, value) => Object.assign({}, base, { [field]: value });
const clock = () => new Date().toTimeString().slice(0, 8);
const isMView = (s) => s != null && String(s).indexOf('M_VIEW') >= 0;

mgu.run({
    async start(ctx) {
        const log = ctx.log;
        const st = {
            viewState: null, preselect: null, content2: null,
            engineMode: null, popup: null, modustafel: null, mdriveUp: false,
            drive: null, fesReq: null, last: 'ready', result: '',
            holdUntil: 0, holdSaw: false, holdResult: '-',
            ev: { kombi: 0, view: 0, mdrive: 0, modus: 0, fes: 0 }, lastChange: '-',
        };
        const armed = () => ctx.settings.get('arm') === 'on';
        const bump = (key, label, detail) => {
            st.ev[key] = (st.ev[key] || 0) + 1;
            st.lastChange = clock() + ' ' + label + (detail ? ' = ' + detail : '');
        };

        const kombi = await ctx.signals.watch(IF_KOMBI, '1', {
            statusConfigurationKombi5: (v) => {
                if (v && v.statusActivationPreselectInstrumentPack2 !== undefined) st.preselect = fmt(v.statusActivationPreselectInstrumentPack2);
                if (v && typeof v.statusActivationInstrumentPackContent2 === 'number') st.content2 = v.statusActivationInstrumentPackContent2;
                bump('kombi', 'KombiIF preselect', st.preselect);
            },
        }, log);
        if (kombi && kombi.error) log.warn('KombiIF: ' + kombi.error);

        await ctx.signals.watch(IF_VEH2, '1', {
            statusDisplayKombi: (v) => {
                if (v && v.statusDisplayInstrumentPackM !== undefined) {
                    st.viewState = fmt(v.statusDisplayInstrumentPackM);
                    if (isMView(st.viewState) && Date.now() < st.holdUntil + 600) st.holdSaw = true;
                    bump('view', 'VIEW STATE', st.viewState);
                }
            },
        }, log);

        const mdrive = await ctx.signals.watch(IF_MDRIVE, '1', {
            controlDisplayMSystems: (v) => {
                if (v && v.controlDisplayEngineMode !== undefined) st.engineMode = fmt(v.controlDisplayEngineMode);
                if (v && v.controlDisplayPopUpInstrumentPackInformation !== undefined) st.popup = fmt(v.controlDisplayPopUpInstrumentPackInformation);
                bump('mdrive', 'MDrive controlDisplay', st.engineMode);
            },
            controlDisplayMSystemsMDrive: (v) => {
                if (v && v.controlDisplayMSystemsModustafelMDrive !== undefined) {
                    st.modustafel = fmt(v.controlDisplayMSystemsModustafelMDrive);
                    bump('modus', 'MDrive modustafel', st.modustafel);
                }
            },
        }, log);
        if (mdrive && mdrive.error) log.warn('MDrive: ' + mdrive.error);
        if (mdrive && mdrive.proxy) ctx.signals.onAvailable(mdrive.proxy, (up) => { st.mdriveUp = !!up; });

        await ctx.signals.watch(IF_FES, '1', {
            statusFESVehicleDynamicSwitchHMI: (v) => {
                st.drive = fmt(v && v.actualValueModeDrivingExperience);
                if (v && v.requestSwitchDrivingExperienceInstrumentPackDisplay !== undefined) {
                    st.fesReq = fmt(v.requestSwitchDrivingExperienceInstrumentPackDisplay);
                }
                bump('fes', 'FES switch-req', st.fesReq);
            },
        }, log);

        function write(proxyRes, field, value, label, needProvider) {
            st.last = label;
            if (!proxyRes || !proxyRes.proxy) { st.result = label + ': interface absent'; log.warn(st.result); return; }
            if (needProvider && !st.mdriveUp) { st.result = 'MDrive provider NOT available'; log.warn(st.result); return; }
            if (!armed()) { st.result = 'disarmed (would send ' + label + ')'; log.info('SIM ' + label); return; }
            st.result = 'sending ' + label + ' ...';
            log.info('set ' + field + ' <- ' + label);
            Promise.resolve()
                .then(() => ctx.signals.set(proxyRes.proxy, field, value))
                .then(() => { st.result = label + ': accepted'; log.info(st.result); },
                      (e) => { st.result = label + ': ' + (e && e.message || e); log.warn('set: ' + st.result); });
        }

        const buildCfg = (val) => Object.assign({
            operationActivationInstrumentPackContent2: (st.content2 != null ? st.content2 : U32_UNFILLED),
            operationActivationPreselectInstrumentPack2: val,
        }, KOMBI_SIBLINGS);

        /* Single-shot preselect (read-modify-write of content2). */
        const kombiPreselect = (val, label) => write(kombi, 'operationConfigKombi', buildCfg(val), label, false);

        /* Silent 5 Hz re-send used only during the hold window. */
        const holdTick = () => {
            if (Date.now() >= st.holdUntil) return;
            if (!armed() || !kombi || !kombi.proxy) return;
            Promise.resolve()
                .then(() => ctx.signals.set(kombi.proxy, 'operationConfigKombi', buildCfg('BEDIENUNG_RADIOBUTTON_M_ANSICHT_AKTIV')))
                .catch((e) => { st.holdResult = 'send error: ' + (e && e.message || e); });
        };

        ctx.ui.onClick('BTN_MVIEW', () => kombiPreselect('BEDIENUNG_RADIOBUTTON_M_ANSICHT_AKTIV', 'KombiIF M view'));
        ctx.ui.onClick('BTN_HOLD', () => {
            if (!armed()) { st.holdResult = 'arm first (Settings)'; st.last = 'Hold M'; return; }
            st.holdUntil = Date.now() + HOLD_MS;
            st.holdSaw = false;
            st.holdResult = 'holding M_ANSICHT @5Hz...';
            st.last = 'Hold M 10s';
            log.info('HOLD M_ANSICHT started for ' + HOLD_MS + 'ms');
        });
        ctx.ui.onClick('BTN_PROBE', () => {
            st.ev = { kombi: 0, view: 0, mdrive: 0, modus: 0, fes: 0 };
            st.lastChange = clock() + ' counters reset - now press tunnel Sport/Comfort';
            st.last = 'Probe reset';
            log.info('event counters reset');
        });
        ctx.ui.onClick('BTN_M1', () => write(mdrive, 'mSystem', withField(MSYS_NOOP, 'controlMModeSetup', 'MMODE1'), 'mSystem M1', true));
        ctx.ui.onClick('BTN_FM1', () => write(mdrive, 'operationMSystemsMDrive', withField(OPM_NOOP, 'operationMSystemsFahrmodusMDrive', 'FAHRMODUS1'), 'Fahrmodus 1', true));

        /* 5 Hz hold sender. */
        ctx.loop('HOLD', 5, () => {
            holdTick();
            if (st.holdUntil && Date.now() >= st.holdUntil && st.holdResult.indexOf('holding') === 0) {
                st.holdResult = st.holdSaw ? 'RACE: view reached M_VIEW under hold' : 'GATE: view never left ' + (st.viewState || '?');
                st.holdUntil = 0;
                log.info('HOLD done: ' + st.holdResult);
            }
        });

        ctx.loop('MAIN', 10, () => {
            const t = ctx.theme();
            const cv = ctx.canvas(1600, 760).clear(t.bg);
            const holding = Date.now() < st.holdUntil;
            G.frame(cv, t, ['M-View Test'], 0, [{ text: holding ? 'HOLDING' : (armed() ? 'ARMED' : 'SAFE') }]);
            const x = 80;
            let y = 112;
            const line = (k, v, hot) => {
                cv.text(k, x, y, 28, t.dim, { font: 'label' });
                cv.text(String(v), x + 620, y, 28, hot ? t.warn : t.text, { font: 'bold' });
                y += 46;
            };
            line('VIEW STATE (truth)', st.viewState == null ? '-' : st.viewState, isMView(st.viewState));
            line('Cluster preselect now', st.preselect == null ? '-' : st.preselect);
            line('Content2 bitmask', st.content2 == null ? '-' : ('0x' + (st.content2 >>> 0).toString(16)));
            line('M-System engine mode', st.engineMode == null ? '-' : st.engineMode);
            line('M modustafel', st.modustafel == null ? '-' : st.modustafel, st.modustafel && String(st.modustafel).indexOf('FAHRMODUSTAFEL') >= 0);
            line('M1/M2 popup info', st.popup == null ? '-' : st.popup);
            line('Driving-mode (FES)', st.drive == null ? '-' : st.drive);
            line('FES switch-req (0xB50D)', st.fesReq == null ? '-' : st.fesReq, st.fesReq && String(st.fesReq).indexOf('ANZEIGEN') >= 0 && String(st.fesReq).indexOf('NICHT') < 0);
            line('HOLD result', st.holdResult, st.holdResult.indexOf('RACE') === 0);
            line('Events K/V/MD/MT/F', st.ev.kombi + ' / ' + st.ev.view + ' / ' + st.ev.mdrive + ' / ' + st.ev.modus + ' / ' + st.ev.fes);
            line('Last change', st.lastChange);
            line('Last / Result', st.last + '  |  ' + (st.result || '-'));
            return ctx.ui.image('MAIN_GFX', cv);
        });

        log.info('M-View Test 0.6 started; armed=' + armed());
    },
});

function fmt(v) {
    if (v == null) return '-';
    if (typeof v === 'object') { const k = Object.keys(v)[0]; return k ? k + '=' + v[k] : JSON.stringify(v); }
    return String(v);
}
