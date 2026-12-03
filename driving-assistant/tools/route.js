'use strict';
/**
 * A drive for the simulation (tools/sim): addresses -> coordinates (Nominatim) -> a car route (OSRM demo server),
 * with the speed of each stretch. Run it where those two public services are reachable, e.g. on your PC:
 *
 *   node tools/route.js "Via Roma 1, Torino" "Corso Francia 100, Torino" [--via 45.0325,7.5872,300] [--out route.json]
 *
 * --via lat,lon[,bearing]: a point the route must pass (bearing: the direction to pass it, so it takes the right
 * carriageway of a motorway). Writes { from, to, km, min, pts: [[lat, lon, km/h], ...] }.
 * Routes (c) OpenStreetMap contributors (ODbL), computed by OSRM.
 */
const https = require('https');
const fs = require('fs');

const UA = 'mgu-apps-driving-assistant-route/0.1';
const arg = (name, def) => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : def; };

function get(url) {
    return new Promise((resolve, reject) => {
        https.get(url, { headers: { 'User-Agent': UA } }, (res) => {
            let s = '';
            res.on('data', (c) => { s += c; });
            res.on('end', () => (res.statusCode === 200 ? resolve(JSON.parse(s)) : reject(new Error(url + ': HTTP ' + res.statusCode + ' ' + s.slice(0, 200)))));
        }).on('error', reject);
    });
}

async function geocode(q) {
    const a = await get('https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=it&q=' + encodeURIComponent(q));
    if (!a.length) throw new Error('address not found: ' + q);
    console.log('route: ' + q + ' -> ' + a[0].display_name);
    return [Number(a[0].lat), Number(a[0].lon)];
}

async function main() {
    const pos = process.argv.slice(2).filter((s, i, all) => !s.startsWith('--') && !(i && all[i - 1].startsWith('--')));
    if (pos.length < 2) { console.log('usage: node tools/route.js "from address" "to address" [--via lat,lon[,bearing]] [--out file]'); process.exit(1); }
    const from = await geocode(pos[0]);
    const to = await geocode(pos[1]);
    const pts = [from], bear = [''];
    const via = arg('via', '');
    if (via) { const v = via.split(',').map(Number); pts.push([v[0], v[1]]); bear.push(v[2] != null && isFinite(v[2]) ? v[2] + ',45' : ''); }
    pts.push(to); bear.push('');
    const url = 'https://router.project-osrm.org/route/v1/driving/' + pts.map((p) => p[1] + ',' + p[0]).join(';') +
        '?overview=full&geometries=geojson&annotations=speed' + (bear.some((b) => b) ? '&bearings=' + bear.join(';') : '');
    const r = await get(url);
    if (r.code !== 'Ok') throw new Error('OSRM: ' + r.code + ' ' + (r.message || ''));
    const rt = r.routes[0];
    const speeds = [].concat.apply([], rt.legs.map((l) => l.annotation.speed));
    const c = rt.geometry.coordinates;
    const out = { from: pos[0], to: pos[1], km: +(rt.distance / 1000).toFixed(2), min: +(rt.duration / 60).toFixed(1),
        pts: c.map((p, i) => [+p[1].toFixed(5), +p[0].toFixed(5), Math.round((speeds[Math.min(i, speeds.length - 1)] || 10) * 3.6)]) };
    const file = arg('out', 'route.json');
    fs.writeFileSync(file, JSON.stringify(out));
    console.log('route: ' + out.km + ' km, ' + out.min + ' min, ' + out.pts.length + ' points -> ' + file);
}

main().catch((e) => { console.error('route: ' + e.message); process.exit(1); });
