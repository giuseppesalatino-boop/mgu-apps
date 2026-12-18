'use strict';
/**
 * epg.js - the TV guide from an XMLTV address (.xml or .xml.gz), for an M3U list's channels.
 *
 *   const g = createEpg({ nx, log, now });
 *   g.use(address | null, channels)    another list: the guide is loaded in the background, again every 8 hours
 *   g.of(channel, n)                   [{ start, stop, title, text }] (seconds since 1970) from now, n at most
 *   g.state()                          { state: 'none' | 'loading' | 'ready' | 'error', channels, programmes, error }
 *
 * The file is read as it comes (tens of megabytes unpacked) and only the list's channels are kept, from an hour ago to
 * 36 hours ahead. A channel is found by its tvg-id, else by its name ("Rai 1" is "Rai 1 HD").
 * Plain Node 8. GPL-3.0-or-later.
 */
const zlib = require('zlib');
const { PassThrough } = require('stream');
const { StringDecoder } = require('string_decoder');

const AGAIN_MS = 8 * 3600000, RETRY_MS = 10 * 60000, AHEAD_S = 36 * 3600, UNPACKED_MAX = 600 * 1024 * 1024;

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const text = (s) => String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => {
    if (e[0] !== '#') return ENT[e] || m;
    const c = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : '';
}).replace(/\s+/g, ' ').trim();
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\b(full ?hd|fhd|uhd|hd|sd|4k)\b/g, ' ').replace(/[^a-z0-9+]+/g, '');
/** "20261218060000 +0100" -> seconds since 1970 */
function when(s) {
    const m = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?\s*([+-]\d{4})?/.exec(s || '');
    if (!m) return 0;
    const z = m[7] ? (m[7][0] === '-' ? -1 : 1) * (Number(m[7].slice(1, 3)) * 3600 + Number(m[7].slice(3)) * 60) : 0;
    return Date.UTC(m[1], m[2] - 1, m[3], m[4], m[5], m[6] || 0) / 1000 - z;
}

function createEpg(o) {
    const nx = o.nx, log = o.log || (() => {}), now = o.now || Date.now, told = o.onState || (() => {});     // the guide is there, or is not
    let address = null, wanted = null, run = 0, timer = null, data = new Map();
    let st = { state: 'none', channels: 0, programmes: 0, error: null };

    function use(a, channels) {
        run++;
        clearTimeout(timer);
        const same = a && a === address;
        address = a || null;
        if (!same) data = new Map();
        st = { state: address ? 'loading' : 'none', channels: 0, programmes: 0, error: null };
        wanted = { ids: new Map(), names: new Map() };
        channels.forEach((c) => {
            const add = (m, k) => { if (!k) return; const l = m.get(k); if (l) { if (l.indexOf(c.id) < 0) l.push(c.id); } else m.set(k, [c.id]); };
            add(wanted.ids, String(c.tvg || '').toLowerCase());
            [c.name, c.tvgName].forEach((n) => add(wanted.names, norm(n)));
        });
        if (address) load(run);
    }
    function again(mine, ms) { if (mine === run) { timer = setTimeout(() => load(mine), ms); if (timer.unref) timer.unref(); } }
    async function load(mine) {
        try {
            const r = await nx.stream({ url: address, headers: { 'User-Agent': 'Mozilla/5.0', Accept: '*/*' }, timeoutMs: 30000 });
            if (mine !== run) { r.abort(); return; }
            if (r.status !== 200) { r.res.resume(); r.abort(); throw new Error('HTTP ' + r.status); }
            const got = await read(r, mine);
            if (!got) return;
            data = got.byChannel;
            st = { state: 'ready', channels: data.size, programmes: got.count, error: null };
            told();
            log('guida TV: ' + got.count + ' programmi per ' + data.size + ' canali');
            again(mine, AGAIN_MS);
        } catch (e) {
            if (mine !== run) return;
            st = Object.assign({}, st, { state: data.size ? 'ready' : 'error', error: e.message });
            told();
            log('guida TV: ' + (e.code || e.message));
            again(mine, RETRY_MS);
        }
    }
    function read(r, mine) {
        return new Promise((resolve, reject) => {
            const byXml = new Map();                    // the guide's channel id -> the list's channel ids
            const tmp = new Map();                      // the list's channel id -> { exact, events }
            const t0 = now() / 1000 - 3600, t1 = now() / 1000 + AHEAD_S, dec = new StringDecoder('utf8');
            let buf = '', size = 0, count = 0, src = null, done = false, idle = null;
            const finish = (fn, v) => { if (done) return; done = true; clearTimeout(idle); r.abort(); fn(v); };
            const arm = () => { clearTimeout(idle); idle = setTimeout(() => finish(reject, new Error('download interrotto')), 30000); };
            function owners(id) {
                const k = id.toLowerCase();
                let v = byXml.get(k);
                if (!v) { v = { exact: wanted.ids.get(k) || [], name: [] }; byXml.set(k, v); }
                return v;
            }
            function channel(s) {
                const id = /\bid="([^"]*)"/.exec(s);
                if (!id) return;
                const v = owners(text(id[1])), re = /<display-name[^>]*>([\s\S]*?)<\/display-name>/g;
                let m;
                while ((m = re.exec(s))) (wanted.names.get(norm(text(m[1]))) || []).forEach((c) => { if (v.name.indexOf(c) < 0) v.name.push(c); });
            }
            function programme(s) {
                const h = s.slice(0, s.indexOf('>')), id = /\bchannel="([^"]*)"/.exec(h);
                if (!id) return;
                const v = byXml.get(text(id[1]).toLowerCase()) || owners(text(id[1]));
                if (!v.exact.length && !v.name.length) return;
                const start = when((/\bstart="([^"]*)"/.exec(h) || [])[1]), stop = when((/\bstop="([^"]*)"/.exec(h) || [])[1]);
                if (!start || stop < t0 || start > t1) return;
                const ev = { start, stop: stop || start + 3600, title: text((/<title[^>]*>([\s\S]*?)<\/title>/.exec(s) || [])[1]), text: text((/<desc[^>]*>([\s\S]*?)<\/desc>/.exec(s) || [])[1]).slice(0, 600) };
                if (!ev.title) return;
                const put = (c, exact) => {
                    let k = tmp.get(c);
                    if (!k || (exact && !k.exact)) { k = { exact, from: v, events: [] }; tmp.set(c, k); }
                    if (k.from === v) { k.events.push(ev); count++; }       // one guide channel per list channel
                };
                v.exact.forEach((c) => put(c, true));
                v.name.forEach((c) => { if (v.exact.indexOf(c) < 0) put(c, false); });
            }
            function eat(last) {
                let at = 0;
                for (;;) {
                    const p = buf.indexOf('<programme', at), c = buf.indexOf('<channel', at);
                    const isC = c >= 0 && (p < 0 || c < p), s = isC ? c : p;
                    if (s < 0) { at = Math.max(at, buf.length - 16); break; }
                    const close = isC ? '</channel>' : '</programme>', e = buf.indexOf(close, s);
                    if (e < 0) { at = s; break; }
                    (isC ? channel : programme)(buf.slice(s, e));
                    at = e + close.length;
                }
                buf = last ? '' : buf.slice(at);
                if (buf.length > 4 * 1024 * 1024) finish(reject, new Error('non è un file XMLTV'));
            }
            function sink(x) {
                x.on('data', (d) => {
                    if (done) return;
                    if (mine !== run) return finish(resolve, null);
                    arm(); size += d.length;
                    if (size > UNPACKED_MAX) return finish(reject, new Error('guida troppo grande'));
                    buf += dec.write(d); eat(false);
                });
                x.on('end', () => {
                    if (done) return;
                    buf += dec.end(); eat(true);
                    const out = new Map();
                    tmp.forEach((v, k) => out.set(String(k), v.events.sort((a, b) => a.start - b.start)));
                    if (!byXml.size) return finish(reject, new Error('non è un file XMLTV'));
                    finish(resolve, { byChannel: out, count });
                });
                x.on('error', (e) => finish(reject, e));
            }
            r.res.on('aborted', () => finish(reject, new Error('download interrotto')));
            r.res.on('error', (e) => finish(reject, e));
            arm();
            let onChunk = null;                         // what takes the bytes: the gunzip, or the text itself
            r.res.on('data', (d) => {
                if (done) return;
                if (!onChunk) {
                    if (d[0] === 0x1f && d[1] === 0x8b) {
                        src = zlib.createGunzip(); sink(src);
                        onChunk = (x) => { if (!src.write(x)) { r.res.pause(); src.once('drain', () => r.res.resume()); } };
                        r.res.on('end', () => src.end());
                    } else { src = new PassThrough(); sink(src); onChunk = (x) => { src.write(x); }; r.res.on('end', () => src.end()); }
                }
                onChunk(d);
            });
            r.res.once('end', () => { if (!src && !size) finish(reject, new Error('risposta vuota')); });
        });
    }
    function of(c, n) {
        const t = now() / 1000 - 60;
        return (data.get(String(c.id)) || []).filter((e) => e.stop > t).slice(0, n);
    }
    return { use, of, state: () => Object.assign({}, st) };
}

module.exports = { createEpg, when, norm };
