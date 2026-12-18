'use strict';
/**
 * volume.js - the car's volume for the app's own popup. The channel plays into SmartXbar's CarLife input (source 287,
 * car_audio.js), which the HMI does not take for one of its sources: turning the volume changes the sound but shows
 * no popup. The GENIVI audio manager says each change: CommandControl.volumeChanged (sinkID, volume); getVolume reads
 * one sink's level at the start. Read only: this module never sets a volume.
 *
 * The scale (am_mainVolume_t, Int16) is not written anywhere on the unit: the lowest and highest levels seen are kept
 * in a file, so the bar's ends are learnt (0..40 until a level outside it is seen). Every event is logged once
 * (all sinks), with the list of sinks at the start, to check the scale and the sink on the car.
 *
 *   const vol = createVolume(signals, log, file);
 *   vol.onChange(fn)      fn({ level, frac }) on every change of the front speakers' level
 *   vol.state()           { level, frac, min, max } or null before the first reading
 *
 * Node 8.
 */
const fs = require('fs');
const AM = 'org.genivi.am.commandinterface.CommandControl';
const SINK = 1024;   // MediaSink_Front, as car_audio.js

function createVolume(signals, log, file) {
    let range = { min: 0, max: 40 };
    try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); if (Number.isFinite(j.min) && Number.isFinite(j.max) && j.max > j.min) range = { min: j.min, max: j.max }; } catch (e) { /* first run */ }
    let level = null;
    const fns = [];
    const frac = () => (level == null ? 0 : Math.max(0, Math.min(1, (level - range.min) / (range.max - range.min))));
    function learn(v) {
        if (v >= range.min && v <= range.max) return;
        range = { min: Math.min(range.min, v), max: Math.max(range.max, v) };
        log.info('volume: scale now ' + range.min + '..' + range.max);
        try { fs.writeFileSync(file, JSON.stringify(range)); } catch (e) { /* kept for this run */ }
    }
    function got(v, tell) {
        v = Number(v);
        if (!Number.isFinite(v)) return;
        learn(v);
        const changed = v !== level;
        level = v;
        if (changed && tell) fns.forEach((fn) => { try { fn({ level, frac: frac() }); } catch (e) { log.warn('volume: ' + e.message); } });
    }
    async function start() {
        if (!signals || !signals.hasNative || !signals.hasNative()) return;
        const p = await signals.proxy(AM, '1');
        await signals.on(p, 'volumeChanged', (ev) => {
            const sink = ev && ev.sinkID, v = ev && ev.volume;
            log.info('volume: sink ' + sink + ' -> ' + v);
            if (sink === SINK) got(v, true);
        }, log);
        try {
            const s = await signals.call(p, 'getListMainSinks', {});
            log.info('volume: sinks ' + JSON.stringify(s).slice(0, 1500));
        } catch (e) { log.warn('volume: getListMainSinks: ' + e.message); }
        const r = await signals.call(p, 'getVolume', { sinkID: SINK });
        log.info('volume: front speakers at ' + JSON.stringify(r));
        if (r && r.mainVolume != null) got(r.mainVolume, false);
    }
    start().catch((e) => log.warn('volume: ' + (e && e.message || e)));
    return {
        onChange(fn) { fns.push(fn); },
        state: () => (level == null ? null : { level, frac: frac(), min: range.min, max: range.max }),
    };
}

module.exports = { createVolume, SINK };
