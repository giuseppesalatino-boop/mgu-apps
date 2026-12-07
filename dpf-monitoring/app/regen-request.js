'use strict';
/**
 * regen-request.js - asks the diesel engine unit (DDE, 0x12) for a particulate filter regeneration: the one write
 * DPF Monitoring can send, only from the Regeneration page (Settings > Experimental, off by default), only after the
 * driver has confirmed it twice.
 *
 * The request is a WriteDataByIdentifier (2E) of 5FB4, the SGBD's CSF service record (ABGLEICH_CSF_PROG, CSF_WERTE),
 * as BimmerLink sends it from its DPF screen: a record of zeros but for QFL, the fuel burnt since the last
 * regeneration, set to 200.00 l (4E 20, x 0.01 l). The engine unit then counts a regeneration as due and runs it as
 * soon as the driving allows (engine warm, 20-30 min at a steady 60 km/h or more). 6E 5F B4 = accepted.
 *   d83 (DDE 8.3)           2E 5F B4 + 95 bytes, QFL in the record's bytes 43-44
 *   d7x / d94 (DDE 7 / 9)   2E 5F B4 04 06 05 + 94 bytes (service case 06, EEPROM value 05 = QFL), QFL in bytes 45-46
 * An engine unit of another family gets nothing. The write goes over its own link (kit/diag.js), opened on the first
 * request; every read stays on the read-only link.
 *
 *   const rq = new RegenRequest({ signals, log });
 *   rq.blocked(s)       -> null (may send) or why not; s = { family, live, running, lock, coolant, demo }
 *   await rq.send(fam)  -> { ok: true } | { ok: false, why }
 */
const { Diag, NRC, replyTo } = require('./kit/diag');

const DDE = 0x12;
const DID = [0x5F, 0xB4];
const QFL = [0x4E, 0x20];                 // 200.00 l
const WARM_C = 75;                        // coolant: a regeneration needs a warm engine
const AGAIN_MS = 10 * 60 * 1000;          // after an accepted request, none for 10 minutes

/** The bytes after 2E for an engine unit family, or null. */
function record(family) {
    let rec, at;
    if (family === 'd83') { rec = new Array(95).fill(0); at = 43; }
    else if (family === 'd7x' || family === 'd94') { rec = [0x04, 0x06, 0x05].concat(new Array(94).fill(0)); at = 45; }
    else return null;
    rec[at] = QFL[0]; rec[at + 1] = QFL[1];
    return DID.concat(rec);
}

const mono = () => { const h = process.hrtime(); return h[0] * 1000 + h[1] / 1e6; };

class RegenRequest {
    constructor(opts) {
        this.signals = opts.signals;
        this.log = opts.log || { info() {}, warn() {} };
        this.diag = null;
        this.sending = false;
        this.acceptedAt = null;
    }

    blocked(s) {
        if (this.sending) return 'Sending...';
        if (s.running) return 'A regeneration is running';
        if (s.lock === 1) return 'The engine unit blocks regenerations now';
        if (s.demo) return null;
        if (!record(s.family)) return 'Not for this engine unit';
        if (!s.live) return 'The engine unit is not answering';
        if (typeof s.coolant === 'number' && s.coolant < WARM_C) return 'Engine not warm yet (coolant under ' + WARM_C + ' °C)';
        if (this.acceptedAt !== null && mono() - this.acceptedAt < AGAIN_MS) return 'Already requested';
        return null;
    }

    async send(family, demo) {
        if (this.sending) return { ok: false, why: 'Sending...' };
        if (demo) { this.acceptedAt = mono(); return { ok: true, demo: true }; }
        const data = record(family);
        if (!data) return { ok: false, why: 'Not for this engine unit' };
        this.sending = true;
        try {
            if (!this.diag) { this.diag = new Diag(this.signals, this.log); await this.diag.init(); }
            this.log.info('regeneration request confirmed by the driver: 2E 5F B4 to the DDE (' + family + ')');
            const u = await this.diag.physical(DDE, 0x2E, data, 5000, replyTo(0x2E, DID));
            if (u && u[0] === 0x6E) { this.acceptedAt = mono(); this.log.info('regeneration request accepted'); return { ok: true }; }
            const why = !u ? 'No answer' : u[0] === 0x7F ? 'Refused: ' + (NRC[u[2]] || 'NRC ' + u[2]) : 'Unexpected answer';
            this.log.warn('regeneration request: ' + why);
            return { ok: false, why };
        } catch (e) {
            this.log.warn('regeneration request: ' + (e && e.message || e));
            return { ok: false, why: 'No diagnostic link' };
        } finally { this.sending = false; }
    }
}

RegenRequest.record = record;
RegenRequest.WARM_C = WARM_C;
RegenRequest.AGAIN_MS = AGAIN_MS;
module.exports = { RegenRequest };
