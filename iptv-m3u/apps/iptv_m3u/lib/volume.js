'use strict';
/**
 * volume.js - the car's volume for the app's own popup. The channel plays into SmartXbar's CarLife input (source 287,
 * car_audio.js), which the HMI does not take for one of its sources: turning the volume changes the sound but shows
 * no popup. The GENIVI audio manager (CommandControl) says each change. Read only: this module never sets a volume.
 *
 * The knob changes the cabin's main sink ("MainSink", 1), not MediaSink_Front (1024) the source is routed to: that one
 * stays at 0 (0.1.5 listened to it and never showed the popup). Which signals carry the level is known from RideTube
 * (JustAnotherPU) and aurelmarius' TVH Player, both seen on cars:
 *   - the level as the HMI shows it, 0..100: the main sink's sound property 44 (mainSinkSoundPropertyChanged) and the
 *     notifications 91 and 1 (sinkNotification);
 *   - the raw level (volumeChanged), 0 to about 60: used until the first of the above arrives, for cars without them.
 * Muting: sinkMuteStateChanged.
 *
 *   const vol = createVolume(signals, log);
 *   vol.onChange(fn)      fn(state) on every change of the level or the mute
 *   vol.state()           { level, frac, min, max, muted } or null before the first reading
 *
 * Node 8.
 */
const AM = 'org.genivi.am.commandinterface.CommandControl';
const MAIN_SINK = 1;
const PROP_VOLUME = 44, NOTE_VOLUME = [91, 1];
const SHOWN_MAX = 100, RAW_MAX = 60;   // the raw scale grows when a higher level is seen

function createVolume(signals, log) {
    let sink = MAIN_SINK, shown = null, raw = null, rawMax = RAW_MAX, useShown = false, muted = false, logs = 0;
    const fns = [];
    const isNum = (v) => typeof v === 'number' && isFinite(v) && v >= 0;
    const isShown = (v) => isNum(v) && v <= SHOWN_MAX;
    const isMuted = (m) => m === 'MS_MUTED' || m === 1;
    function state() {
        const level = useShown ? shown : raw, max = useShown ? SHOWN_MAX : rawMax;
        return level == null ? null : { level, frac: muted ? 0 : Math.min(1, level / max), min: 0, max, muted };
    }
    function tell(what) {
        const s = state();
        if (logs < 20) { logs++; log.info('volume: ' + what + ' ' + JSON.stringify(s)); }
        if (s) fns.forEach((fn) => { try { fn(s); } catch (e) { log.warn('volume: ' + e.message); } });
    }
    function onShown(id, v, what) {
        if (id !== sink || !isShown(v)) return;
        shown = v; useShown = true;
        tell(what);
    }
    function onRaw(id, v) {
        if (id !== sink || !isNum(v)) return;
        raw = v; rawMax = Math.max(rawMax, v);
        if (!useShown) tell('raw');
    }
    function onMute(id, m) {
        if (id !== sink || isMuted(m) === muted) return;
        muted = isMuted(m);
        tell('mute');
    }
    async function start() {
        if (!signals || !signals.hasNative || !signals.hasNative()) return;
        const p = await signals.proxy(AM, '1');
        // each on its own: a signal this car's software lacks must not take the others away
        const on = (name, fn) => signals.on(p, name, (m) => { if (m) fn(m); }, log).catch((e) => log.warn('volume: ' + name + ': ' + (e && e.message || e)));
        await on('mainSinkSoundPropertyChanged', (m) => { const k = m.soundProperty; if (k && k.type === PROP_VOLUME) onShown(m.sinkID, k.value, 'property'); });
        await on('sinkNotification', (m) => { const n = m.notification; if (n && NOTE_VOLUME.indexOf(n.type) >= 0) onShown(m.sinkID, n.value, 'notification ' + n.type); });
        await on('volumeChanged', (m) => onRaw(m.sinkID, m.volume));
        await on('sinkMuteStateChanged', (m) => onMute(m.sinkID, m.muteState));
        // where it starts (no popup for it)
        const r = await signals.call(p, 'getListMainSinks', {});
        const list = (r && r.listMainSinks) || [];
        log.info('volume: sinks ' + list.map((k) => k.sinkID + ' ' + k.name + ' ' + k.volume + ' ' + k.muteState).join(', ').slice(0, 1500));
        const main = list.filter((k) => k && /^mainsink$/i.test(String(k.name || '')))[0] || list.filter((k) => k && k.sinkID === MAIN_SINK)[0];
        if (!main) return;
        sink = main.sinkID;
        if (raw == null && isNum(main.volume)) { raw = main.volume; rawMax = Math.max(rawMax, raw); }
        muted = isMuted(main.muteState);
    }
    start().catch((e) => log.warn('volume: ' + (e && e.message || e)));
    return { onChange(fn) { fns.push(fn); }, state };
}

module.exports = { createVolume };
