#!/usr/bin/env node
'use strict';
/* Stands in for tvh-player in the tests: reads the MPEG-TS on stdin and says what the player would (open, ticks). */
let n = 0, bad = 0, buf = Buffer.alloc(0);
const say = (o) => process.stdout.write('MGU ' + JSON.stringify(o) + '\n');
process.stdin.on('data', (d) => {
    if (!n) say({ ev: 'open', video: { codec: 'h264', w: 640, h: 360, fps: 25 }, audio: { codec: 'aac' } });
    n += d.length; buf = Buffer.concat([buf, d]);
    let o = 0; for (; o + 188 <= buf.length; o += 188) if (buf[o] !== 0x47) bad++;
    buf = buf.slice(o);
});
const t = setInterval(() => { if (n) say({ ev: 'tick', state: bad ? 'error' : 'playing', buffered: 2, fields: 0, bytes: n, bad }); }, 200);
process.stdin.on('end', () => { clearInterval(t); process.exit(0); });
process.on('SIGTERM', () => process.exit(0));
