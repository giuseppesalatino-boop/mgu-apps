'use strict';
/**
 * m3u.js - an M3U playlist (a link, or a file sent from the phone) as the source of channels, with the shape client.js
 * and playback.js use. It takes the place of amn-iptv's xtream.js.
 *
 *   const x = createM3u({ nx, log, now });
 *   await x.signIn({ url, text, epg }) -> account { kind: 'link' | 'file', server, text?, epg, serverName, at }
 *   x.use(account); await x.info(); await x.categories(); await x.channels(cat); await x.allChannels()
 *   await x.shortEpg(id, n); await x.stream(id, profile); await x.logo(url); x.profiles()
 *
 * Read from a line: #EXTINF's name, tvg-id, tvg-name, tvg-logo, tvg-chno, group-title; #EXTGRP; the header's url-tvg /
 * x-tvg-url; the user agent and the referrer (#EXTVLCOPT, #EXTHTTP, "|User-Agent=..." after the address).
 * A channel's id is made from its name and group, so favourites stay when the list is loaded again with new addresses.
 * Entries this player cannot play are left out and counted: web pages (YouTube, Twitch), DASH (.mpd), files.
 * A link is loaded again every 6 hours. No address is logged (they may hold a login).
 * Plain Node 8. GPL-3.0-or-later.
 */
const url = require('url');
const { createHls } = require('./hls');
const { createEpg } = require('./epg');

const LIST_MAX = 64 * 1024 * 1024, LOGO_MAX = 1024 * 1024, AGAIN_MS = 6 * 3600000;
const CHANNELS_MAX = 60000;
const UA = 'HbbTV/1.6.1';                       // what the public Italian lists ask for
const UA_RAI = 'raiplayappletv';
const HEVC = /\b(hevc|h\.?265|x265|4k|uhd|2160p)\b/i;
const OTHER = 'Altri canali';

/** a whole number from 1 to 2^31, the same for the same text */
function idOf(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return ((h >>> 0) % 2147483646) + 1; }
/** why an address cannot be played here, or null */
function unplayable(u) {
    if (!/^https?:\/\//i.test(u)) return 'protocollo';
    const p = url.parse(u), h = (p.hostname || '').toLowerCase(), f = (p.pathname || '').toLowerCase();
    if (/(^|\.)(youtube\.com|youtu\.be|twitch\.tv|dailymotion\.com|facebook\.com)$/.test(h)) return 'pagina web';
    if (/\.mpd$/.test(f)) return 'DASH';
    if (/\.(mp4|mkv|avi|mov|wmv|mp3|flv|webm)$/.test(f)) return 'file';
    return null;
}
function parse(text) {
    const lines = String(text || '').replace(/^\uFEFF/, '').split(/\r\n|\n|\r/);
    const out = { channels: [], groups: [], epg: null, skipped: {} };
    const groups = new Map(), ids = new Set();
    let inf = null, opt = {};
    if (!lines.some((l) => /^\s*#EXT(M3U|INF)/.test(l))) return out;
    for (let i = 0; i < lines.length; i++) {
        const l = lines[i].trim();
        if (!l) continue;
        if (l[0] === '#') {
            let m;
            if (/^#EXTM3U/.test(l)) { m = /(?:url-tvg|x-tvg-url)="([^"]+)"/i.exec(l); if (m && !out.epg) out.epg = m[1].split(',')[0].trim(); }
            else if (/^#EXTINF:/.test(l)) {
                const a = {}, re = /([a-z0-9-]+)="([^"]*)"/gi;
                let end = 8;
                while ((m = re.exec(l))) { a[m[1].toLowerCase()] = m[2]; end = re.lastIndex; }
                const c = l.indexOf(',', end);
                inf = { a, name: (c >= 0 ? l.slice(c + 1).trim() : '') || a['tvg-name'] || '' };
            } else if ((m = /^#EXTGRP:(.+)$/.exec(l))) opt.group = m[1].trim();
            else if ((m = /^#EXTVLCOPT:http-user-agent=(.+)$/i.exec(l))) opt.ua = m[1].trim();
            else if ((m = /^#EXTVLCOPT:http-referr?er=(.+)$/i.exec(l))) opt.ref = m[1].trim();
            else if ((m = /^#EXTHTTP:(\{.*\})$/.exec(l))) {
                try { const h = JSON.parse(m[1]); Object.keys(h).forEach((k) => { if (/^user-agent$/i.test(k)) opt.ua = String(h[k]); if (/^referer$/i.test(k)) opt.ref = String(h[k]); }); } catch (e) { /* not for us */ }
            }
            continue;
        }
        const x = inf || { a: {}, name: '' }, o = opt;
        inf = null; opt = {};
        let u = l;
        const bar = l.indexOf('|');
        if (bar > 0) {
            u = l.slice(0, bar);
            l.slice(bar + 1).split('&').forEach((kv) => {
                const e = kv.indexOf('='), k = kv.slice(0, e).toLowerCase();
                let v = kv.slice(e + 1);
                try { v = decodeURIComponent(v); } catch (er) { /* as it is */ }
                if (k === 'user-agent') o.ua = v; else if (k === 'referer') o.ref = v;
            });
        }
        const why = unplayable(u);
        if (why) { out.skipped[why] = (out.skipped[why] || 0) + 1; continue; }
        if (out.channels.length >= CHANNELS_MAX) { out.skipped.limite = (out.skipped.limite || 0) + 1; continue; }
        const g = (x.a['group-title'] || o.group || OTHER).split(';')[0].trim() || OTHER, gk = g.toLowerCase();
        if (!groups.has(gk)) { const c = { id: String(idOf('g|' + gk)), name: g, count: 0 }; groups.set(gk, c); out.groups.push(c); }
        const group = groups.get(gk);
        group.count++;
        const name = x.name || url.parse(u).hostname || '?';
        let id = idOf(name.toLowerCase() + '|' + gk);
        while (ids.has(id)) id = (id % 2147483646) + 1;
        ids.add(id);
        const ua = o.ua || x.a['user-agent'] || x.a['http-user-agent'] || null;
        out.channels.push({ id, name, icon: /^https?:\/\//i.test(x.a['tvg-logo'] || '') ? x.a['tvg-logo'] : '', cat: group.id,
            num: Number(x.a['tvg-chno']) || null, hevc: HEVC.test(name), tvg: x.a['tvg-id'] || '', tvgName: x.a['tvg-name'] || '', url: u, ua, ref: o.ref || null });
    }
    return out;
}

function createM3u(o) {
    const nx = o.nx, log = o.log || (() => {}), now = o.now || Date.now;
    const hls = createHls({ nx, log }), epg = createEpg({ nx, log, now, onState: o.onGuide });
    let acc = null, list = null, at = 0, loading = null;
    const byId = new Map();

    const hostOf = (u) => { const m = /^https?:\/\/(?:[^@/]*@)?([^/?#]+)/i.exec(String(u || '')); return m ? m[1] : '?'; };
    async function download(address) {
        let r;
        try { r = await nx.stream({ url: address, headers: { 'User-Agent': UA, Accept: '*/*' }, timeoutMs: 20000 }); }
        catch (e) {
            const x = new Error(e.code === 'EOFFLINE' ? 'nessuna connessione a internet (hotspot o Wi-Fi nello Store)' : 'nessuna risposta da ' + hostOf(address) + (e.code ? ' (' + e.code + ')' : ''));
            x.code = e.code;
            throw x;
        }
        if (r.status !== 200) { r.res.resume(); r.abort(); throw new Error(hostOf(address) + ' risponde HTTP ' + r.status); }
        return new Promise((resolve, reject) => {
            const parts = [];
            let size = 0, t = null;
            const arm = () => { clearTimeout(t); t = setTimeout(() => { r.abort(); reject(new Error('download della lista interrotto')); }, 20000); };
            arm();
            r.res.on('data', (d) => { arm(); size += d.length; parts.push(d); if (size > LIST_MAX) { clearTimeout(t); r.abort(); reject(new Error('lista troppo grande')); } });
            r.res.on('end', () => { clearTimeout(t); resolve(Buffer.concat(parts).toString('utf8')); });
            r.res.on('aborted', () => { clearTimeout(t); reject(new Error('download della lista interrotto')); });
            r.res.on('error', (e) => { clearTimeout(t); reject(e); });
        });
    }
    function take(p) {
        list = p; at = now();
        byId.clear();
        p.channels.forEach((c) => byId.set(String(c.id), c));
        const s = Object.keys(p.skipped).map((k) => p.skipped[k] + ' ' + k);
        log(p.channels.length + ' canali in ' + p.groups.length + ' gruppi' + (s.length ? ', esclusi: ' + s.join(', ') : ''));
        epg.use((acc && acc.epg) || p.epg, p.channels);
    }
    async function signIn(f) {
        const link = String((f && f.url) || '').trim(), text = String((f && f.text) || ''), guide = String((f && f.epg) || '').trim();
        if (guide && !/^https?:\/\//i.test(guide)) throw new Error('l\'indirizzo della guida deve iniziare con http:// o https://');
        if (!link && !text.trim()) throw new Error('inserisci il link della lista, oppure scegli il file');
        if (!text.trim() && !/^https?:\/\//i.test(link)) throw new Error('il link deve iniziare con http:// o https://');
        const file = !!text.trim(), p = parse(file ? text : await download(link));
        if (!p.channels.length) throw new Error('nessun canale riproducibile in questa lista');
        return { kind: file ? 'file' : 'link', server: file ? 'file' : link, text: file ? text : null, epg: guide || null,
            serverName: file ? 'Lista M3U' : hostOf(link), channels: p.channels.length, skipped: p.skipped, at: now() };
    }
    function use(account) {
        acc = account || null; list = null; at = 0; loading = null;
        byId.clear(); epg.use(null, []);
    }
    function load() {
        if (!acc) { const e = new Error('nessuna lista'); e.code = 'EAUTH'; return Promise.reject(e); }
        if (list && (acc.text || now() - at < AGAIN_MS)) return Promise.resolve(list);
        if (!loading) {
            const mine = acc;
            loading = (acc.text ? Promise.resolve(acc.text) : download(acc.server)).then((t) => {
                loading = null;
                if (acc !== mine) throw new Error('lista cambiata');
                const p = parse(t);
                if (!p.channels.length) throw new Error('il link non contiene più canali');
                take(p);
                return list;
            }).catch((e) => {
                loading = null;
                if (list && acc === mine) { log('lista non aggiornata: ' + e.message); at = now() - AGAIN_MS + 600000; return list; }   // the one in hand, again in 10 min
                throw e;
            });
        }
        return loading;
    }
    async function info() {
        const l = await load();
        return { name: acc.serverName, status: 'Active', expires: null, maxConnections: null, activeConnections: 0, channels: l.channels.length, skipped: l.skipped, epg: epg.state() };
    }
    async function categories() { return (await load()).groups.map((g) => ({ id: g.id, name: g.name, count: g.count })); }
    const slim = (c) => ({ id: c.id, name: c.name, icon: c.icon, cat: c.cat, num: c.num, hevc: c.hevc });
    async function channels(cat) { return (await load()).channels.filter((c) => c.cat === String(cat)).map(slim); }
    async function allChannels() { return (await load()).channels.map(slim); }
    async function shortEpg(id, n) { await load(); const c = byId.get(String(id)); return c ? epg.of(c, n || 4) : []; }
    async function stream(id, profile) {
        await load();
        const c = byId.get(String(id));
        if (!c) throw Object.assign(new Error('questo canale non è più nella lista'), { permanent: true });
        const h = { 'User-Agent': c.ua || (/(^|\.)rai\.it$/i.test(url.parse(c.url).hostname || '') ? UA_RAI : UA), Accept: '*/*' };
        if (c.ref) h.Referer = c.ref;
        try { return await hls.open(c.url, h, profile); }
        catch (e) {
            if (e.permanent || !e.code) throw e;
            const gone = e.code === 'ENOTFOUND' || e.code === 'ENODATA';
            const x = new Error(gone ? 'l\'indirizzo del server non esiste (' + hostOf(c.url) + ')' : e.code === 'EOFFLINE' ? 'nessuna connessione a internet' : 'il server del canale non risponde (' + e.code + ')');
            x.code = e.code; x.permanent = gone;
            throw x;
        }
    }
    async function logo(address) {
        if (!/^https?:\/\//i.test(String(address || ''))) throw new Error('nessun logo');
        const r = await nx.stream({ url: String(address), headers: { 'User-Agent': 'Mozilla/5.0' }, timeoutMs: 15000 });
        if (r.status !== 200) { r.res.resume(); r.abort(); throw new Error('logo: HTTP ' + r.status); }
        const b = await new Promise((resolve, reject) => {
            const parts = [];
            let size = 0;
            const t = setTimeout(() => { r.abort(); reject(new Error('logo: tempo scaduto')); }, 15000);
            r.res.on('data', (d) => { size += d.length; parts.push(d); if (size > LOGO_MAX) { clearTimeout(t); r.abort(); reject(new Error('logo: troppo grande')); } });
            r.res.on('end', () => { clearTimeout(t); resolve(Buffer.concat(parts)); });
            r.res.on('aborted', () => { clearTimeout(t); reject(new Error('logo: interrotto')); });
            r.res.on('error', (e) => { clearTimeout(t); reject(e); });
        });
        const png = b.length > 8 && b[0] === 0x89 && b[1] === 0x50, jpg = b.length > 3 && b[0] === 0xff && b[1] === 0xd8;
        if (!png && !jpg) throw new Error('logo: non PNG o JPEG');
        return b;
    }
    return { signIn, use, info, categories, channels, allChannels, shortEpg, stream, logo, profiles: () => ['mgu-hd', 'mgu-sd', 'mgu-low'], account: () => acc,
        guide: () => epg.state(), guideReady: () => epg.state().state !== 'loading' };
}

module.exports = { createM3u, parse, unplayable, idOf };
