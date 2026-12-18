'use strict';
/**
 * service.js - an M3U list's channels on the head unit, for the app "IPTV M3U" (apps/iptv_m3u). Root, the unit's
 * /usr/bin/node. From amn-iptv's service.js (M850i-amn, massilucio97-eng; itself from aurelm-tvhplayer's,
 * aurelmarius/bmw-apps; GPL-3.0-or-later), changed for M3U lists.
 *
 * Started by the app's first connection to /run/iptv-m3u.sock (socket activation), never at boot; ends 10 minutes
 * after the app's last request while nothing plays.
 *
 *   client.js     the M3U client, a child running as the tool's internet uid (mgu-uplink routes it, never root)
 *   tvh-player    the channel (player.js): started here as root for its frame file, it runs as nobody with the
 *                 groups video and mgu_alsa; the stream comes from the client through this process
 *   list page     while the app asks for it (10 minutes): an HTTP page on the car Wi-Fi (the phone opens it from the
 *                 QR code) that takes a link or a file, and one accept rule per chain for its port on the car Wi-Fi's
 *                 interfaces (nft.js)
 *   state         /var/opt/iptv-m3u/state: account.json (the link, or the file's text; 0600, root's: a link may hold
 *                 a login), prefs.json, logos/<channel id>.img (fetched once per address)
 *
 * Control: one JSON object per line, the reply one line:
 *   {"cmd":"status"} {"cmd":"signin-open"} {"cmd":"signin-close"} {"cmd":"signout"} {"cmd":"refresh"} {"cmd":"exit"}
 *   {"cmd":"play","id":<channel id>,"name":...} {"cmd":"stop"}
 *   {"cmd":"prefs","subs":..,"gain":..,"even":..,"profile":"mgu-hd|mgu-sd|mgu-low","adaptive":..}   -> the status
 *   {"cmd":"categories"} {"cmd":"channels","cat":<id>} {"cmd":"search","q":".."} {"cmd":"now","ids":[..]}
 *   {"cmd":"epg","id":<channel id>} {"cmd":"logo","id":<channel id>,"icon":url} {"cmd":"uplink-scan"}
 *
 * The app's watch: while a channel plays, the app asks every second or two; 90 s without a request (the app was
 * closed, or crashed) and the channel stops.
 */
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const qs = require('querystring');
const { fork } = require('child_process');
const nftm = require('./nft');
const pagem = require('./page');
const parseList = require('./m3u').parse;
const { createPlayer } = require('./player');

const VERSION = '0.1.3';
const PAGE_PORT = 8497;   // aurelm 8490-8492, iptv-m3u 8493: all may be open at once
const LIST_MAX = 16 * 1024 * 1024;   // a file from the phone, as the form sends it
const PAGE_MINUTES = 10;
const IDLE_MS = 10 * 60 * 1000;
const WATCH_MS = 90 * 1000;
const NET_UID = 13197;    // component.json "uids": the only uid of this tool mgu-uplink routes
const LOG_LINES = 40;
const PLAYING = ['loading', 'playing', 'buffering'];
const LOGO_NONE_MS = 30 * 60 * 1000;

function createService(opts) {
    const o = Object.assign({
        stateDir: process.env.TVH_STATE || '/var/opt/iptv-m3u/state',
        nft: process.env.TVH_NFT === 'off' ? null : (process.env.TVH_NFT || 'nft'),
        uid: process.env.TVH_UID === '' ? null : Number(process.env.TVH_UID || NET_UID),
        pagePort: Number(process.env.TVH_PAGE_PORT || PAGE_PORT),
        pageIfaces: process.env.TVH_PAGE_IFACES ? process.env.TVH_PAGE_IFACES.split(',') : null,
        leasePath: process.env.TVH_LEASE || '/run/mgu-uplink/lease.json',
        now: Date.now,
        childEnv: {},
        playerBin: process.env.TVH_PLAYER || path.join(__dirname, 'tvh-player'),
        playerEnv: {},
        videoPath: undefined,
        watchMs: WATCH_MS,
    }, opts || {});
    const now = o.now;
    const lines = [];
    function log(s) {
        const t = new Date(now()).toISOString().slice(11, 19);
        lines.push(t + ' ' + s);
        if (lines.length > LOG_LINES) lines.shift();
        console.log(s);
    }

    /* ---------- state ---------- */
    try { fs.mkdirSync(o.stateDir, 0o700); } catch (e) { /* there */ }
    try { fs.chmodSync(o.stateDir, 0o700); } catch (e) { /* not ours to change */ }
    const file = (n) => path.join(o.stateDir, n);
    const readJson = (n) => { try { return JSON.parse(fs.readFileSync(file(n), 'utf8')); } catch (e) { return null; } };
    function writeJson(n, v) {
        const tmp = file(n + '.tmp');
        fs.writeFileSync(tmp, JSON.stringify(v, null, 1), { mode: 0o600 });
        fs.chmodSync(tmp, 0o600);
        fs.renameSync(tmp, file(n));
    }
    let account = readJson('account.json');
    if (account && !account.server) account = null;
    /** the Italian list that comes with the service (lista-italia.m3u): in use until the owner loads another. It is read
     *  from the package at each start and never written to account.json, so an update brings its new version */
    const builtinPath = o.builtinList === undefined ? path.join(__dirname, 'lista-italia.m3u') : o.builtinList;
    function builtin() {
        if (!builtinPath) return null;
        try {
            const text = fs.readFileSync(builtinPath, 'utf8'), p = parseList(text);
            return p.channels.length ? { kind: 'builtin', server: 'builtin', text, epg: null, serverName: 'Italia', channels: p.channels.length, skipped: p.skipped, at: 0 } : null;
        } catch (e) { log('lista di serie: ' + (e.code || e.message)); return null; }
    }
    if (!account) account = builtin();
    let prefs = readJson('prefs.json') || null;

    const st = { version: VERSION, client: { state: account ? 'starting' : 'signed-out' }, page: { open: false }, lastSignIn: null, error: null, playback: null };
    let cats = { at: null, categories: [] };

    /* ---------- questions for the client (the internet) ---------- */
    const asks = {};
    function ask(what, extra, timeoutMs) {
        startChild();
        if (!child || !account) return Promise.reject(new Error(account ? 'the client did not start' : 'not signed in'));
        return new Promise((res, rej) => {
            const id = crypto.randomBytes(6).toString('hex');
            const t = setTimeout(() => { if (asks[id]) { delete asks[id]; rej(new Error('the server did not answer in time')); } }, timeoutMs || 30000);
            asks[id] = (m) => { clearTimeout(t); if (m.ok) res(m.value); else rej(new Error(m.error)); };
            toChild(Object.assign({ op: 'ask', id, what }, extra || {}));
        });
    }
    const isId = (v) => /^\d{1,10}$/.test(String(v));
    const isLogoId = isId;

    /* ---------- a channel's guide, kept 3 minutes ---------- */
    const epgKept = {};
    function epg(id) {
        if (!isId(id)) return Promise.resolve({ id, error: 'not a channel' });
        const k = epgKept[id];
        if (k && now() - k.at < 3 * 60000) return Promise.resolve({ id, events: k.events });
        return ask('epg', { sid: String(id) }, 25000).then((events) => { epgKept[id] = { at: now(), events }; return { id, events }; },
            (e) => ({ id, error: e.message }));
    }

    /* ---------- the channels' logos (state/logos/<stream id>.img, kept by their address) ---------- */
    const logoDir = file('logos');
    const logoNone = {};
    const logoStats = { fetched: 0, failed: 0, last: null };
    function logo(id, icon) {
        if (!isLogoId(id)) return Promise.resolve({ id, none: true, why: 'not a channel' });
        icon = String(icon || '');
        if (!/^https?:\/\//i.test(icon)) return Promise.resolve({ id, none: true, quiet: true, why: 'no logo' });
        const f = path.join(logoDir, id + '.img'), fu = path.join(logoDir, id + '.url');
        const kept = () => { try { return fs.readFileSync(f).toString('base64'); } catch (e) { return null; } };
        let keptUrl = null;
        try { keptUrl = fs.readFileSync(fu, 'utf8'); } catch (e) { /* none kept */ }
        if (keptUrl === icon) { const img = kept(); if (img) return Promise.resolve({ id, img }); }
        const key = id + '|' + icon;
        const none = (why) => {
            const old = kept();
            if (old) return { id, img: old, stale: true };
            logoNone[key] = { until: now() + LOGO_NONE_MS, why };
            return { id, none: true, why };
        };
        if (logoNone[key] && logoNone[key].until > now()) return Promise.resolve(none(logoNone[key].why));
        return ask('logo', { icon }, 20000).then((img) => {
            logoStats.fetched++;
            try { fs.mkdirSync(logoDir, 0o700); } catch (e) { /* there */ }
            try { fs.writeFileSync(f, Buffer.from(img, 'base64'), { mode: 0o600 }); fs.writeFileSync(fu, icon, { mode: 0o600 }); } catch (e) { log('logo: ' + e.message); }
            return { id, img };
        }, (e) => {
            logoStats.failed++;
            if (logoStats.last !== e.message) log('logo ' + id + ': ' + e.message);
            logoStats.last = e.message;
            return none(e.message);
        });
    }

    /** another list's channels have other logos and guides */
    function forgetLogos() {
        Object.keys(epgKept).forEach((k) => { delete epgKept[k]; });
        try { fs.readdirSync(logoDir).forEach((n) => fs.unlinkSync(path.join(logoDir, n))); } catch (e) { /* none */ }
    }

    /* ---------- the player (root: its frame file; it runs as nobody) ---------- */
    const player = createPlayer({ bin: o.playerBin, uid: o.uid, env: o.playerEnv, videoPath: o.videoPath, log,
        onEvent: (id, ev) => toChild({ op: 'player', id, ev }) });

    /* ---------- the client (internet uid) ---------- */
    let child = null, childStarts = 0, signinWait = {};
    function startChild() {
        if (child) return;
        childStarts++;
        const env = Object.assign({ PATH: process.env.PATH || '/usr/bin:/bin', TVH_LEASE: o.leasePath }, o.childEnv);
        // fd 4: the channel's stream, from the client to the player (player.js)
        const fopts = { env, stdio: ['ignore', 'inherit', 'inherit', 'ipc', 'pipe'] };
        if (o.uid !== null) { fopts.uid = o.uid; fopts.gid = o.uid; }
        let c;
        try { c = fork(path.join(__dirname, 'client.js'), [], fopts); }
        catch (e) { st.error = 'the M3U client did not start: ' + e.message; log(st.error); return; }
        child = c;
        if (c.stdio[4]) player.attach(c.stdio[4]);
        if (prefs) setTimeout(() => toChild({ op: 'prefs', prefs }), 0);
        c.on('message', onChild);
        c.on('error', (e) => log('client: ' + e.message));
        c.on('exit', (code, sig) => {
            if (child !== c) return;
            child = null;
            Object.keys(signinWait).forEach((id) => { signinWait[id]({ ok: false, error: 'the M3U client ended' }); delete signinWait[id]; });
            player.stopAll();
            st.playback = null;
            if (stopping) return;
            log('client ended (' + (sig || code) + ')' + (childStarts < 20 ? ', starting it again in 5 s' : ''));
            st.client = { state: 'error', error: 'the M3U client ended' };
            if (childStarts < 20) setTimeout(() => { startChild(); if (account) toChild({ op: 'run', account }); }, 5000);
        });
    }
    const toChild = (m) => { if (child && child.connected) child.send(m); };
    function onChild(m) {
        if (!m) return;
        if (m.ev === 'log') log(m.line);
        else if (m.ev === 'status') st.client = m.status;
        else if (m.ev === 'ready') log('client running as uid ' + m.uid);
        else if (m.ev === 'playback') st.playback = m.status;
        else if (m.ev === 'categories') cats = { at: m.at, categories: m.categories || [] };
        else if (m.ev === 'answer' && asks[m.id]) { asks[m.id](m); delete asks[m.id]; }
        else if (m.ev === 'player-start') {
            // Picture size "stretch" (app setting): the player makes the picture the shape it is shown in (the app's
            // size: the whole screen, 1920x720, or the app's page, 1600x520)
            const se = prefs && prefs.stretch ? { MGU_STRETCH: '1', MGU_VIDEO_SIZE: prefs.size || '1920x720' } : null;
            player.start(m.id, se);
        }
        else if (m.ev === 'player-ctl') player.ctl(m.id, m.line);
        else if (m.ev === 'player-stop') player.stop(m.id);
        else if (m.ev === 'signed-out') st.client = { state: 'signed-out' };
        else if (m.ev === 'signin' && signinWait[m.id]) { signinWait[m.id](m); delete signinWait[m.id]; }
    }
    function signIn(form) {
        return new Promise((res) => {
            startChild();
            if (!child) return res({ ok: false, error: st.error || 'the M3U client did not start' });
            const id = crypto.randomBytes(6).toString('hex');
            const t = setTimeout(() => { if (signinWait[id]) { delete signinWait[id]; res({ ok: false, error: 'the server did not answer in time' }); } }, 45000);
            signinWait[id] = (r) => { clearTimeout(t); res(r); };
            toChild({ op: 'signin', id, form });
        });
    }

    /* ---------- the sign-in page ---------- */
    let pageSrv = null, pageToken = null, pageTimer = null, fwTimer = null;
    /** the car Wi-Fi: the interfaces the phone reaches us on (wireless CarPlay), with their IPv4 address */
    function carWifi() {
        const all = os.networkInterfaces();
        const out = [];
        Object.keys(all).forEach((name) => (all[name] || []).forEach((a) => {
            if (a.family !== 'IPv4' || a.internal) return;
            const want = o.pageIfaces ? o.pageIfaces.indexOf(name) >= 0
                : /^(wlan|uap|ap|wl)/.test(name) && name !== 'vethuplink' || /^172\.16\.222\./.test(a.address);
            if (want) out.push({ name, ip: a.address });
        }));
        out.sort((a, b) => (b.name === 'wlan_bridge') - (a.name === 'wlan_bridge'));
        return out;
    }
    function firewall() {
        if (!o.nft) return;
        const names = carWifi().map((i) => i.name);
        try {
            const r = nftm.apply(names, o.pagePort, { nft: o.nft });
            const bad = r.filter((x) => !x.ok);
            st.page.firewall = bad.length ? 'failed: ' + bad[0].chain + ': ' + bad[0].error : r.length + ' chains open for tcp ' + o.pagePort;
            if (r.some((x) => x.changed)) log('firewall: ' + st.page.firewall + ' on ' + (names.join(', ') || 'no interface'));
        } catch (e) { st.page.firewall = 'failed: ' + e.message; }
    }
    function pageUrl() {
        const ifs = carWifi();
        return ifs.length ? 'http://' + ifs[0].ip + ':' + o.pagePort + '/' + pageToken : null;
    }
    function openPage() {
        bump();
        if (pageSrv) { st.page.until = now() + PAGE_MINUTES * 60000; armPageTimer(); return Promise.resolve(); }
        pageToken = crypto.randomBytes(6).toString('hex');
        return new Promise((res) => {
            const srv = http.createServer(onPage);
            srv.on('error', (e) => { st.page = { open: false, error: 'the sign-in page did not open: ' + e.message }; log(st.page.error); pageSrv = null; res(); });
            srv.listen(o.pagePort, '0.0.0.0', () => {
                pageSrv = srv;
                st.page = { open: true, until: now() + PAGE_MINUTES * 60000, url: pageUrl(), error: null };
                firewall();
                fwTimer = setInterval(() => { firewall(); st.page.url = pageUrl(); }, 5000);
                armPageTimer();
                log('sign-in page open: ' + (st.page.url || 'no car Wi-Fi yet (connect the iPhone with wireless CarPlay)'));
                res();
            });
        });
    }
    function armPageTimer() { clearTimeout(pageTimer); pageTimer = setTimeout(() => closePage('10 minutes passed'), Math.max(1000, st.page.until - now())); }
    function closePage(why) {
        clearTimeout(pageTimer); clearInterval(fwTimer);
        if (pageSrv) { try { pageSrv.close(); } catch (e) { /* closed */ } pageSrv = null; log('sign-in page closed' + (why ? ' (' + why + ')' : '')); }
        if (o.nft) { try { nftm.remove({ nft: o.nft }); } catch (e) { /* best effort */ } }
        st.page = { open: false };
        pageToken = null;
    }
    function onPage(req, res) {
        const send = (code, html) => { res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(html); };
        const p = (req.url || '').split('?')[0];
        if (!pageToken || p !== '/' + pageToken) return send(404, pagem.closed());
        const action = '/' + pageToken;
        // the address in use is not shown again: a list's link may hold a login
        if (req.method === 'GET') return send(200, pagem.form({ action, epg: account ? account.epg : '', has: !!account && account.kind !== 'builtin', builtin: !!account && account.kind === 'builtin' }));
        if (req.method !== 'POST') return send(405, pagem.closed());
        const parts = [];
        let size = 0;
        req.on('data', (d) => { size += d.length; if (size > LIST_MAX) req.destroy(); else parts.push(d); });
        req.on('end', () => {
            const f = qs.parse(Buffer.concat(parts).toString('utf8'));
            const form = { url: String(f.url || '').trim(), text: String(f.list || ''), epg: String(f.epg || '').trim() };
            log(form.text ? 'lista dal telefono: ' + Math.round(form.text.length / 1024) + ' KB' : 'lista da ' + ((/^https?:\/\/(?:[^@/]*@)?([^/:?#]+)/i.exec(form.url) || [])[1] || '?'));
            signIn(form).then((r) => {
                st.lastSignIn = { at: now(), ok: r.ok, error: r.ok ? null : r.error };
                if (!r.ok) { log('lista non accettata: ' + r.error); return send(200, pagem.form({ action, url: form.url, epg: form.epg, error: r.error })); }
                forgetLogos();
                account = r.account;
                writeJson('account.json', account);
                toChild({ op: 'run', account });
                send(200, pagem.done({ name: account.serverName, channels: account.channels, skipped: account.skipped }));
                setTimeout(() => closePage('lista caricata'), 2000);
            });
        });
    }

    /* ---------- control ---------- */
    let lastReq = now(), idleTimer = null, stopping = false;
    function bump() { lastReq = now(); }
    function uplink() {
        try { const l = JSON.parse(fs.readFileSync(o.leasePath, 'utf8')); return l && l.ip ? { online: true, iface: l.interface, ip: l.ip, dns: l.dns || [] } : { online: false }; }
        catch (e) { return { online: false }; }
    }
    /*
     * The internet sooner: mgu-uplink (the Store's) joins a saved Wi-Fi (the iPhone's hotspot) found by its scans, which it
     * spaces out (at once, 10, 20, 40, 80 s, then every 2 min) and, during wireless CarPlay, makes only on the other band, or
     * not at all; a scan asked for covers every channel and joins a saved network it finds. Its requests socket is root's:
     * this service (root) asks for one while the app waits offline (uplink-scan, at most every 12 s), only with the uplink's
     * Wi-Fi switched on and not already online or joining. /run/mgu-uplink/status.json says how it is going (0644).
     */
    const UPLINK_STATUS = process.env.MGU_UPLINK_STATUS || '/run/mgu-uplink/status.json';
    const UPLINK_CTL = process.env.MGU_UPLINK_CTL || '/run/mgu-uplink/ctl.sock';
    let nudge = { at: 0, ok: null, error: null, count: 0 };
    function uplinkStatus() { try { return JSON.parse(fs.readFileSync(UPLINK_STATUS, 'utf8')); } catch (e) { return null; } }
    function uplinkScan() {
        const us = uplinkStatus(), w = us && us.wifi;
        if (Date.now() - nudge.at < 12000) return Promise.resolve(nudge);
        if (!us) { nudge = Object.assign({}, nudge, { error: 'mgu-uplink non risponde' }); return Promise.resolve(nudge); }
        if (us.state === 'online' || !w || !w.enabled || w.link === 'connecting' || w.link === 'connected' || w.link === 'online') return Promise.resolve(nudge);
        nudge.at = Date.now();
        return new Promise((res) => {
            let buf = '', done = false;
            const end = (ok, err) => {
                if (done) return; done = true; clearTimeout(t);
                try { c.destroy(); } catch (e) { /* gone */ }
                nudge = { at: nudge.at, ok, error: err || null, count: nudge.count + 1 };
                log('uplink: scan asked (' + (ok ? 'ok' : err) + '), wifi ' + w.link + (w.paused ? ', paused: ' + w.paused : ''));
                res(nudge);
            };
            const c = net.connect(UPLINK_CTL);
            const t = setTimeout(() => end(false, 'timeout'), 5000);
            c.setEncoding('utf8');
            c.on('connect', () => c.write(JSON.stringify({ op: 'wifi-scan' }) + '\n'));
            c.on('data', (d) => { buf += d; const i = buf.indexOf('\n'); if (i < 0) return; let r = null; try { r = JSON.parse(buf.slice(0, i)); } catch (e) { /* bad */ } end(!!(r && r.ok), r && r.error); });
            c.on('error', (e) => end(false, e.code || e.message));
        });
    }
    const playing = () => !!(st.playback && PLAYING.indexOf(st.playback.state) >= 0);
    function status() {
        return Object.assign({}, st, {
            now: now(), uplink: Object.assign(uplink(), { nudge }), player: player.state(), prefs,
            account: account ? { kind: account.kind, name: account.serverName, channels: account.channels, epg: !!account.epg } : null,
            categories: { at: cats.at, count: cats.categories.length },
            logos: logoStats,
            page: Object.assign({}, st.page, st.page.open ? { url: pageUrl(), left: Math.max(0, Math.round((st.page.until - now()) / 1000)) } : {}),
            log: lines.slice(-14),
        });
    }
    async function command(m) {
        bump();
        const cmd = m && m.cmd;
        if (cmd === 'signin-open') await openPage();
        else if (cmd === 'signin-close') closePage('closed from the app');
        else if (cmd === 'signout') {
            // the owner's list goes; the built-in one, where there is one, takes its place
            if (account && account.kind !== 'builtin') {
                log('lista eliminata da questa head unit');
                account = builtin();
                toChild(account ? { op: 'run', account } : { op: 'signout' });
                try { fs.unlinkSync(file('account.json')); } catch (e) { /* none */ }
                Object.keys(epgKept).forEach((k) => { delete epgKept[k]; });
                forgetLogos();
                st.playback = null;
                cats = { at: null, categories: [] };
                st.client = { state: account ? 'starting' : 'signed-out' };
            }
        } else if (cmd === 'categories') {
            return { at: cats.at, categories: cats.categories };
        } else if (cmd === 'channels') {
            const cat = String(m.cat || '');
            return ask('channels', { cat }).then((channels) => ({ cat, channels }), (e) => ({ cat, error: e.message }));
        } else if (cmd === 'search') {
            const q = String(m.q || '').slice(0, 60);
            return ask('search', { q }, 120000).then((channels) => ({ q, channels }), (e) => ({ q, error: e.message }));
        } else if (cmd === 'now') {
            const ids = (Array.isArray(m.ids) ? m.ids : []).filter(isId).slice(0, 30).map(String);
            return ask('now', { ids }, 30000).then((v) => ({ now: v }), (e) => ({ now: {}, error: e.message }));
        } else if (cmd === 'epg') {
            return epg(String(m.id || ''));
        } else if (cmd === 'logo') {
            return logo(String(m.id || ''), m.icon);
        } else if (cmd === 'play' && isId(m.id)) {
            const ch = { uuid: String(m.id), name: String(m.name || '?').slice(0, 80), number: null };
            log('play ' + ch.uuid + ' ' + ch.name);
            toChild({ op: 'play', channel: ch });
        } else if (cmd === 'stop') {
            toChild({ op: 'playback-stop' });
        } else if (cmd === 'refresh') {
            toChild({ op: 'refresh' });
        } else if (cmd === 'prefs') {
            const g = Number(m.gain);
            const p = { profile: ['mgu-hd', 'mgu-sd', 'mgu-low'].indexOf(m.profile) >= 0 ? m.profile : 'mgu-hd', adaptive: m.adaptive !== false, subs: m.subs !== false,
                gain: isFinite(g) ? Math.max(0, Math.min(15, g)) : 9, even: m.even === true, stretch: m.stretch === true,
                size: /^\d{2,4}x\d{2,4}$/.test(String(m.size || '')) ? String(m.size) : '1920x720' };
            if (!prefs || p.profile !== prefs.profile || p.adaptive !== prefs.adaptive || p.subs !== prefs.subs || p.gain !== prefs.gain || p.even !== prefs.even || p.stretch !== prefs.stretch || p.size !== prefs.size) {
                prefs = p;
                try { writeJson('prefs.json', prefs); } catch (e) { log('prefs: ' + e.message); }
                toChild({ op: 'prefs', prefs });
            }
        } else if (cmd === 'uplink-scan') {
            await uplinkScan();
        } else if (cmd === 'exit') { setTimeout(() => stop(0), 100); }
        return status();
    }
    function serve(server) {
        server.on('connection', (c) => {
            let buf = '';
            c.setEncoding('utf8');
            c.on('error', () => {});
            c.on('data', (d) => {
                buf += d;
                let i;
                while ((i = buf.indexOf('\n')) >= 0) {
                    const line = buf.slice(0, i); buf = buf.slice(i + 1);
                    let m = null;
                    try { m = JSON.parse(line); } catch (e) { m = { cmd: 'status' }; }
                    command(m).then((s) => { try { c.write(JSON.stringify(s) + '\n'); } catch (e) { /* gone */ } })
                        .catch((e) => { try { c.write(JSON.stringify({ version: VERSION, error: e.message }) + '\n'); } catch (x) { /* gone */ } });
                }
                if (buf.length > 65536) c.destroy();
            });
        });
    }

    function start() {
        if (o.nft) { const n = nftm.remove({ nft: o.nft }); if (n) log('firewall: removed ' + n + ' old rules'); }
        log('iptv-m3u ' + VERSION + ' (M3U)');
        startChild();
        if (account) toChild({ op: 'run', account });
        idleTimer = setInterval(() => {
            // a channel nobody asks about (the app closed or crashed): stopped
            if (playing() && now() - lastReq > o.watchMs) { log('the app has not asked for ' + Math.round(o.watchMs / 1000) + ' s: stopping the channel'); toChild({ op: 'playback-stop' }); }
            if (!playing() && !pageSrv && now() - lastReq > IDLE_MS) { log('idle: ending'); stop(0); }
        }, Math.min(30000, Math.max(1000, Math.round(o.watchMs / 3))));
    }
    function stop(code) {
        if (stopping) return;
        stopping = true;
        clearInterval(idleTimer);
        closePage();
        player.killSync();
        if (child) { try { child.kill('SIGTERM'); } catch (e) { /* gone */ } }
        if (o.exit !== false) setTimeout(() => process.exit(code || 0), 200);
    }
    return { start, stop, serve, command, status, signIn, carWifi };
}

if (require.main === module) {
    const svc = createService();
    const server = net.createServer();
    svc.serve(server);
    // systemd passes the socket as fd 3 (LISTEN_FDS); outside it, TVH_SOCK
    if (process.env.LISTEN_FDS && Number(process.env.LISTEN_FDS) >= 1) server.listen({ fd: 3 });
    else {
        const p = process.env.TVH_SOCK || '/run/iptv-m3u.sock';
        try { fs.unlinkSync(p); } catch (e) { /* none */ }
        server.listen(p);
    }
    try { const g = require('./sockgroup').apply(process.env.TVH_SOCK || '/run/iptv-m3u.sock'); console.log('control socket: ' + (g === null ? 'root only' : 'group ' + g)); }
    catch (e) { console.log('control socket mode: ' + e.message); }
    svc.start();
    process.on('SIGTERM', () => svc.stop(0));
    process.on('SIGINT', () => svc.stop(0));
}

module.exports = { createService, VERSION, PAGE_PORT, NET_UID };
