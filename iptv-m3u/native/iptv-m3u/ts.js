'use strict';
/**
 * ts.js - the containers of HLS segments, and the one MPEG-TS stream the player takes.
 *
 *   demux(buf, init)  a segment (MPEG-TS, fragmented MP4 with its init section, or packed AAC / AC-3 with an ID3
 *                     timestamp) -> { container: 'ts' | 'mp4' | 'raw', samples: [{ kind: 'v' | 'a', codec, pts, dts, key, data }] }
 *                     times in 90 kHz; video data is Annex-B, AAC is ADTS
 *   parseInit(buf)    an fMP4 init section (EXT-X-MAP) -> the tracks demux() needs
 *   createMuxer()     .write(samples) -> Buffer: MPEG-TS, one video and one audio PID
 *
 * tvh-player reads MPEG-TS on stdin only, and one timeline without jumps: HLS brings fMP4 (CMAF), the sound in a
 * playlist of its own, and timestamps that start again at each advertisement. hls.js lays the samples on one timeline.
 *
 * Encrypted samples (cenc / cbcs, SAMPLE-AES) are refused: nothing here decrypts a protected stream.
 * Plain Node 8. GPL-3.0-or-later.
 */
const SYNC = 0x47, PKT = 188;
const PID_PMT = 0x1000, PID_V = 0x100, PID_A = 0x101;
const TYPES = { 0x1b: ['v', 'h264'], 0x24: ['v', 'hevc'], 0x0f: ['a', 'aac'], 0x03: ['a', 'mp2'], 0x04: ['a', 'mp2'], 0x81: ['a', 'ac3'], 0x87: ['a', 'eac3'] };
const STREAM_TYPE = { h264: 0x1b, hevc: 0x24, aac: 0x0f, mp2: 0x03, ac3: 0x81, eac3: 0x87 };
const RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

function fault(message, permanent) { const e = new Error(message); e.permanent = !!permanent; return e; }
const DRM = 'canale protetto (DRM): non riproducibile';

/* ---------- MPEG-TS in ---------- */
function isTs(b) { return b.length >= PKT && b[0] === SYNC && (b.length < 2 * PKT || b[PKT] === SYNC); }

function readStamp(b, o) {
    return ((b[o] >> 1) & 7) * 1073741824 + (b[o + 1] << 22) + ((b[o + 2] >> 1) << 15) + (b[o + 3] << 7) + (b[o + 4] >> 1);
}
/** does an Annex-B picture hold a key frame? */
function isKey(codec, d) {
    const end = Math.min(d.length - 4, 4096);
    for (let i = 0; i < end; i++) {
        if (d[i] !== 0 || d[i + 1] !== 0 || d[i + 2] !== 1) continue;
        const n = d[i + 3];
        if (codec === 'h264') { const t = n & 31; if (t === 5 || t === 7) return true; if (t === 1) return false; }
        else { const t = (n >> 1) & 63; if (t >= 16 && t <= 21 || t === 33) return true; if (t < 16) return false; }
    }
    return false;
}
function demuxTs(buf) {
    let pmtPid = -1;
    const pids = {};                 // pid -> { kind, codec, parts, size }
    const has = { v: false, a: false };
    const samples = [];
    function flush(s) {
        if (!s.parts.length) return;
        const p = Buffer.concat(s.parts);
        s.parts = [];
        if (p.length < 9 || p[0] !== 0 || p[1] !== 0 || p[2] !== 1) return;
        const flags = p[7] >> 6, head = 9 + p[8];
        if (!(flags & 2) || head > p.length) return;       // without a PTS there is no place for it on the timeline
        const pts = readStamp(p, 9), dts = flags === 3 ? readStamp(p, 14) : pts;
        const len = p.readUInt16BE(4);
        const data = p.slice(head, len && s.kind === 'a' ? Math.min(p.length, 6 + len) : p.length);
        if (data.length) samples.push({ kind: s.kind, codec: s.codec, pts, dts, key: s.kind === 'v' && isKey(s.codec, data), data });
    }
    for (let o = 0; o + PKT <= buf.length; o += PKT) {
        if (buf[o] !== SYNC) {           // resynchronise
            let n = o + 1;
            while (n + PKT < buf.length && !(buf[n] === SYNC && buf[n + PKT] === SYNC)) n++;
            if (n + PKT >= buf.length) break;
            o = n;
        }
        const pid = ((buf[o + 1] & 31) << 8) | buf[o + 2], start = !!(buf[o + 1] & 0x40), afc = (buf[o + 3] >> 4) & 3;
        if (!(afc & 1)) continue;
        let q = o + 4;
        if (afc & 2) q += 1 + buf[q];
        const end = o + PKT;
        if (q >= end) continue;
        if (pid === 0 && start) {
            q += 1 + buf[q];
            const stop = Math.min(end, q + 3 + (((buf[q + 1] & 15) << 8) | buf[q + 2]) - 4);
            for (let i = q + 8; i + 4 <= stop; i += 4) {
                if ((buf[i] << 8 | buf[i + 1]) !== 0) { pmtPid = ((buf[i + 2] & 31) << 8) | buf[i + 3]; break; }
            }
        } else if (pid === pmtPid && start) {
            q += 1 + buf[q];
            if (buf[q] !== 2) continue;
            const stop = Math.min(end, q + 3 + (((buf[q + 1] & 15) << 8) | buf[q + 2]) - 4);
            let i = q + 12 + (((buf[q + 10] & 15) << 8) | buf[q + 11]);
            while (i + 5 <= stop) {
                const type = buf[i], es = ((buf[i + 1] & 31) << 8) | buf[i + 2], dl = ((buf[i + 3] & 15) << 8) | buf[i + 4];
                let t = TYPES[type];
                if (type === 0xdb || type === 0xcf || type === 0xc1 || type === 0xc2) throw fault(DRM, true);   // SAMPLE-AES
                if (type === 6) {          // DVB: AC-3 or E-AC-3 by its descriptor
                    for (let d = i + 5; d + 2 <= i + 5 + dl && d + 2 <= stop; d += 2 + buf[d + 1]) {
                        if (buf[d] === 0x6a) t = ['a', 'ac3']; else if (buf[d] === 0x7a) t = ['a', 'eac3'];
                    }
                }
                if (t && !pids[es] && !has[t[0]]) { has[t[0]] = true; pids[es] = { kind: t[0], codec: t[1], parts: [] }; }
                i += 5 + dl;
            }
        } else if (pids[pid]) {
            const s = pids[pid];
            if (start) flush(s);
            if (start || s.parts.length) s.parts.push(buf.slice(q, end));
        }
    }
    Object.keys(pids).forEach((k) => flush(pids[k]));
    return samples;
}

/* ---------- packed audio in (HLS audio renditions without a container) ---------- */
/** how long the ADTS frames in b last, in 90 kHz (0: not ADTS) */
function adtsLength(b) {
    let o = 0, t = 0;
    while (o + 7 <= b.length && b[o] === 0xff && (b[o + 1] & 0xf6) === 0xf0) {
        const len = ((b[o + 3] & 3) << 11) | (b[o + 4] << 3) | (b[o + 5] >> 5);
        if (len < 7) break;
        t += ((b[o + 6] & 3) + 1) * 1024 * 90000 / (RATES[(b[o + 2] >> 2) & 15] || 48000);
        o += len;
    }
    return Math.round(t);
}
function id3Stamp(b) {
    // an ID3v2 tag whose PRIV frame com.apple.streaming.transportStreamTimestamp holds 8 bytes of 90 kHz time
    const size = (b[6] << 21) | (b[7] << 14) | (b[8] << 7) | b[9], key = 'com.apple.streaming.transportStreamTimestamp\0';
    const at = b.slice(0, 10 + size).indexOf(key);
    let t = null;
    if (at >= 0 && at + key.length + 8 <= b.length) { const p = at + key.length; t = (b.readUInt32BE(p) & 1) * 4294967296 + b.readUInt32BE(p + 4); }
    return { end: 10 + size, t };
}
function demuxRaw(b) {
    let o = 0, t = null;
    while (b.length - o > 10 && b.toString('latin1', o, o + 3) === 'ID3') { const r = id3Stamp(b.slice(o)); if (r.t !== null) t = r.t; o += r.end; }
    if (t === null) return [];
    const out = [];
    if (b[o] === 0xff && (b[o + 1] & 0xf6) === 0xf0) {
        while (o + 7 <= b.length && b[o] === 0xff && (b[o + 1] & 0xf6) === 0xf0) {
            const len = ((b[o + 3] & 3) << 11) | (b[o + 4] << 3) | (b[o + 5] >> 5), rate = RATES[(b[o + 2] >> 2) & 15] || 48000;
            if (len < 7 || o + len > b.length) break;
            out.push({ kind: 'a', codec: 'aac', pts: Math.round(t), dts: Math.round(t), key: false, data: b.slice(o, o + len) });
            t += 1024 * 90000 / rate; o += len;
        }
    } else if (b[o] === 0x0b && b[o + 1] === 0x77) out.push({ kind: 'a', codec: (b[o + 5] >> 3) > 10 ? 'eac3' : 'ac3', pts: t, dts: t, key: false, data: b.slice(o) });
    return out;
}

/* ---------- fragmented MP4 in ---------- */
function boxes(b, from, to, fn) {
    let o = from;
    while (o + 8 <= to) {
        let size = b.readUInt32BE(o), head = 8;
        if (size === 1) { if (o + 16 > to) return; size = b.readUInt32BE(o + 8) * 4294967296 + b.readUInt32BE(o + 12); head = 16; }
        else if (size === 0) size = to - o;
        if (size < head) return;
        fn(b.toString('latin1', o + 4, o + 8), o + head, Math.min(to, o + size), o);
        o += size;
    }
}
function child(b, from, to, path) {
    let r = null;
    boxes(b, from, to, (t, s, e) => { if (!r && t === path[0]) r = path.length > 1 ? child(b, s, e, path.slice(1)) : { s, e }; });
    return r;
}
const START = Buffer.from([0, 0, 0, 1]);
/** avcC / hvcC -> { nal: length size, sets: the parameter sets in Annex-B } */
function avcC(b, s) {
    const sets = [];
    let o = s + 5;
    const nal = (b[s + 4] & 3) + 1;
    for (let k = 0; k < 2; k++) {
        let n = k === 0 ? b[o] & 31 : b[o];
        o++;
        for (; n > 0; n--) { const l = b.readUInt16BE(o); sets.push(START, b.slice(o + 2, o + 2 + l)); o += 2 + l; }
    }
    return { nal, sets: Buffer.concat(sets) };
}
function hvcC(b, s) {
    const sets = [], nal = (b[s + 21] & 3) + 1;
    let o = s + 23;
    for (let a = b[s + 22]; a > 0; a--) {
        let n = b.readUInt16BE(o + 1);
        o += 3;
        for (; n > 0; n--) { const l = b.readUInt16BE(o); sets.push(START, b.slice(o + 2, o + 2 + l)); o += 2 + l; }
    }
    return { nal, sets: Buffer.concat(sets) };
}
/** esds -> the ADTS header's fields, from its AudioSpecificConfig */
function esds(b, s, e) {
    let o = s + 4;
    const len = () => { let v = 0, c; do { c = b[o++]; v = (v << 7) | (c & 127); } while (c & 128 && o < e); return v; };
    while (o < e) {
        const tag = b[o++], l = len();
        if (tag === 3) { const f = b[o + 2]; o += 3 + (f & 128 ? 2 : 0); if (f & 64) o += 1 + b[o]; if (f & 32) o += 2; }
        else if (tag === 4) o += 13;
        else if (tag === 5) {
            let type = b[o] >> 3, rate = ((b[o] & 7) << 1) | (b[o + 1] >> 7);
            const ch = (b[o + 1] >> 3) & 15;
            if (type === 5 || type === 29) type = 2;      // HE-AAC: its AAC-LC core is what ADTS names (implicit SBR)
            if (rate > 12 || type < 1 || type > 4) return null;
            return { profile: type - 1, rate, ch };
        } else o += l;
    }
    return null;
}
function parseInit(buf) {
    const tracks = {};
    const moov = child(buf, 0, buf.length, ['moov']);
    if (!moov) throw fault('segmento MP4 senza intestazione');
    boxes(buf, moov.s, moov.e, (t, s, e) => {
        if (t !== 'trak') return;
        const tkhd = child(buf, s, e, ['tkhd']), mdhd = child(buf, s, e, ['mdia', 'mdhd']), stsd = child(buf, s, e, ['mdia', 'minf', 'stbl', 'stsd']);
        if (!tkhd || !mdhd || !stsd) return;
        const id = buf.readUInt32BE(tkhd.s + (buf[tkhd.s] === 1 ? 20 : 12)), scale = buf.readUInt32BE(mdhd.s + (buf[mdhd.s] === 1 ? 20 : 12));
        boxes(buf, stsd.s + 8, stsd.e, (f, es, ee) => {
            if (tracks[id]) return;
            if (f === 'encv' || f === 'enca') throw fault(DRM, true);
            if (f === 'avc1' || f === 'avc3') {
                const c = child(buf, es + 78, ee, ['avcC']);
                if (c) tracks[id] = Object.assign({ kind: 'v', codec: 'h264', scale }, avcC(buf, c.s));
            } else if (f === 'hvc1' || f === 'hev1') {
                const c = child(buf, es + 78, ee, ['hvcC']);
                if (c) tracks[id] = Object.assign({ kind: 'v', codec: 'hevc', scale }, hvcC(buf, c.s));
            } else if (f === 'mp4a') {
                const c = child(buf, es + 28, ee, ['esds']), a = c && esds(buf, c.s, c.e);
                if (a) tracks[id] = { kind: 'a', codec: 'aac', scale, adts: a };
            } else if (f === 'ac-3' || f === 'ec-3') tracks[id] = { kind: 'a', codec: f === 'ac-3' ? 'ac3' : 'eac3', scale };
        });
    });
    boxes(buf, moov.s, moov.e, (t, s, e) => {
        if (t === 'mvex') boxes(buf, s, e, (t2, s2) => { if (t2 === 'trex') { const k = tracks[buf.readUInt32BE(s2 + 4)]; if (k) { k.dur = buf.readUInt32BE(s2 + 12); k.size = buf.readUInt32BE(s2 + 16); k.flags = buf.readUInt32BE(s2 + 20); } } });
    });
    if (!Object.keys(tracks).length) throw fault('formato video o audio non supportato', true);
    return tracks;
}
function adtsHead(a, len) {
    const n = len + 7;
    return Buffer.from([0xff, 0xf1, (a.profile << 6) | (a.rate << 2) | (a.ch >> 2), ((a.ch & 3) << 6) | (n >> 11), (n >> 3) & 255, ((n & 7) << 5) | 31, 0xfc]);
}
const AUD = { h264: Buffer.from([0, 0, 0, 1, 9, 0xf0]), hevc: Buffer.from([0, 0, 0, 1, 0x46, 1, 0x50]) };
/** length-prefixed NAL units -> Annex-B, the parameter sets before a key frame */
function annexB(d, tr) {
    const out = [AUD[tr.codec]];
    let o = 0, key = false, sets = false;
    while (o + tr.nal <= d.length) {
        const l = d.readUIntBE(o, tr.nal);
        o += tr.nal;
        if (!l || o + l > d.length) break;
        const t = tr.codec === 'h264' ? d[o] & 31 : (d[o] >> 1) & 63;
        if (tr.codec === 'h264' ? t === 5 : t >= 16 && t <= 21) key = true;
        if (tr.codec === 'h264' ? t === 7 : t === 33) sets = true;
        if (tr.codec === 'h264' ? t !== 9 : t !== 35) out.push(START, d.slice(o, o + l));
        o += l;
    }
    if (key && !sets) out.splice(1, 0, tr.sets);
    return { key, data: Buffer.concat(out) };
}
function demuxMp4(buf, tracks) {
    const samples = [];
    boxes(buf, 0, buf.length, (t, ms, me, moofAt) => {
        if (t !== 'moof') return;
        boxes(buf, ms, me, (t1, s, e) => {
            if (t1 !== 'traf') return;
            const tfhd = child(buf, s, e, ['tfhd']), tfdt = child(buf, s, e, ['tfdt']);
            if (!tfhd) return;
            const tr = tracks[buf.readUInt32BE(tfhd.s + 4)];
            if (!tr) return;
            if (child(buf, s, e, ['senc'])) throw fault(DRM, true);
            const fl = buf.readUInt32BE(tfhd.s) & 0xffffff;
            let o = tfhd.s + 8, base = moofAt, dur = tr.dur || 0, size = tr.size || 0;
            if (fl & 1) { base = buf.readUInt32BE(o) * 4294967296 + buf.readUInt32BE(o + 4); o += 8; }
            if (fl & 2) o += 4;
            if (fl & 8) { dur = buf.readUInt32BE(o); o += 4; }
            if (fl & 16) { size = buf.readUInt32BE(o); o += 4; }
            let at = 0, pos = base;
            if (tfdt) at = buf[tfdt.s] === 1 ? buf.readUInt32BE(tfdt.s + 4) * 4294967296 + buf.readUInt32BE(tfdt.s + 8) : buf.readUInt32BE(tfdt.s + 4);
            const k = 90000 / tr.scale;
            boxes(buf, s, e, (t2, rs) => {
                if (t2 !== 'trun') return;
                const v = buf[rs], rf = buf.readUInt32BE(rs) & 0xffffff, n = buf.readUInt32BE(rs + 4);
                let r = rs + 8;
                if (rf & 1) { pos = base + buf.readInt32BE(r); r += 4; }
                if (rf & 4) r += 4;
                for (let i = 0; i < n; i++) {
                    let d = dur, z = size, c = 0;
                    if (rf & 0x100) { d = buf.readUInt32BE(r); r += 4; }
                    if (rf & 0x200) { z = buf.readUInt32BE(r); r += 4; }
                    if (rf & 0x400) r += 4;
                    if (rf & 0x800) { c = v ? buf.readInt32BE(r) : buf.readUInt32BE(r); r += 4; }
                    if (pos + z > buf.length) return;
                    const raw = buf.slice(pos, pos + z), dts = Math.round(at * k), pts = Math.round((at + c) * k);
                    if (z) {
                        if (tr.kind === 'v') { const a = annexB(raw, tr); samples.push({ kind: 'v', codec: tr.codec, pts, dts, key: a.key, data: a.data }); }
                        else samples.push({ kind: 'a', codec: tr.codec, pts, dts: pts, key: false, data: tr.adts ? Buffer.concat([adtsHead(tr.adts, z), raw]) : raw });
                    }
                    at += d; pos += z;
                }
            });
        });
    });
    return samples;
}
function demux(buf, init) {
    if (isTs(buf)) return { container: 'ts', samples: demuxTs(buf) };
    const box = buf.length > 8 ? buf.toString('latin1', 4, 8) : '';
    if (/^(ftyp|styp|moof|moov|sidx|emsg|prft|free)$/.test(box)) {
        const tracks = init || parseInit(buf);
        return { container: 'mp4', samples: demuxMp4(buf, tracks) };
    }
    if (buf.length > 10 && buf.toString('latin1', 0, 3) === 'ID3') {
        const r = id3Stamp(buf), rest = buf.slice(r.end);
        if (isTs(rest)) return { container: 'ts', samples: demuxTs(rest) };
        return { container: 'raw', samples: demuxRaw(buf) };
    }
    throw fault('segmento non riconosciuto');
}

/* ---------- MPEG-TS out ---------- */
const CRC = (() => { const t = new Int32Array(256); for (let i = 0; i < 256; i++) { let c = i << 24; for (let k = 0; k < 8; k++) c = c & 0x80000000 ? (c << 1) ^ 0x04c11db7 : c << 1; t[i] = c; } return t; })();
function crc32(b, n) { let c = -1; for (let i = 0; i < n; i++) c = (c << 8) ^ CRC[((c >>> 24) ^ b[i]) & 255]; return c >>> 0; }
function section(pid, body, cc) {
    const p = Buffer.alloc(PKT, 0xff);
    p[0] = SYNC; p[1] = 0x40 | (pid >> 8); p[2] = pid & 255; p[3] = 0x10 | (cc & 15); p[4] = 0;
    body.copy(p, 5);
    p.writeUInt32BE(crc32(body, body.length), 5 + body.length);
    return p;
}
function stamp(b, o, mark, t) {
    t = ((t % 8589934592) + 8589934592) % 8589934592;
    b[o] = (mark << 4) | (Math.floor(t / 1073741824) << 1) | 1;
    const lo = t % 1073741824;
    b[o + 1] = (lo >>> 22) & 255; b[o + 2] = ((lo >>> 14) & 254) | 1; b[o + 3] = (lo >>> 7) & 255; b[o + 4] = ((lo << 1) & 254) | 1;
}
function createMuxer() {
    const cc = {};
    let codecs = { v: null, a: null }, version = 0, lastTables = -1e12;
    const next = (pid) => { cc[pid] = ((cc[pid] === undefined ? -1 : cc[pid]) + 1) & 15; return cc[pid]; };
    function tables() {
        const pat = Buffer.from([0, 0xb0, 13, 0, 1, 0xc1 | 0, 0, 0, 0, 1, 0xe0 | (PID_PMT >> 8), PID_PMT & 255]);
        const es = [], pcr = codecs.v ? PID_V : PID_A;
        if (codecs.v) es.push(STREAM_TYPE[codecs.v], 0xe0 | (PID_V >> 8), PID_V & 255, 0xf0, 0);
        if (codecs.a) es.push(STREAM_TYPE[codecs.a], 0xe0 | (PID_A >> 8), PID_A & 255, 0xf0, 0);
        const pmt = Buffer.from([2, 0xb0, 13 + es.length, 0, 1, 0xc1 | ((version & 31) << 1), 0, 0, 0xe0 | (pcr >> 8), pcr & 255, 0xf0, 0].concat(es));
        return [section(0, pat, next(0)), section(PID_PMT, pmt, next(PID_PMT))];
    }
    function pes(s, pid, withPcr) {
        const both = s.pts !== s.dts, hl = both ? 10 : 5, head = Buffer.alloc(9 + hl);
        head[2] = 1; head[3] = s.kind === 'v' ? 0xe0 : s.codec === 'aac' || s.codec === 'mp2' ? 0xc0 : 0xbd;
        const len = 3 + hl + s.data.length;
        head.writeUInt16BE(s.kind === 'a' && len < 65536 ? len : 0, 4);
        head[6] = 0x84; head[7] = both ? 0xc0 : 0x80; head[8] = hl;
        stamp(head, 9, both ? 3 : 2, s.pts);
        if (both) stamp(head, 14, 1, s.dts);
        const total = head.length + s.data.length, first = withPcr ? 176 : 184, n = total <= first ? 1 : 1 + Math.ceil((total - first) / 184);
        const out = Buffer.alloc(n * PKT, 0xff);
        let done = 0;
        for (let i = 0; i < n; i++) {
            const o = i * PKT, room = i === 0 ? first : 184, take = Math.min(room, total - done), stuff = room - take, pcrHere = i === 0 && withPcr;
            out[o] = SYNC; out[o + 1] = (i === 0 ? 0x40 : 0) | (pid >> 8); out[o + 2] = pid & 255;
            const af = pcrHere || stuff > 0;
            out[o + 3] = (af ? 0x30 : 0x10) | next(pid);
            let q = o + 4;
            if (af) {
                const al = (pcrHere ? 8 : 0) + stuff;       // the whole adaptation field, its length byte included
                out[q] = al - 1;
                if (al > 1) out[q + 1] = (pcrHere ? 0x10 : 0) | (i === 0 && s.key ? 0x40 : 0);
                if (pcrHere) {
                    const t = (((s.dts - 45000) % 8589934592) + 8589934592) % 8589934592, hi = Math.floor(t / 2);
                    out.writeUInt32BE(hi, q + 2); out[q + 6] = ((t % 2) << 7) | 0x7e; out[q + 7] = 0;
                }
                q += al;
            }
            for (let left = take; left > 0;) {
                if (done < head.length) { const c = head.copy(out, q, done, Math.min(head.length, done + left)); q += c; done += c; left -= c; }
                else { const c = s.data.copy(out, q, done - head.length, done - head.length + left); q += c; done += c; left -= c; }
            }
        }
        return out;
    }
    function write(samples) {
        const out = [];
        samples.forEach((s) => {
            if (codecs[s.kind] !== s.codec) { codecs = Object.assign({}, codecs, { [s.kind]: s.codec }); version++; lastTables = -1e12; }
        });
        samples.forEach((s) => {
            if (s.dts - lastTables > 36000 || s.key) { lastTables = s.dts; tables().forEach((t) => out.push(t)); }
            out.push(pes(s, s.kind === 'v' ? PID_V : PID_A, codecs.v ? s.kind === 'v' : true));
        });
        return Buffer.concat(out);
    }
    return { write };
}

module.exports = { demux, parseInit, createMuxer, adtsLength, isTs, fault, DRM };
