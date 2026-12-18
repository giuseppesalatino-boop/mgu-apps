'use strict';
/**
 * The service from the phone's page to the player's stdin, on a computer: node tests/run.js <media> [list.m3u]
 * <media>: the folders tests/media.sh makes. The player is fake_player.js; no car, no GPU, no sound.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const zlib = require('zlib');
const assert = require('assert');
const qs = require('querystring');
const SVC = path.join(__dirname, '..', 'native', 'iptv-m3u');
const { createService } = require(path.join(SVC, 'service'));
const { parse } = require(path.join(SVC, 'm3u'));
const { parsePlaylist, pickVariant, pickAudio } = require(path.join(SVC, 'hls'));
const epgm = require(path.join(SVC, 'epg'));
const server = require('./server');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms) { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > (ms || 15000)) throw new Error('timeout: ' + what); await sleep(100); } }
const ok = (s) => console.log('ok  ' + s);
function call(u, form) {
    return new Promise((res, rej) => {
        const x = require('url').parse(u), body = form ? qs.stringify(form) : null;
        const q = http.request({ host: x.hostname, port: x.port, path: x.path, method: form ? 'POST' : 'GET', headers: form ? { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body) } : {} },
            (r) => { let b = ''; r.setEncoding('utf8'); r.on('data', (d) => { b += d; }); r.on('end', () => res({ status: r.statusCode, body: b })); });
        q.on('error', rej); q.end(body);
    });
}
const stamp = (t) => new Date(t).toISOString().replace(/[-:T]/g, '').slice(0, 14) + ' +0000';

(async () => {
    /* ---------- pieces ---------- */
    const p = parse('\uFEFF#EXTM3U x-tvg-url="http://g/x.xml.gz"\r\n#EXTINF:-1 tvg-id="A.it" group-title="Uno",Canale, con virgola\r\n#EXTVLCOPT:http-user-agent=UA 1\r\nhttp://h/a.m3u8\r\n' +
        '#EXTINF:-1 group-title="uno",B\nhttp://h/b|User-Agent=X%20Y&Referer=http://r/\n#EXTINF:-1,T\nhttps://www.youtube.com/x/live\n#EXTINF:-1,D\nhttp://h/d.mpd\n#EXTINF:-1 group-title="Uno",B\nhttp://h/b2.m3u8\n');
    assert.strictEqual(p.channels.length, 3); assert.strictEqual(p.groups.length, 1); assert.strictEqual(p.groups[0].count, 3);
    assert.strictEqual(p.channels[0].name, 'Canale, con virgola'); assert.strictEqual(p.channels[0].ua, 'UA 1');
    assert.strictEqual(p.channels[1].ua, 'X Y'); assert.strictEqual(p.channels[1].ref, 'http://r/');
    assert.notStrictEqual(p.channels[1].id, p.channels[2].id); assert.deepStrictEqual(p.skipped, { 'pagina web': 1, DASH: 1 }); assert.strictEqual(p.epg, 'http://g/x.xml.gz');
    ok('lista M3U: nomi, gruppi, user agent, doppioni, voci escluse');
    const v = [{ height: 1080, bw: 5e6, codecs: 'avc1' }, { height: 2160, bw: 2e7, codecs: 'hvc1' }, { height: 432, bw: 1e6, codecs: 'avc1' }, { height: 0, bw: 1e5, codecs: 'mp4a.40.2' }, { height: 720, bw: 3e6, codecs: 'av01' }];
    assert.deepStrictEqual(['mgu-hd', 'mgu-sd', 'mgu-low'].map((x) => pickVariant(v, x).height), [1080, 432, 432]);
    assert.strictEqual(pickAudio([{ TYPE: 'AUDIO', 'GROUP-ID': 'a', LANGUAGE: 'en', DEFAULT: 'YES', URI: '1' }, { TYPE: 'AUDIO', 'GROUP-ID': 'a', LANGUAGE: 'ita', URI: '2' }], 'a').URI, '2');
    const m = parsePlaylist('#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXT-X-MEDIA-SEQUENCE:7\n#EXT-X-BYTERANGE:10@5\n#EXTINF:6,\na\n#EXT-X-BYTERANGE:20\n#EXTINF:6,\na\n', 'http://h/x/i.m3u8');
    assert.deepStrictEqual(m.segs.map((s) => [s.seq, s.url, s.range]), [[7, 'http://h/x/a', [5, 10]], [8, 'http://h/x/a', [15, 20]]]);
    ok('HLS: qualità, audio italiano, byte range');
    assert.strictEqual(epgm.when('20261218060000 +0100'), Date.UTC(2026, 11, 18, 5) / 1000);
    assert.strictEqual(epgm.norm('Rai 1 HD'), epgm.norm('RAI 1'));

    /* ---------- the whole ---------- */
    const s = await server.start(path.resolve(process.argv[2]));
    /* the sound across discontinuities (the test channels start again every 24 s): nothing twice, nothing missing */
    const tsm = require(path.join(SVC, 'ts')), hls = require(path.join(SVC, 'hls')).createHls({ nx: require(path.join(SVC, 'netx')).createNet({ systemDns: true }) });
    await Promise.all(['/live/ts.m3u8', '/live/fmux.m3u8', '/split.m3u8'].map(async (u) => {
        const r = await hls.open(s.base + u, {}, 'mgu-hd'), parts = [];
        r.res.on('data', (d) => parts.push(d));
        await sleep(30000);
        r.abort();
        const x = tsm.demux(Buffer.concat(parts)).samples, a = x.filter((q) => q.kind === 'a'), v2 = x.filter((q) => q.kind === 'v');
        assert(a[a.length - 1].dts - a[0].dts > 24 * 90000, u + ': a discontinuity is in it');
        for (let i = 1; i < a.length; i++) { const d = a[i].dts - a[i - 1].dts - tsm.adtsLength(a[i - 1].data); assert(Math.abs(d) < 180, u + ': ' + (d / 90).toFixed(1) + ' ms between two sounds'); }
        for (let i = 1; i < v2.length; i++) assert(v2[i].dts > v2[i - 1].dts, u + ': pictures in order');
    }));
    ok('audio continuo ai cambi di flusso (TS, CMAF, audio separato)');
    const now = Date.now(), prog = (c, a, b, t) => '<programme start="' + stamp(now + a) + '" stop="' + stamp(now + b) + '" channel="' + c + '"><title lang="it">' + t + '</title><desc>Testo &amp; prova</desc></programme>';
    const guide = path.join(process.argv[2], 'guida.xml.gz');
    fs.writeFileSync(guide, zlib.gzipSync('<?xml version="1.0"?><tv><channel id="uno.it"><display-name>Uno</display-name></channel><channel id="x9"><display-name>Audio Separato HD</display-name></channel>' +
        prog('uno.it', -600000, 600000, 'Adesso &amp; qui') + prog('uno.it', 600000, 1200000, 'Dopo') + prog('x9', -1000, 900000, 'Per nome') + prog('altro', -1000, 900000, 'No') + '</tv>'));
    const text = '#EXTM3U url-tvg="' + s.base + '/guida.xml.gz"\n' + [['uno.it', 'Master', '/master.m3u8'], ['', 'Audio Separato', '/split.m3u8'], ['', 'Cifrato AES', '/live/aes.m3u8'], ['', 'CMAF', '/live/fmux.m3u8'],
        ['', 'Protetto', '/drm.m3u8'], ['', 'Sparito', '/gone.m3u8'], ['', 'Grezzo', '/raw/r.ts'], ['', 'Relinker', '/relinker.htm']]
        .map((x) => '#EXTINF:-1 tvg-id="' + x[0] + '" group-title="Prova",' + x[1] + '\n' + s.base + x[2]).join('\n') + '\n';
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iptv-m3u-')), ifs = os.networkInterfaces();
    const iface = Object.keys(ifs).filter((n) => ifs[n].some((a) => a.family === 'IPv4' && !a.internal))[0];
    const opts = { stateDir: dir, nft: null, uid: null, builtinList: null, pagePort: 18497, pageIfaces: [iface], childEnv: { TVH_SYSTEM_DNS: '1', TVH_STREAM_RETRY_MS: '300' }, playerBin: path.join(__dirname, 'fake_player.js'),
        playerEnv: { PATH: process.env.PATH }, videoPath: path.join(dir, 'frame'), exit: false };
    const quiet = console.log; let logs = '';
    console.log = (x) => { logs += x + '\n'; };
    const svc = createService(opts); svc.start();
    const say = (x) => quiet('ok  ' + x), st = () => svc.command({ cmd: 'status' });
    try {
        let page = await svc.command({ cmd: 'signin-open' }).then((x) => x.page.url);
        assert(page, 'the page has an address');
        assert((await call(page)).body.indexOf('Link della lista M3U') > 0);
        assert.strictEqual((await call(page.replace(/\/\w+$/, '/x'))).status, 404);
        assert(/inserisci il link/.test((await call(page, { url: '', list: '' })).body));
        assert(/nessun canale/.test((await call(page, { url: s.base + '/page' })).body));
        assert(/Lista caricata/.test((await call(page, { url: '', list: text })).body));
        say('pagina del telefono: link, file, errori, indirizzo segreto');
        await until(async () => (await st()).client.state === 'connected', 'connected');
        const cats = (await svc.command({ cmd: 'categories' })).categories;
        const ch = (await svc.command({ cmd: 'channels', cat: cats[0].id })).channels, by = {};
        ch.forEach((c) => { by[c.name] = c.id; });
        assert.strictEqual(ch.length, 8);
        assert.deepStrictEqual((await svc.command({ cmd: 'search', q: 'audio' })).channels.map((c) => c.name), ['Audio Separato']);
        const g = await until(async () => { const r = (await svc.command({ cmd: 'now', ids: [by.Master, by['Audio Separato']] })).now; await sleep(500); return r[by.Master] && r[by.Master].now && r; }, 'guide', 25000);
        assert.strictEqual(g[by.Master].now.title, 'Adesso & qui'); assert.strictEqual(g[by.Master].next.title, 'Dopo'); assert.strictEqual(g[by['Audio Separato']].now.title, 'Per nome');
        say('gruppi, ricerca, guida XMLTV per tvg-id e per nome');
        for (const n of ['Master', 'Audio Separato', 'Cifrato AES', 'CMAF', 'Grezzo', 'Relinker']) {
            await svc.command({ cmd: 'play', id: by[n], name: n });
            const x = await until(async () => { const q = await st(); return q.playback && q.playback.channel && q.playback.channel.name === n && q.playback.state === 'playing' && q; }, n + ' plays', 20000);
            await sleep(1500);
            const k = (await st()).player.tick;
            assert.strictEqual(k.bad, 0); assert(k.bytes > 50000, n + ': ' + k.bytes);
            say('riprodotto: ' + n + ' (' + x.playback.profile + ')');
        }
        for (const n of ['Protetto', 'Sparito']) {
            await svc.command({ cmd: 'play', id: by[n], name: n });
            const x = await until(async () => { const q = (await st()).playback; return q && q.channel && q.channel.name === n && q.state === 'error' && q; }, n + ' fails', 8000);
            say('errore subito: ' + n + ' -> ' + x.error);
        }
        assert(s.hits.some((h) => h.u === '/master.m3u8' && h.ua === 'HbbTV/1.6.1'));
        await svc.command({ cmd: 'play', id: by.Master, name: 'Master' });
        await until(async () => ((await st()).playback || {}).state === 'playing', 'again');
        const n0 = s.hits.filter((h) => h.u === '/live/ts.m3u8').length;
        await svc.command({ cmd: 'prefs', profile: 'mgu-sd', adaptive: true, gain: 9 });
        await until(() => s.hits.filter((h) => h.u === '/live/ts.m3u8').length > n0, 'the SD variant');
        say('cambio qualità: 720p -> 360p');
        assert.strictEqual(fs.statSync(path.join(dir, 'account.json')).mode & 0o777, 0o600);
        assert(logs.indexOf(s.base) < 0, 'no address in the log'); assert(JSON.stringify(await st()).indexOf(s.base) < 0, 'no address in the status');
        say('nessun indirizzo nei log e nello stato; lista 0600');
        if (process.argv[3]) {
            await svc.command({ cmd: 'stop' });
            page = await until(async () => { await svc.command({ cmd: 'signin-open' }); return (await st()).page.url; }, 'page');
            const r = await call(page, { url: '', list: fs.readFileSync(process.argv[3], 'utf8') });
            assert(/Lista caricata/.test(r.body), r.body); say('lista reale: ' + r.body.replace(/<style>[\s\S]*?<\/style>/, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(30, 240));
        }
        await svc.command({ cmd: 'signout' });
        assert(!fs.existsSync(path.join(dir, 'account.json')));
        say('lista eliminata');
        /* ---------- the built-in list ---------- */
        const d2 = fs.mkdtempSync(path.join(os.tmpdir(), 'iptv-m3u-')), b = path.join(d2, 'serie.m3u');
        fs.writeFileSync(b, '#EXTM3U\n#EXTINF:-1 group-title="Serie",Di serie\n' + s.base + '/master.m3u8\n');
        const two = createService(Object.assign({}, opts, { stateDir: d2, builtinList: b, pagePort: 18499 })), st2 = () => two.command({ cmd: 'status' });
        two.start();
        const names = async () => { const c = (await two.command({ cmd: 'categories' })).categories; return c.map((x) => x.name).join(); };
        await until(async () => (await st2()).client.state === 'connected' && (await names()) === 'Serie', 'built-in list');
        assert.strictEqual((await st2()).account.kind, 'builtin'); assert(!fs.existsSync(path.join(d2, 'account.json')));
        const pg = (await two.command({ cmd: 'signin-open' })).page.url;
        assert((await call(pg)).body.indexOf('lista italiana inclusa') > 0);
        assert(/Lista caricata/.test((await call(pg, { url: '', list: text })).body));
        await until(async () => (await names()) === 'Prova', 'own list');
        await two.command({ cmd: 'signout' });
        await until(async () => (await names()) === 'Serie', 'built-in list again');
        assert(!fs.existsSync(path.join(d2, 'account.json')));
        two.stop(0);
        say('lista di serie: attiva da subito, sostituita dalla propria, ripristinata');
        const it = parse(fs.readFileSync(path.join(SVC, 'lista-italia.m3u'), 'utf8'));
        assert(it.channels.length > 300 && it.epg);
        say('lista-italia.m3u: ' + it.channels.length + ' canali');
    } catch (e) { quiet(logs.split('\n').slice(-25).join('\n')); quiet('FAIL ' + e.stack); process.exitCode = 1; }
    svc.stop(0);
    setTimeout(() => process.exit(), 500);
})().catch((e) => { console.log('FAIL ' + e.stack); process.exit(1); });
