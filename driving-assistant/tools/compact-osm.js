'use strict';
/**
 * Rewrites app/osm/ (made before the compact format) in fmt 2 (app/da_tile.js), with no new download:
 *   node tools/compact-osm.js
 */
const fs = require('fs');
const path = require('path');
const T = require('../app/da_tile');

const OUT = path.join(__dirname, '..', 'app', 'osm');
const ix = JSON.parse(fs.readFileSync(path.join(OUT, 'index.json'), 'utf8'));
if (ix.fmt === 2) { console.log('compact: already fmt 2'); process.exit(0); }
let before = 0, after = 0;
for (const k of ix.tiles) {
    const f = path.join(OUT, 't', k + '.json'), s = fs.readFileSync(f, 'utf8');
    const c = JSON.stringify(T.encode(JSON.parse(s)));
    before += s.length; after += c.length;
    fs.writeFileSync(f, c);
}
ix.fmt = 2;
fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify(ix, null, 1) + '\n');
console.log('compact: ' + ix.tiles.length + ' tiles, ' + (before / 1e6).toFixed(1) + ' -> ' + (after / 1e6).toFixed(1) + ' MB');
