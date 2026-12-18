'use strict';
/** Test server: the folders of an ffmpeg HLS output as live channels (a sliding window that starts again with a
 *  discontinuity), masters, AES-128, redirects, raw MPEG-TS, refusals. node server.js <media> <port> */
const http = require('http');
const fs = require('fs');
const path = require('path');
function start(media, port) {
    const t0 = Date.now() - 40000, lists = {};
    const load = (d) => lists[d] || (lists[d] = (() => {
        const t = fs.readFileSync(path.join(media, d, 'i.m3u8'), 'utf8').split('\n');
        const segs = [];
        t.forEach((l, i) => { if (/^#EXTINF/.test(l)) segs.push({ dur: parseFloat(l.slice(8)), f: t[i + 1] }); });
        return { segs: segs.filter((s) => s.dur > 3.5), map: (t.filter((l) => /^#EXT-X-MAP/.test(l))[0] || '').replace('URI="', 'URI="/' + d + '/'), key: t.filter((l) => /^#EXT-X-KEY/.test(l))[0] };
    })());
    const live = (d) => {
        const l = load(d), n = l.segs.length, last = Math.floor((Date.now() - t0) / 4000), first = last - 4;
        const o = ['#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-TARGETDURATION:4', '#EXT-X-MEDIA-SEQUENCE:' + first, '#EXT-X-DISCONTINUITY-SEQUENCE:' + Math.ceil(first / n)];
        if (l.map) o.push(l.map);
        if (l.key) o.push('#EXT-X-KEY:METHOD=AES-128,URI="/' + d + '/k.key"' + (/IV=/.test(l.key) ? ',IV=' + /IV=(\w+)/.exec(l.key)[1] : ''));
        for (let i = first; i <= last; i++) { if (i % n === 0) o.push('#EXT-X-DISCONTINUITY'); o.push('#EXTINF:' + l.segs[i % n].dur + ',', '/' + d + '/' + l.segs[i % n].f); }
        return o.join('\n') + '\n';
    };
    const hits = [];
    const srv = http.createServer((q, r) => {
        const u = q.url.split('?')[0];
        hits.push({ u, ua: q.headers['user-agent'], ref: q.headers.referer });
        const pl = (t) => { r.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' }); r.end(t); };
        let m;
        if ((m = /^\/live\/(\w+)\.m3u8$/.exec(u))) return pl(live(m[1]));
        if (u === '/master.m3u8') return pl('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360,CODECS="avc1.42c01e,mp4a.40.2"\n/live/ts.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720,CODECS="avc1.42c01f,mp4a.40.2"\n/live/hi.m3u8\n');
        if (u === '/split.m3u8') return pl('#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="English",LANGUAGE="en",DEFAULT=YES,URI="/none.m3u8"\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="Italiano",LANGUAGE="it",URI="/live/ao.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360,CODECS="avc1.42c01e,mp4a.40.2",AUDIO="a"\n/live/vo.m3u8\n');
        if (u === '/drm.m3u8') return pl('#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://x",KEYFORMAT="com.apple.streamingkeydelivery"\n#EXTINF:4,\n/ts/i0.ts\n');
        if (u === '/relinker.htm') { r.writeHead(302, { Location: '/master.m3u8' }); return r.end(); }
        if (u === '/relinker.xml') { r.writeHead(200, { 'Content-Type': 'text/xml' }); return r.end('<?xml version="1.0"?><Mediaunit><url type="content"><![CDATA[http://' + q.headers.host + '/master.m3u8]]></url></Mediaunit>'); }
        if (u === '/gone.m3u8') { r.writeHead(404); return r.end(); }
        if (u === '/page') { r.writeHead(200, { 'Content-Type': 'text/html' }); return r.end('<html>ciao</html>'); }
        if (u === '/raw/r.ts') {            // a live MPEG-TS stream: at its own pace, again and again
            r.writeHead(200, { 'Content-Type': 'video/mp2t' });
            const b = fs.readFileSync(path.join(media, u)), n = 188 * Math.ceil(b.length / 188 / 240);
            let o = 0;
            const t = setInterval(() => { r.write(b.slice(o, o + n)); o = o + n >= b.length ? 0 : o + n; }, 100);
            r.on('close', () => clearInterval(t));
            return undefined;
        }
        const f = path.join(media, u);
        if (f.indexOf(media) !== 0 || !fs.existsSync(f) || !fs.statSync(f).isFile()) { r.writeHead(404); return r.end(); }
        r.writeHead(200, { 'Content-Type': /\.ts$/.test(f) ? 'video/mp2t' : 'application/octet-stream' });
        fs.createReadStream(f).pipe(r);
    });
    return new Promise((ok) => srv.listen(port || 0, '127.0.0.1', () => ok({ srv, hits, base: 'http://127.0.0.1:' + srv.address().port })));
}
module.exports = { start };
if (require.main === module) start(process.argv[2], Number(process.argv[3])).then((s) => console.log(s.base));
