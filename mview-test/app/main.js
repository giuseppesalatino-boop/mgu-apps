'use strict';
/**
 * M-View Test 0.8 - BE the M-System: offer MDrive and publish a valid M context.
 *
 * Established by 0.7: M-Ansicht is already preselected, but the cluster stays
 * STANDARD_VIEW because MDrive (the M-System display source) publishes an INVALID
 * context (controlDisplayEngineMode = SIGNAL_UNGUELTIG, modustafel empty). The HU
 * M-System is inert and ignores the injected M-Mode button. So the only software
 * route left is to supply the valid M context ourselves.
 *
 * MDrive (de.bmw.infotainment.misc.MDrive, 0xB51F, instance 1) already has a
 * provider (the inert HU stub), so the offer is first of all a COLLISION TEST:
 *   - offer FAILED  -> a provider holds MDrive; we cannot replace it = the wall.
 *   - offer OFFERED -> publish controlDisplayMSystems (engine mode = SPORT) and
 *     controlDisplayMSystemsMDrive (modustafel = FAHRMODUSTAFEL1); watch VIEW STATE.
 *
 * impl follows BMW's AppStatus shape: a getValue per getter field. Publish fires
 * the notifiers. These are DISPLAY-control signals (what to SHOW), not actuator
 * commands. Gated: the offer behind the Offer button, publishing behind Armed.
 */
const mgu = require('./kit/mgu');
const G = require('./kit/gauges');

const IF_MDRIVE = 'de.bmw.infotainment.misc.MDrive';
const IF_VEH2 = 'de.bmw.infotainment.vehicle.Vehicle2';
const IF_KOMBI = 'de.bmw.infotainment.KombiIF';
const IF_FES = 'de.bmw.infotainment.drivingexcitement.FES';

/* A valid M context, as the M-System would publish it in M mode (full member structs). */
const MSYS_VALID = {
    controlDisplayASRMode: 'AN',
    controlDisplayDrivingMode: 'FAHRMODUS_1_DEFAULT',
    controlDisplayListDrivingMode: 'FML_FM1_AKTIV',
    controlDisplayPopUpInstrumentPackInquiry: 0,
    controlDisplayPopUpInstrumentPackInformation: 'KEIN_INFO_ANZEIGEN',
    controlDisplayCID: 'MODE1_INFO',
    controlDisplayEPASMode: 'SPORT',
    controlDisplayElectronicDamperControlMode: 'SPORT',
    controlDisplayEngineMode: 'SPORT',
};
const MDRIVE_VALID = {
    controlDisplayMSystemsDisclaimerMDrive: 'KEINE_MKONFIGURATION_AKTIV',
    controlDisplayMSystemsModustafelMDrive: 'FAHRMODUSTAFEL1',
    controlDisplayMSystemsENGMDrive: 'SPORT',
    controlDisplayMSystemsEPSMDrive: 'SPORT',
    controlDisplayMSystemsVDCMDrive: 'SPORT',
    controlDisplayMSystemsADRMDrive: 'KEIN_ADR',
    controlDisplayMSystemsTRCLMDrive: 'VERFUEGBAR_NICHT_BEDIENBAR',
    controlDisplayMSystemsBBLMDrive: 'VERFUEGBAR_NICHT_BEDIENBAR',
    controlDisplayMSystemsAWMDrive: 'AWDSTANDARD',
    controlDisplayMSystemsBRPDMDrive: 'KENNLINIE1',
    controlDisplayMSystemsRECUMDrive: 'STUFE1',
    controlDisplayMSystemsFahrmodusMDrive: 'FAHRMODUS1',
    controlDisplayMSystemsSOUMDrive: 'CONDITION1',
    controlDisplayMSystemsDLMDrive: 'PROGRAM1',
    controlDisplayMSystemsPOPUPINFOMDrive: 'KEINE_ANZEIGE',
    controlDisplayMSystemsPOPUPINQYMDrive: 'KEIN_POPUP',
    controlDisplayMSystemsMSymbolMDrive: 'KEIN_SYMBOL',
};
const HOLD_MS = 10000;

mgu.run({
    async start(ctx) {
        const log = ctx.log;
        const st = {
            viewState: null, preselect: null, engineMode: null, modustafel: null, popup: null,
            drive: null, offerState: 'not offered', pubResult: '-', last: 'ready',
            offerSvc: null, offerRes: null, holdUntil: 0,
        };
        const armed = () => ctx.settings.get('arm') === 'on';

        /* Observatory (ground truth is VIEW STATE from Vehicle2, independent of MDrive). */
        await ctx.signals.watch(IF_MDRIVE, '1', {
            controlDisplayMSystems: (v) => {
                if (v && v.controlDisplayEngineMode !== undefined) st.engineMode = fmt(v.controlDisplayEngineMode);
                if (v && v.controlDisplayPopUpInstrumentPackInformation !== undefined) st.popup = fmt(v.controlDisplayPopUpInstrumentPackInformation);
            },
            controlDisplayMSystemsMDrive: (v) => {
                if (v && v.controlDisplayMSystemsModustafelMDrive !== undefined) st.modustafel = fmt(v.controlDisplayMSystemsModustafelMDrive);
            },
        }, log);
        await ctx.signals.watch(IF_VEH2, '1', {
            statusDisplayKombi: (v) => { if (v && v.statusDisplayInstrumentPackM !== undefined) st.viewState = fmt(v.statusDisplayInstrumentPackM); },
        }, log);
        await ctx.signals.watch(IF_KOMBI, '1', {
            statusConfigurationKombi5: (v) => { if (v && v.statusActivationPreselectInstrumentPack2 !== undefined) st.preselect = fmt(v.statusActivationPreselectInstrumentPack2); },
        }, log);
        await ctx.signals.watch(IF_FES, '1', {
            statusFESVehicleDynamicSwitchHMI: (v) => { st.drive = fmt(v && v.actualValueModeDrivingExperience); },
        }, log);

        /* impl: a getValue per getter field we stage (BMW's AppStatus shape). */
        const impl = {
            controlDisplayMSystems: { getValue: () => Promise.resolve(MSYS_VALID) },
            controlDisplayMSystemsMDrive: { getValue: () => Promise.resolve(MDRIVE_VALID) },
        };

        ctx.ui.onClick('BTN_OFFER', () => {
            if (st.offerSvc) {
                const res = st.offerRes;
                st.offerSvc = null; st.offerRes = null; st.holdUntil = 0; st.offerState = 'stopping...'; st.last = 'Stop offer';
                Promise.resolve().then(() => res.shutdown()).then(() => { st.offerState = 'not offered'; }, (e) => { st.offerState = 'stop error: ' + (e && e.message || e); });
                return;
            }
            st.offerState = 'offering MDrive...'; st.last = 'Offer MDrive';
            log.info('offer ' + IF_MDRIVE);
            ctx.signals.offer(IF_MDRIVE, '1', impl, log).then((res) => {
                st.offerRes = res;
                if (res.error || !res.service) {
                    st.offerSvc = null;
                    st.offerState = 'offer FAILED: ' + (res.error || 'no service (MDrive provider already present = collision)');
                    log.warn(st.offerState);
                } else {
                    st.offerSvc = res.service;
                    st.offerState = 'OFFERED - we ARE MDrive now (no prior provider!)';
                    log.info(st.offerState);
                }
            }, (e) => { st.offerState = 'offer error: ' + (e && e.message || e); });
        });

        function publishOnce(label) {
            if (!st.offerSvc) { st.pubResult = 'offer MDrive first'; return Promise.resolve(); }
            if (!armed()) { st.pubResult = 'disarmed (would publish M context)'; return Promise.resolve(); }
            return Promise.resolve()
                .then(() => ctx.signals.fire(st.offerSvc, 'controlDisplayMSystems', MSYS_VALID))
                .then(() => ctx.signals.fire(st.offerSvc, 'controlDisplayMSystemsMDrive', MDRIVE_VALID))
                .then(() => { st.pubResult = (label || 'published') + ' (engineMode=SPORT, modustafel=FAHRMODUSTAFEL1)'; },
                      (e) => { st.pubResult = 'publish error: ' + (e && e.message || e); log.warn(st.pubResult); });
        }

        ctx.ui.onClick('BTN_PUB', () => { st.last = 'Publish'; publishOnce('published'); });
        ctx.ui.onClick('BTN_HOLD', () => {
            st.last = 'Hold 10s';
            if (!st.offerSvc) { st.pubResult = 'offer MDrive first'; return; }
            if (!armed()) { st.pubResult = 'arm first (Settings)'; return; }
            st.holdUntil = Date.now() + HOLD_MS;
            st.pubResult = 'holding M context @5Hz...';
        });

        ctx.loop('HOLD', 5, () => {
            if (st.holdUntil && Date.now() < st.holdUntil && st.offerSvc && armed()) publishOnce('holding');
            else if (st.holdUntil && Date.now() >= st.holdUntil) { st.holdUntil = 0; if (st.pubResult.indexOf('holding') === 0) st.pubResult = 'hold ended (VIEW=' + (st.viewState || '?') + ')'; }
        });

        ctx.loop('MAIN', 10, () => {
            const t = ctx.theme();
            const cv = ctx.canvas(1600, 720).clear(t.bg);
            const holding = Date.now() < st.holdUntil;
            G.frame(cv, t, ['M-View Test'], 0, [{ text: holding ? 'PUBLISHING' : (st.offerSvc ? 'PROVIDER' : (armed() ? 'ARMED' : 'SAFE')) }]);
            const x = 80;
            let y = 112;
            const line = (k, v, hot) => {
                cv.text(k, x, y, 28, t.dim, { font: 'label' });
                cv.text(String(v), x + 640, y, 28, hot ? t.warn : t.text, { font: 'bold' });
                y += 46;
            };
            line('VIEW STATE (truth)', st.viewState == null ? '-' : st.viewState, st.viewState && String(st.viewState).indexOf('M_VIEW') >= 0);
            line('M-System engine mode', st.engineMode == null ? '-' : st.engineMode, st.engineMode && String(st.engineMode).indexOf('SPORT') >= 0);
            line('M modustafel', st.modustafel == null ? '-' : st.modustafel, st.modustafel && String(st.modustafel).indexOf('FAHRMODUSTAFEL') >= 0);
            line('M1/M2 popup info', st.popup == null ? '-' : st.popup);
            line('Cluster preselect now', st.preselect == null ? '-' : st.preselect);
            line('Driving-mode (FES)', st.drive == null ? '-' : st.drive);
            line('OFFER state', st.offerState, st.offerState.indexOf('OFFERED') === 0);
            line('PUBLISH result', st.pubResult, String(st.pubResult).indexOf('publish') === 0 && String(st.pubResult).indexOf('error') < 0);
            line('Last', st.last);
            return ctx.ui.image('MAIN_GFX', cv);
        });

        log.info('M-View Test 0.8 started; armed=' + armed() + '; hasNative=' + ctx.signals.hasNative());
    },
});

function fmt(v) {
    if (v == null) return '-';
    if (typeof v === 'object') { const k = Object.keys(v)[0]; return k ? k + '=' + v[k] : JSON.stringify(v); }
    return String(v);
}
