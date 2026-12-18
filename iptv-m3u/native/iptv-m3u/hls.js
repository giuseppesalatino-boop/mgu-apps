'use strict';
/**
 * hls.js - an M3U entry's address as the MPEG-TS stream playback.js and tvh-player take.
 *
 *   const h = createHls({ nx, log });
 *   h.open(url, headers, profile) -> Promise<{ status, res, abort, single }>   res: a Readable of MPEG-TS;
 *                                     single: the channel has one quality only
 *
 * What the address answers decides: an HLS playlist (master or media), or MPEG-TS itself, passed on as it is.
 * An HLS master's variant is chosen by the profile (playback.js's ladder: lowered when the stream runs dry):
 *   mgu-hd   the best up to 1080 lines and 8 Mbit/s
 *   mgu-sd   the best up to 576 lines, or 2 Mbit/s when the variants name no size
 *   mgu-low  the least that has a picture
 * Its sound may be a rendition of its own (EXT-X-MEDIA): Italian first, then the default one; both are laid on one
 * timeline. The timestamps go on across discontinuities (advertisements): the player has one clock.
 * Segments: MPEG-TS, fMP4 / CMAF, packed AAC (ts.js); AES-128 of the HLS standard (the key is the playlist's).
 * SAMPLE-AES and DRM key systems are refused at once (`permanent`: playback.js does not try again).
 * Live: three segments from the end, the playlist asked again while there is nothing new. No address is logged.
 * Plain Node 8. GPL-3.0-or-later.
 */
const crypto = require('crypto');
const url = require('url');
const { PassThrough, Readable } = require('stream');
const ts = require('./ts');

const WRAP = 8589934592, START_AT = 10 * 90000, JUMP = 10 * 90000;
const PLAYLIST_MAX = 4 * 1024 * 1024, SEGMENT_MAX = 48 * 1024 * 1024;
const fault = ts.fault;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- playlists ---------- */
function attrs(s) {
    const o = {}, re = /([A-Z0-9-]+)=("[^"]*"|[^,]*)/g;
    let m;
    while ((m = re.exec(s))) o[m[1]] = m[2].replace(/^"|"$/g, '');
    return o;
}
function keyOf(a, base) {
    if (!a.METHOD || a.METHOD === 'NONE') return null;
    if (a.METHOD !== 'AES-128' || (a.KEYFORMAT && a.KEYFORMAT !== 'identity')) return { drm: true };
    return { uri: url.resolve(base, a.URI || ''), iv: a.IV || null };
}
function parsePlaylist(text, base) {
    const lines = String(text).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (!lines.length || lines[0].replace(/^\uFEFF/, '').indexOf('#EXTM3U') !== 0) throw fault('la risposta non è una playlist HLS');
    if (lines.some((l) => l.indexOf('#EXT-X-STREAM-INF') === 0)) {
        const variants = [], media = [];
        lines.forEach((l, i) => {
            if (l.indexOf('#EXT-X-MEDIA:') === 0) { const a = attrs(l.slice(13)); if (a.URI) a.URI = url.resolve(base, a.URI); media.push(a); }
            else if (l.indexOf('#EXT-X-STREAM-INF:') === 0) {
                let n = i + 1;
                while (n < lines.length && lines[n][0] === '#') n++;
                if (n >= lines.length) return;
                const a = attrs(l.slice(18)), r = /^(\d+)x(\d+)$/i.exec(a.RESOLUTION || '');
                variants.push({ url: url.resolve(base, lines[n]), bw: Number(a.BANDWIDTH) || 0, height: r ? Number(r[2]) : 0, codecs: a.CODECS || '', audio: a.AUDIO || null });
            }
        });
        return { master: true, variants, media };
    }
    const p = { master: false, target: 6, seq: 0, end: false, segs: [] };
    let dur = 0, key = null, map = null, disc = false, range = null, rangeEnd = 0, gap = false;
    lines.forEach((l) => {
        if (l[0] !== '#') {
            p.segs.push({ seq: p.seq + p.segs.length, url: url.resolve(base, l), dur, key, map, disc, range, gap });
            disc = false; range = null; dur = 0; gap = false;
        } else if (l.indexOf('#EXTINF:') === 0) dur = parseFloat(l.slice(8)) || 0;
        else if (l.indexOf('#EXT-X-TARGETDURATION:') === 0) p.target = Math.max(1, parseInt(l.slice(22), 10) || 6);
        else if (l.indexOf('#EXT-X-MEDIA-SEQUENCE:') === 0) p.seq = parseInt(l.slice(22), 10) || 0;
        else if (l === '#EXT-X-DISCONTINUITY') disc = true;
        else if (l === '#EXT-X-ENDLIST') p.end = true;
        else if (l === '#EXT-X-GAP') gap = true;
        else if (l.indexOf('#EXT-X-KEY:') === 0) key = keyOf(attrs(l.slice(11)), base);
        else if (l.indexOf('#EXT-X-MAP:') === 0) {
            const a = attrs(l.slice(11)), m = /^(\d+)(?:@(\d+))?$/.exec(a.BYTERANGE || '');
            map = { url: url.resolve(base, a.URI || ''), range: m ? [Number(m[2]) || 0, Number(m[1])] : null, key };
        } else if (l.indexOf('#EXT-X-BYTERANGE:') === 0) {
            const m = /^(\d+)(?:@(\d+))?$/.exec(l.slice(17));
            if (m) { const at = m[2] !== undefined ? Number(m[2]) : rangeEnd; range = [at, Number(m[1])]; rangeEnd = at + Number(m[1]); }
        }
    });
    return p;
}
function pickVariant(list, profile) {
    const video = list.filter((v) => v.height || !v.codecs || /avc|hvc|hev/i.test(v.codecs));
    const ok = (video.length ? video : list).filter((v) => !/dvh|dvav|av01|vp0?9/i.test(v.codecs));
    if (!ok.length) return null;
    const asc = ok.slice().sort((a, b) => a.height - b.height || a.bw - b.bw);
    if (profile === 'mgu-low') return asc[0];
    const fits = asc.filter((v) => (profile === 'mgu-sd' ? (v.height ? v.height <= 576 : v.bw <= 2e6) : v.height <= 1088 && v.bw <= 8e6));
    return fits.length ? fits[fits.length - 1] : asc[0];
}
function pickAudio(media, group) {
    const l = media.filter((m) => m.TYPE === 'AUDIO' && m['GROUP-ID'] === group);
    const it = l.filter((m) => /^it/i.test(m.LANGUAGE || '')), d = l.filter((m) => m.DEFAULT === 'YES');
    const a = it.filter((m) => m.DEFAULT === 'YES')[0] || it[0] || d[0] || l[0];
    return a && a.URI ? a : null;             // without an address the sound is in the variant itself
}

/* ---------- the stream ---------- */
function createHls(o) {
    const nx = o.nx, log = o.log || (() => {});

    function open(address, headers, profile) {
        const live = new Set();
        let single = true;
        let closed = false;
        const closedError = () => { const e = new Error('chiuso'); e.closed = true; return e; };
        /** one GET, its body whole: { status, url (after redirects), body, type } */
        async function get(u, opts) {
            if (closed) throw closedError();
            const h = Object.assign({}, headers, opts && opts.range ? { Range: 'bytes=' + opts.range[0] + '-' + (opts.range[0] + opts.range[1] - 1) } : null);
            const r = await nx.stream({ url: u, headers: h, timeoutMs: 12000 });
            if (closed) { r.abort(); throw closedError(); }
            return body(r, (opts && opts.max) || SEGMENT_MAX);
        }
        /** an answer's body; `stream(first bytes)` may take the answer as a stream instead: { direct } */
        function body(r, max, stream) {
            return new Promise((resolve, reject) => {
                const parts = [];
                let size = 0, timer = null, done = false;
                const end = (fn, v) => { if (done) return; done = true; clearTimeout(timer); live.delete(stop); fn(v); };
                const stop = () => { r.abort(); end(reject, closedError()); };
                const arm = () => { clearTimeout(timer); timer = setTimeout(() => { r.abort(); end(reject, fault('il server non risponde')); }, 12000); };
                live.add(stop); arm();
                const onData = (d) => {
                    if (done) return;
                    if (stream && !size) {
                        const direct = stream(d);
                        if (direct) { r.res.removeListener('data', onData); end(resolve, { direct }); return; }
                    }
                    size += d.length;
                    if (size > max) { r.abort(); end(reject, fault('risposta troppo grande')); return; }
                    parts.push(d); arm();
                };
                r.res.on('data', onData);
                r.res.on('end', () => end(resolve, { status: r.status, url: r.url, body: Buffer.concat(parts), type: String(r.headers['content-type'] || '') }));
                r.res.on('aborted', () => end(reject, fault('connessione interrotta')));
                r.res.on('error', (e) => end(reject, e));
            });
        }
        async function playlist(u) {
            const r = await get(u, { max: PLAYLIST_MAX });
            if (r.status !== 200) throw httpFault(r.status);
            return { url: r.url, list: parsePlaylist(r.body.toString('utf8'), r.url) };
        }
        function httpFault(s) {
            if (s === 403 || s === 451) return fault('il canale rifiuta la connessione (' + s + '): indirizzo scaduto o non disponibile da qui', true);
            if (s === 404 || s === 410) return fault('il canale non esiste più a questo indirizzo (' + s + ')', true);
            return fault('il server del canale risponde ' + s);
        }

        /* one playlist's segments, in order, the next one fetched ahead */
        function feed(first, firstUrl, behind) {
            const keys = {}, maps = {};
            let list = first, at = null, ahead = null, loadedAt = Date.now(), lastNew = Date.now();
            if (list.end) at = list.seq;
            else {
                let k = list.segs.length, sum = 0;
                const want = Math.max(3 * list.target, behind || 0);
                while (k > 0 && (sum < want || list.segs.length - k < 3)) { k--; sum += list.segs[k].dur || list.target; }
                at = list.seq + Math.max(0, k);
            }
            async function bytes(u, range, key, seq) {
                let r;
                for (let t = 0; ; t++) {
                    try { r = await get(u, { range }); if (r.status === 200 || r.status === 206) break; if (r.status < 500 || t >= 2) throw httpFault(r.status); }
                    catch (e) { if (e.closed || e.permanent || t >= 2) throw e; }
                    await sleep(400 * (t + 1));
                }
                let b = r.body;
                if (range && r.status === 200) b = b.slice(range[0], range[0] + range[1]);     // the server ignored the range
                if (!key) return b;
                if (!keys[key.uri]) {
                    const k = await get(key.uri, { max: 4096 });
                    if (k.status !== 200 || k.body.length !== 16) throw fault(ts.DRM, true);
                    keys[key.uri] = k.body;
                }
                let iv = Buffer.alloc(16);
                if (key.iv) iv = Buffer.from(key.iv.replace(/^0x/i, '').padStart(32, '0').slice(-32), 'hex'); else iv.writeUInt32BE(seq >>> 0, 12);
                const d = crypto.createDecipheriv('aes-128-cbc', keys[key.uri], iv);
                return Buffer.concat([d.update(b), d.final()]);
            }
            async function load(s) {
                if (s.key && s.key.drm) throw fault(ts.DRM, true);
                let init = null;
                if (s.map) {
                    const id = s.map.url + '|' + (s.map.range || '');
                    if (!maps[id]) { Object.keys(maps).forEach((k) => { delete maps[k]; }); maps[id] = ts.parseInit(await bytes(s.map.url, s.map.range, s.map.key, s.seq)); }
                    init = maps[id];
                }
                const r = ts.demux(await bytes(s.url, s.range, s.key, s.seq), init);
                return { samples: r.samples, wraps: r.container !== 'mp4', disc: s.disc, dur: s.dur };
            }
            async function one() {
                let misses = 0, gapBefore = false;
                for (;;) {
                    if (closed) throw closedError();
                    const last = list.seq + list.segs.length;
                    if (at < list.seq) { log('segmenti persi: riprendo dal vivo'); at = Math.max(list.seq, last - 3); gapBefore = true; }
                    if (at > last + 5) { at = Math.max(list.seq, last - 3); gapBefore = true; }       // the numbering started again
                    if (at < last) {
                        const s = list.segs[at - list.seq];
                        at++;
                        if (s.gap) { gapBefore = true; continue; }
                        try { const r = await load(s); if (gapBefore) r.disc = true; return r; }
                        catch (e) { if (e.closed || (e.permanent && e.message === ts.DRM) || ++misses >= 3) throw e; gapBefore = true; continue; }
                    }
                    if (list.end) return null;
                    const wait = loadedAt + Math.max(1000, list.target * 500) - Date.now();
                    if (wait > 0) await sleep(wait);
                    const before = list.seq + list.segs.length;
                    try { list = (await playlist(firstUrl)).list; }
                    catch (e) { if (e.closed || ++misses >= 4) throw e; }
                    loadedAt = Date.now();
                    if (list.seq + list.segs.length !== before) lastNew = Date.now();
                    else if (Date.now() - lastNew > Math.max(30000, list.target * 5000)) throw fault('il canale non manda più nulla');
                }
            }
            return { next() { const p = ahead || one(); ahead = p.then((r) => { if (!r) return null; const n = one(); n.catch(() => {}); ahead = n; return r; }); const q = ahead; return q; } };
        }

        /* one timeline: each segment's times moved so that they go on from what was sent */
        function timeline() {
            const offs = [], end = { v: null, a: null }, last = { v: null, a: null };
            function near(t, want, wraps) { return wraps ? t + Math.round((want - t) / WRAP) * WRAP : t; }
            /** how long a segment's last sample lasts: its ADTS frames counted, else the samples' mean distance */
            function tail(l) {
                const s = l[l.length - 1];
                if (s.codec === 'aac') { const d = ts.adtsLength(s.data); if (d) return d; }
                return l.length > 1 ? Math.min(9000, Math.max(1, Math.round((s.dts - l[0].dts) / (l.length - 1)))) : 3600;
            }
            function place(seg, force) {
                const by = { v: seg.samples.filter((s) => s.kind === 'v'), a: seg.samples.filter((s) => s.kind === 'a') };
                const main = by.v.length ? 'v' : 'a';
                if (!by[main].length) return [];
                const low = (l) => l.reduce((m, s) => Math.min(m, s.dts), Infinity), first = low(by[main]);
                const want = end[main] !== null ? end[main] : end.v !== null ? end.v : end.a !== null ? end.a : START_AT;
                let off = null, best = Infinity;
                offs.forEach((x) => { const d = Math.abs(near(first + x, want, seg.wraps) - want); if (d < best) { best = d; off = x; } });
                if (off === null || best > (force ? 900 : JUMP)) {
                    // a new stretch (an advertisement): right after what was sent, neither its picture nor its sound over it
                    off = want - first;
                    if (main === 'v' && by.a.length && end.a !== null) {
                        const a0 = near(low(by.a), first, seg.wraps) + off;
                        if (a0 < end.a && end.a - a0 < 45000) off += end.a - a0;
                    }
                    offs.push(off);
                    if (offs.length > 8) offs.shift();
                }
                const k = near(first + off, want, seg.wraps) - first;
                const out = [];
                ['v', 'a'].forEach((kind) => {
                    by[kind].forEach((s) => {
                        let dts = s.dts + k, pts = s.pts + k;
                        if (seg.wraps) { dts = near(dts, want, true); pts = near(pts, dts, true); }
                        if (dts < 0) return;
                        if (last[kind] !== null && dts <= last[kind]) {
                            if (kind === 'a') return;                  // sound already sent
                            dts = last[kind] + 1;                      // a picture is never left out: the next ones need it
                        }
                        if (dts > pts) pts = dts;
                        last[kind] = dts;
                        out.push(Object.assign({}, s, { dts, pts }));
                    });
                    if (by[kind].length && last[kind] !== null) end[kind] = last[kind] + tail(by[kind]);
                });
                return out;
            }
            return { place, end };
        }

        async function start(text, base) {
            let p = parsePlaylist(text, base), where = base, audio = null;
            if (p.master) {
                const v = pickVariant(p.variants, profile);
                if (!v) throw fault('nessuna qualità che questa unità sappia riprodurre', true);
                single = pickVariant(p.variants, 'mgu-low') === pickVariant(p.variants, 'mgu-hd');
                const a = v.audio ? pickAudio(p.media, v.audio) : null;
                log('variante ' + (v.height ? v.height + 'p ' : '') + Math.round(v.bw / 1000) + ' kbit/s di ' + p.variants.length + (a ? ', audio separato ' + (a.LANGUAGE || a.NAME || '') : ''));
                const got = await Promise.all([playlist(v.url), a && a.URI !== v.url ? playlist(a.URI) : null]);
                p = got[0].list; where = v.url; audio = got[1] ? { list: got[1].list, url: a.URI } : null;
                if (p.master) throw fault('playlist HLS non valida');
            }
            if (!p.segs.length) throw fault('il canale è vuoto in questo momento');
            const vf = feed(p, where), af = audio && audio.list.segs.length ? feed(audio.list, audio.url, 0) : null;
            const line = timeline(), mux = ts.createMuxer();
            let held = [], afDone = !af, first = true;
            /** the next piece of the stream, or null at its end */
            async function piece() {
                const seg = await vf.next();
                if (!seg) return null;
                const out = line.place(seg, seg.disc);
                if (first && !out.length) throw fault('segmento senza video o audio');
                const until = line.end.v !== null ? line.end.v : line.end.a;
                if (af && !afDone) {
                    for (let n = 0; n < 8 && (line.end.a === null || line.end.a < until); n++) {
                        let a;
                        try { a = await af.next(); } catch (e) { if (e.closed || e.permanent) throw e; log('audio: ' + e.message); afDone = true; break; }
                        if (!a) { afDone = true; break; }
                        held = held.concat(line.place(Object.assign(a, { samples: a.samples.filter((s) => s.kind === 'a') }), false));
                    }
                }
                let all = out;
                if (held.length) { all = out.concat(held.filter((s) => s.dts <= until)); held = held.filter((s) => s.dts > until); }
                // a stream starts with a key frame, and its sound not before it
                if (first) {
                    const k = all.filter((s) => s.kind === 'v' && s.key)[0];
                    if (k) all = all.filter((s) => s.dts >= k.dts);
                    first = false;
                }
                all.sort((x, y) => x.dts - y.dts || (x.kind === 'v' ? -1 : 1));
                return mux.write(all);
            }
            let ready = await piece(), busy = false;
            if (!ready) throw fault('il canale è vuoto in questo momento');
            const res = new Readable({ highWaterMark: 512 * 1024, read() {
                if (busy || closed) return;
                busy = true;
                (ready ? Promise.resolve(ready) : piece()).then((b) => {
                    ready = null; busy = false;
                    if (closed) return;
                    if (!b) res.push(null); else if (b.length) res.push(b); else setImmediate(() => res._read());
                }, (e) => { busy = false; if (!closed && !e.closed) res.emit('error', e); });
            } });
            return res;
        }

        function abort() { closed = true; Array.from(live).forEach((f) => f()); }

        /* the first answer: a playlist, a link inside a small answer (Rai's relinker), or the stream itself */
        async function enter(u, hops) {
            const r = await nx.stream({ url: u, headers, timeoutMs: 15000 });
            if (closed) { r.abort(); throw closedError(); }
            if (r.status !== 200) { r.res.resume(); r.abort(); throw httpFault(r.status); }
            const b = await body(r, PLAYLIST_MAX, /mpegurl/i.test(r.headers['content-type'] || '') ? null : (d) => {
                // the first bytes are MPEG-TS's: the stream itself, passed on (taken here, in the same turn: nothing is lost)
                if (d[0] !== 0x47) return null;
                const direct = new PassThrough({ highWaterMark: 512 * 1024 });
                direct.write(d);
                r.res.pipe(direct);
                r.res.on('error', (e) => direct.emit('error', e));
                r.res.on('aborted', () => { if (!closed) direct.emit('error', fault('connessione interrotta')); });
                live.add(() => r.abort());
                return direct;
            });
            if (b.direct) return b.direct;
            if (!b.body.length) throw fault('il canale è vuoto in questo momento');
            const text = b.body.toString('utf8').replace(/^\uFEFF/, '').trim();
            if (text.indexOf('#EXTM3U') === 0) return start(text, b.url);
            if (/<MPD[\s>]/.test(text.slice(0, 2000))) throw fault('flusso DASH (.mpd): non supportato', true);
            const link = /^https?:\/\/\S+$/.exec(text) || /<url[^>]*>\s*(?:<!\[CDATA\[)?\s*(https?:\/\/[^\]<\s]+)/i.exec(text);
            if (link && hops < 3) return enter((link[1] || link[0]).replace(/&amp;/g, '&'), hops + 1);
            throw fault('il canale non risponde con un flusso riproducibile', true);
        }
        return enter(address, 0).then((res) => ({ status: 200, res, abort, single }), (e) => { abort(); throw e; });
    }
    return { open };
}

module.exports = { createHls, parsePlaylist, pickVariant, pickAudio };
