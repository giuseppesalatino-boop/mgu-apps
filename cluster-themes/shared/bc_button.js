'use strict';
/**
 * The BC button on the left steering-column stalk (ported from cockpit-plus media_tracker.js, checked on the car).
 * Two sources, one click each press:
 *  - KombiIF statusKombiSelection.statusActivationInstrumentPackBC: changes value on every press (its sibling
 *    statusActivationInstrumentPackContent also changes by itself while driving, so it is used only when the BC
 *    field never arrives);
 *  - de.bmw.body.Light IndicatorSteeringColumn(Complete) operationColumnStalks, bit 0x40 = BC held (KOMBI4 bitmask:
 *    0x01 / 0x02 turn left / right, 0x04 flash, 0x08 high beam). A tap (released within 1.2 s) is a click, a long
 *    press (BMW's trip reset) is not.
 * The same press seen by both sources counts once (650 ms between clicks from different sources, 160 ms otherwise).
 */
class BcButton {
    constructor(onClick) {
        this.onClick = onClick;
        this.clicks = 0;
        this.lastAt = 0;
        this.lastSrc = null;
        this.bcBase = null;
        this.bcSeen = false;
        this.contentBase = null;
        this.stalks = {};
    }

    _click(src, now) {
        const gap = this.lastSrc && this.lastSrc !== src ? 650 : 160;
        if (this.lastAt > 0 && now - this.lastAt < gap) return false;
        this.lastAt = now;
        this.lastSrc = src;
        this.clicks++;
        try { this.onClick(src); } catch (e) { /* the listener's own problem */ }
        return true;
    }

    feedKombiSelection(v, now) {
        if (!v || typeof v !== 'object') return false;
        const bc = typeof v.statusActivationInstrumentPackBC === 'number' && v.statusActivationInstrumentPackBC < 2147483647 ? v.statusActivationInstrumentPackBC : null;
        const ct = typeof v.statusActivationInstrumentPackContent === 'number' && v.statusActivationInstrumentPackContent < 65535 ? v.statusActivationInstrumentPackContent : null;
        if (bc !== null) {
            this.bcSeen = true;
            if (this.bcBase === null) { this.bcBase = bc; return false; }
            if (bc === this.bcBase) return false;
            this.bcBase = bc;
            return this._click('kombi', now);
        }
        if (this.bcSeen || ct === null) return false;
        if (this.contentBase === null) { this.contentBase = ct; return false; }
        if (ct === this.contentBase) return false;
        this.contentBase = ct;
        return this._click('kombi', now);
    }

    feedStalk(v, now, ch) {
        const raw = v && typeof v === 'object' ? v.operationColumnStalks : v;
        if (typeof raw !== 'number' || !isFinite(raw) || raw < 0 || raw >= 255) return false;
        const down = (raw & 0x40) !== 0;
        let st = this.stalks[ch];
        if (!st) { this.stalks[ch] = { down, at: down ? now : 0 }; return false; }
        if (v && typeof v === 'object') {          // the high-beam assistant button on the same stalk: not BC
            const hba = String(v.statusPushButtonMainBeamAssistant || '').toUpperCase();
            if (hba && /GEDRUECKT|PRESSED|ACTIVE|ON/.test(hba) && !/KEINE|NOT|INACTIVE|OFF/.test(hba)) { st.down = false; return false; }
        }
        if (down) { if (!st.down) { st.down = true; st.at = now; } return false; }
        if (!st.down) return false;
        st.down = false;
        const held = now - st.at;
        return held >= 0 && held <= 1200 ? this._click('stalk', now) : false;
    }
}

module.exports = { BcButton };
