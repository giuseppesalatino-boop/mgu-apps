'use strict';
/**
 * M-View Test 0.3 - drive the M instrument view from the head unit over SOME/IP.
 *
 * Fix vs 0.2: the untouched members of a command struct must carry each enum's
 * own "no action" value (KEINE_AENDERUNG / NO_CHANGE / KEINE_BEDIENUNG /
 * NICHT_GENUTZT), NOT SIGNAL_UNBEFUELLT. SIGNAL_UNBEFUELLT means "signal not
 * populated": the provider acks the SOME/IP set at transport (-> "accepted") but
 * drops the command as malformed, so nothing changes - which is exactly what 0.2
 * did on every button. The base maps below carry the right no-op per member; a
 * write clones one and overrides only the field it drives.
 *
 * Levers:
 *   - KombiIF.operationConfigKombi preselect = M_ANSICHT  (ask the cluster for
 *     the M instrument view directly)
 *   - MDrive.mSystem.controlMModeSetup = MMODE1/2         (the M1/M2 preset)
 *   - MDrive.operationMSystemsMDrive.operationMSystemsFahrmodusMDrive = FAHRMODUS1
 *
 * Liveness: MDrive.controlDisplayMSystems.controlDisplayEngineMode (the field
 * Redline reads) shows the M-System provider is producing data. Modustafel is
 * controlDisplayMSystemsMDrive - transient, only while a mode board is up.
 *
 * "Send to cluster" is off by default. Writes are volatile (dropped at the next
 * terminal-15 cycle).
 */
const mgu = require('./kit/mgu');
const G = require('./kit/gauges');

const IF_KOMBI = 'de.bmw.infotainment.KombiIF';
const IF_MDRIVE = 'de.bmw.infotainment.misc.MDrive';
const IF_FES = 'de.bmw.infotainment.drivingexcitement.FES';

/* Base command structs: every member at its OWN "no action" value. */
const KOMBI_NOOP = {
    operationActivationInstrumentPackContent2: 2147483647,
    operationActivationPreselectInstrumentPack2: 'KEINE_AENDERUNG',
    operationNavigationDisplayType: 'KEINE_AENDERUNG',
    brightnessOffsetInstrumentPack2: 'KEINE_AENDERUNG',
    operationEntertainmentSTGDisplay: 'KEINE_AENDERUNG',
    operationDZMorPowermeterDisplay: 'KEINE_AENDERUNG',
};
const MSYS_NOOP = {
    controlAllWheelSetup: 'KEINE_AENDERUNG',
    controlEPSSetup: 'KEINE_AENDERUNG',
    controlVDCSetup: 'KEINE_AENDERUNG',
    controlEngineSetup: 'KEINE_AENDERUNG',
    controlASRSetup: 'KEINE_AENDERUNG',
    controlDrivingModeInquiry: 'KEINE_AENDERUNG',
    controlBrakePedalSetup: 'KEINE_AENDERUNG',
    controlDriftSupportLevelSetup: 'NICHT_GENUTZT',
    controlDriftMControlPlusTractionLevelSetup: 'NICHT_GENUTZT',
    controlDriftMControlPlusBrakeBalanceLevelSetup: 'NICHT_GENUTZT',
    controlDriftSetup: 'KEINE_AENDERUNG',
    controlDriftReset: 'KEINE_BEDIENUNG',
    controlDriftRecording: 'KEINE_BEDIENUNG',
    controlMModeSetup: 'NO_CHANGE',
};
const OPM_NOOP = {
    operationMSystemsDriftAufzeichnungMDrive: 'KEINE_BEDIENUNG',
    operationMSystemsDriftResetMDrive: 'KEINE_BEDIENUNG',
    operationMSystemsFahrmodusDriftMDrive: 'KEINE_BEDIENUNG',
    operationMSystemsFahrmodusINQYMDrive: 'KEINE_BEDIENUNG',
    operationMSystemsTRCLMDrive: 'KEINE_AENDERUNG',
    operationMSystemsBBLMDrive: 'KEINE_AENDERUNG',
    operationMSystemsAWMDrive: 'KEINE_AENDERUNG',
    operationMSystemsBRPDMDrive: 'KEINE_AENDERUNG',
    operationMSystemsENGMDrive: 'KEINE_AENDERUNG',
    operationMSystemsVDCMDrive: 'KEINE_AENDERUNG',
    operationMSystemsEPSMDrive: 'KEINE_AENDERUNG',
    operationMSystemsADRMDrive: 'KEINE_AENDERUNG',
    operationMSystemsRECUMDrive: 'KEINE_AENDERUNG',
    operationMSystemsFahrmodusMDrive: 'KEIN_FAHRMODUS',
    operationMSystemsDLMDrive: 'NO_CHANGE',
    operationMSystemsSOUMDrive: 'NO_CHANGE',
};
const withField = (base, field, value) => Object.assign({}, base, { [field]: value });

mgu.run({
    async start(ctx) {
        const log = ctx.log;
        const st = {
            kombiUp: false, preselect: null,
            mdriveUp: false, engineMode: null, modustafel: null,
            drive: null, last: 'ready', result: '',
        };
        const armed = () => ctx.settings.get('arm') === 'on';

        const kombi = await ctx.signals.watch(IF_KOMBI, '1', {
            statusConfigurationKombi5: (v) => {
                const p = v && v.statusActivationPreselectInstrumentPack2;
                if (p !== undefined) st.preselect = p;
            },
        }, log);
        st.kombiUp = !!(kombi && kombi.proxy);
        if (kombi && kombi.error) log.warn('KombiIF: ' + kombi.error);

        const mdrive = await ctx.signals.watch(IF_MDRIVE, '1', {
            controlDisplayMSystems: (v) => { const m = v && v.controlDisplayEngineMode; if (m !== undefined) st.engineMode = fmt(m); },
            controlDisplayMSystemsMDrive: (v) => { const m = v && v.controlDisplayMSystemsModustafelMDrive; if (m !== undefined) st.modustafel = m; },
        }, log);
        if (mdrive && mdrive.error) log.warn('MDrive: ' + mdrive.error);
        if (mdrive && mdrive.proxy) ctx.signals.onAvailable(mdrive.proxy, (up) => { st.mdriveUp = !!up; });

        await ctx.signals.watch(IF_FES, '1', {
            statusFESVehicleDynamicSwitchHMI: (v) => { st.drive = fmt(v); },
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

        const kombiPreselect = (val, label) =>
            write(kombi, 'operationConfigKombi', withField(KOMBI_NOOP, 'operationActivationPreselectInstrumentPack2', val), label, false);

        ctx.ui.onClick('BTN_MVIEW', () => kombiPreselect('BEDIENUNG_RADIOBUTTON_M_ANSICHT_AKTIV', 'KombiIF M view'));
        ctx.ui.onClick('BTN_STD', () => kombiPreselect('BEDIENUNG_RADIOBUTTON_STANDARD_AKTIV', 'KombiIF Standard'));
        ctx.ui.onClick('BTN_INDIV', () => kombiPreselect('BEDIENUNG_RADIOBUTTON_INDIVIDUAL_AKTIV', 'KombiIF Individual'));
        ctx.ui.onClick('BTN_M1', () => write(mdrive, 'mSystem', withField(MSYS_NOOP, 'controlMModeSetup', 'MMODE1'), 'mSystem M1', true));
        ctx.ui.onClick('BTN_FM1', () => write(mdrive, 'operationMSystemsMDrive', withField(OPM_NOOP, 'operationMSystemsFahrmodusMDrive', 'FAHRMODUS1'), 'Fahrmodus 1', true));

        ctx.loop('MAIN', 10, () => {
            const t = ctx.theme();
            const cv = ctx.canvas(1600, 520).clear(t.bg);
            G.frame(cv, t, ['M-View Test'], 0, [{ text: armed() ? 'ARMED' : 'SAFE' }]);
            const x = 80;
            let y = 112;
            const line = (k, v, warn) => {
                cv.text(k, x, y, 28, t.dim, { font: 'label' });
                cv.text(String(v), x + 540, y, 28, warn ? t.warn : t.text, { font: 'bold' });
                y += 48;
            };
            line('MDrive provider (M-System)', st.mdriveUp ? 'AVAILABLE' : 'absent', !st.mdriveUp);
            line('M-System engine mode (live)', st.engineMode == null ? '-' : st.engineMode);
            line('Modustafel (M-View shown)', st.modustafel == null ? '-' : st.modustafel);
            line('Cluster preselect now', st.preselect == null ? '-' : st.preselect);
            line('Driving-mode switch (FES)', st.drive == null ? '-' : st.drive);
            line('Last action', st.last);
            line('Result', st.result || '-');
            return ctx.ui.image('MAIN_GFX', cv);
        });

        log.info('M-View Test 0.3 started; armed=' + armed());
    },
});

function fmt(v) {
    if (v == null) return '-';
    if (typeof v === 'object') { const k = Object.keys(v)[0]; return k ? k + '=' + v[k] : JSON.stringify(v); }
    return String(v);
}
