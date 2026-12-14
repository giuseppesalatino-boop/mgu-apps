'use strict';
/**
 * M-View Test 0.7 - inject the M-Mode button press (the OEM input), as a PROVIDER.
 *
 * Verified on the car: M-Ansicht IS provisioned (it shows in the cluster-display
 * menu) but is NOT selectable there - OEM activation happens only on the physical
 * M-Mode tunnel button. So the real lever is the INPUT event, not the KombiIF
 * preselect output (that write lands but never flips the view).
 *
 * The M-Mode button rides on de.bmw.infotainment.controlelements.MyCarButton
 * (0xB546, instance 1), field operationModeButtons (OperationModeButtonsWrapper:
 * operationModeButton1/2/3 + operationHazardSwitchButton). It is NOTIFIER-ONLY -
 * no setter - so we cannot write it as a client. We OFFER the service (provider
 * role, someip.registerService via ctx.signals.offer) and fire() the press, the
 * software equivalent of the M-Track module.
 *
 * Collision test is the offer itself: if a provider already serves MyCarButton,
 * the offer fails (reported). If it succeeds, press a button and watch the M
 * context (MDrive modustafel / M1-M2 popup, Vehicle2 view state) for a reaction.
 *
 * Firing is gated behind Armed; the offer behind the Offer button.
 */
const mgu = require('./kit/mgu');
const G = require('./kit/gauges');

const IF_MCB = 'de.bmw.infotainment.controlelements.MyCarButton';
const IF_MDRIVE = 'de.bmw.infotainment.misc.MDrive';
const IF_FES = 'de.bmw.infotainment.drivingexcitement.FES';
const IF_VEH2 = 'de.bmw.infotainment.vehicle.Vehicle2';
const IF_KOMBI = 'de.bmw.infotainment.KombiIF';

/* OperationModeButtonsWrapper, all members at their no-action value. */
const MCB_NOOP = {
    operationModeButton1: 'NO_EVENT',
    operationModeButton2: 'NO_EVENT',
    operationHazardSwitchButton: 'KEINE_AKTION',
    operationModeButton3: 'NO_EVENT',
};
const press = (btn, ev) => Object.assign({}, MCB_NOOP, { [btn]: ev });

mgu.run({
    async start(ctx) {
        const log = ctx.log;
        const st = {
            viewState: null, preselect: null, engineMode: null, popup: null,
            modustafel: null, drive: null, fesReq: null, realBtn: null,
            offerState: 'not offered', fireResult: '-', last: 'ready',
            offerSvc: null, offerRes: null,
        };
        const armed = () => ctx.settings.get('arm') === 'on';

        /* Observatory: read the M context so we SEE if the injected press lands. */
        await ctx.signals.watch(IF_KOMBI, '1', {
            statusConfigurationKombi5: (v) => {
                if (v && v.statusActivationPreselectInstrumentPack2 !== undefined) st.preselect = fmt(v.statusActivationPreselectInstrumentPack2);
            },
        }, log);
        await ctx.signals.watch(IF_VEH2, '1', {
            statusDisplayKombi: (v) => { if (v && v.statusDisplayInstrumentPackM !== undefined) st.viewState = fmt(v.statusDisplayInstrumentPackM); },
        }, log);
        await ctx.signals.watch(IF_MDRIVE, '1', {
            controlDisplayMSystems: (v) => {
                if (v && v.controlDisplayEngineMode !== undefined) st.engineMode = fmt(v.controlDisplayEngineMode);
                if (v && v.controlDisplayPopUpInstrumentPackInformation !== undefined) st.popup = fmt(v.controlDisplayPopUpInstrumentPackInformation);
            },
            controlDisplayMSystemsMDrive: (v) => {
                if (v && v.controlDisplayMSystemsModustafelMDrive !== undefined) st.modustafel = fmt(v.controlDisplayMSystemsModustafelMDrive);
            },
        }, log);
        await ctx.signals.watch(IF_FES, '1', {
            statusFESVehicleDynamicSwitchHMI: (v) => {
                st.drive = fmt(v && v.actualValueModeDrivingExperience);
                if (v && v.requestSwitchDrivingExperienceInstrumentPackDisplay !== undefined) st.fesReq = fmt(v.requestSwitchDrivingExperienceInstrumentPackDisplay);
            },
        }, log);

        /* Passive subscribe to MyCarButton: shows which real button fires (and echoes our own). */
        await ctx.signals.watch(IF_MCB, '1', {
            operationModeButtons: (v) => { st.realBtn = fmtBtns(v); },
        }, log);

        /* Offer / stop offering the MyCarButton service (provider role). */
        ctx.ui.onClick('BTN_OFFER', () => {
            if (st.offerSvc) {
                const res = st.offerRes;
                st.offerSvc = null; st.offerRes = null; st.offerState = 'stopping...';
                st.last = 'Stop offer';
                Promise.resolve().then(() => res.shutdown()).then(() => { st.offerState = 'not offered'; }, (e) => { st.offerState = 'stop error: ' + (e && e.message || e); });
                return;
            }
            st.offerState = 'offering...'; st.last = 'Offer';
            log.info('offer ' + IF_MCB);
            ctx.signals.offer(IF_MCB, '1', {}, log).then((res) => {
                st.offerRes = res;
                if (res.error || !res.service) {
                    st.offerSvc = null;
                    st.offerState = 'offer FAILED: ' + (res.error || 'no service (provider already present?)');
                    log.warn(st.offerState);
                } else {
                    st.offerSvc = res.service;
                    st.offerState = 'OFFERED - provider active (no prior provider)';
                    log.info(st.offerState);
                }
            }, (e) => { st.offerState = 'offer error: ' + (e && e.message || e); });
        });

        /* Fire a press (+ release) on one of the mode buttons. */
        function doPress(btn, mode) {
            st.last = btn + '/' + mode;
            if (!st.offerSvc) { st.fireResult = 'offer first (press Offer)'; return; }
            if (!armed()) { st.fireResult = 'disarmed (would fire ' + btn + ' ' + mode + ')'; return; }
            const pressEv = mode === 'long'
                ? (btn === 'operationModeButton3' ? 'BUTTON_LONGPRESS' : 'BUTTON_PRESSED__LONGPRESS')
                : 'BUTTON_PRESSED';
            const relEv = (btn === 'operationModeButton3') ? 'NO_EVENT' : 'BUTTON_LIFTED';
            st.fireResult = 'firing ' + btn + ' ' + pressEv + ' ...';
            log.info('fire ' + btn + ' ' + pressEv);
            ctx.signals.fire(st.offerSvc, 'operationModeButtons', press(btn, pressEv))
                .then(() => {
                    st.fireResult = btn + ' ' + pressEv + ' fired';
                    setTimeout(() => {
                        ctx.signals.fire(st.offerSvc, 'operationModeButtons', press(btn, relEv))
                            .then(() => setTimeout(() => { if (st.offerSvc) ctx.signals.fire(st.offerSvc, 'operationModeButtons', MCB_NOOP).catch(() => {}); }, 120))
                            .catch(() => {});
                    }, 150);
                }, (e) => { st.fireResult = 'fire error: ' + (e && e.message || e); log.warn(st.fireResult); });
        }

        ctx.ui.onClick('BTN_P1', () => doPress('operationModeButton1', 'press'));
        ctx.ui.onClick('BTN_P2', () => doPress('operationModeButton2', 'press'));
        ctx.ui.onClick('BTN_P3', () => doPress('operationModeButton3', 'press'));
        ctx.ui.onClick('BTN_LONG', () => doPress('operationModeButton1', 'long'));

        ctx.loop('MAIN', 10, () => {
            const t = ctx.theme();
            const cv = ctx.canvas(1600, 760).clear(t.bg);
            G.frame(cv, t, ['M-View Test'], 0, [{ text: st.offerSvc ? 'PROVIDER' : (armed() ? 'ARMED' : 'SAFE') }]);
            const x = 80;
            let y = 112;
            const line = (k, v, hot) => {
                cv.text(k, x, y, 28, t.dim, { font: 'label' });
                cv.text(String(v), x + 640, y, 28, hot ? t.warn : t.text, { font: 'bold' });
                y += 46;
            };
            line('VIEW STATE (truth)', st.viewState == null ? '-' : st.viewState, st.viewState && String(st.viewState).indexOf('M_VIEW') >= 0);
            line('M modustafel', st.modustafel == null ? '-' : st.modustafel, st.modustafel && String(st.modustafel).indexOf('FAHRMODUSTAFEL') >= 0);
            line('M1/M2 popup info', st.popup == null ? '-' : st.popup, st.popup && String(st.popup).indexOf('AKTIV') >= 0);
            line('M-System engine mode', st.engineMode == null ? '-' : st.engineMode);
            line('Cluster preselect now', st.preselect == null ? '-' : st.preselect);
            line('Driving-mode (FES)', st.drive == null ? '-' : st.drive);
            line('FES switch-req (0xB50D)', st.fesReq == null ? '-' : st.fesReq);
            line('Button event seen', st.realBtn == null ? '-' : st.realBtn, st.realBtn && st.realBtn !== 'idle');
            line('OFFER state', st.offerState, st.offerState.indexOf('OFFERED') === 0);
            line('FIRE result', st.fireResult, String(st.fireResult).indexOf('fired') >= 0);
            line('Last', st.last);
            return ctx.ui.image('MAIN_GFX', cv);
        });

        log.info('M-View Test 0.7 started; armed=' + armed() + '; hasNative=' + ctx.signals.hasNative());
    },
});

function fmt(v) {
    if (v == null) return '-';
    if (typeof v === 'object') { const k = Object.keys(v)[0]; return k ? k + '=' + v[k] : JSON.stringify(v); }
    return String(v);
}

/* Show only the members of OperationModeButtonsWrapper that are not at rest. */
function fmtBtns(v) {
    if (!v || typeof v !== 'object') return String(v);
    const rest = { operationModeButton1: 'NO_EVENT', operationModeButton2: 'NO_EVENT', operationModeButton3: 'NO_EVENT', operationHazardSwitchButton: 'KEINE_AKTION' };
    const parts = [];
    Object.keys(v).forEach((k) => {
        const val = fmt(v[k]);
        if (val !== rest[k] && val !== 'NO_EVENT' && val !== 'KEINE_AKTION' && val !== 'SIGNAL_UNBEFUELLT' && val !== '-') parts.push(k.replace('operationModeButton', 'b').replace('operationHazardSwitchButton', 'hazard') + '=' + val);
    });
    return parts.length ? parts.join(' ') : 'idle';
}
