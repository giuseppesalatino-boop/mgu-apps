const http = require('http'), fs = require('fs'), path = require('path');
const dir = __dirname, port = +process.argv[2] || 8079, OUT = path.join(__dirname, 'out');
http.createServer((q, r) => {
  if (q.method === 'POST' && q.url === '/save') {
    let b = ''; q.on('data', (d) => { b += d; if (b.length > 50e6) q.destroy(); });
    q.on('end', () => {
      try {
        const j = JSON.parse(b); fs.mkdirSync(OUT, { recursive: true });
        const ts = new Date().toISOString().replace(/[:.]/g, '-');
        fs.writeFileSync(path.join(OUT, 'zones-' + ts + '.png'), Buffer.from(j.png.split(',')[1], 'base64'));
        fs.writeFileSync(path.join(OUT, 'zones-' + ts + '.json'), JSON.stringify({ strokes: j.strokes }, null, 1));
        fs.writeFileSync(path.join(OUT, 'zones-latest.png'), Buffer.from(j.png.split(',')[1], 'base64'));
        fs.writeFileSync(path.join(OUT, 'zones-latest.json'), JSON.stringify({ strokes: j.strokes }, null, 1));
        r.writeHead(200, { 'Content-Type': 'text/plain' }); r.end('saved ' + ts);
      } catch (e) { r.writeHead(400); r.end(String(e)); }
    });
    return;
  }
  if (q.method === 'POST' && q.url.startsWith('/asset?name=')) {   // export.js -> the app's assets folder
    const name = decodeURIComponent(q.url.split('=')[1] || '');
    if (!/^[a-z0-9_.]+$/i.test(name)) { r.writeHead(400); return r.end('bad name'); }
    const chunks = []; q.on('data', (d) => chunks.push(d));
    q.on('end', () => {
      const ASSETS = path.join(__dirname, '..', '..', 'app', 'assets');
      fs.mkdirSync(ASSETS, { recursive: true }); fs.writeFileSync(path.join(ASSETS, name), Buffer.concat(chunks));
      r.writeHead(200); r.end('ok');
    });
    return;
  }
  const f = path.join(dir, decodeURIComponent(q.url.split('?')[0]).replace(/^\/+/, '') || 'index.html');
  if (!f.startsWith(dir) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'Content-Type': f.endsWith('.html') ? 'text/html; charset=utf-8' : f.endsWith('.jpg') ? 'image/jpeg' : 'application/octet-stream' });
  fs.createReadStream(f).pipe(r);
}).listen(port, '127.0.0.1', () => console.log('static on ' + port));
