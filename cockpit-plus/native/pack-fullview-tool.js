#!/usr/bin/env node
/**
 * Copies the FullView builds of cluster-render and waze-on-cluster into the
 * cockpit-fullview tool (tools/cockpit-fullview), next to the stock tools.
 *
 * Copia le build FullView di cluster-render e waze-on-cluster nel tool
 * cockpit-fullview (tools/cockpit-fullview), accanto ai tool originali.
 *
 * Steps / Passi:
 *   git clone https://github.com/robertnisipeanu/idrive-apps up && git -C up checkout <idriveAppsCommit>
 *   node native/fullview-patch.js --idrive-apps up
 *   make -C up/native/cluster-render target
 *   make -C up/native/waze-on-cluster target
 *   node native/pack-fullview-tool.js --idrive-apps up
 *
 * The tool installs every file flat in /var/opt/cockpit-fullview/current/.
 * Its drop-ins (dropins/) point the stock units at those copies.
 * Il tool installa i file, senza sottocartelle, in /var/opt/cockpit-fullview/current/.
 * I suoi drop-in (dropins/) fanno usare quelle copie alle unità originali.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const TOOL = path.join(__dirname, '..', 'tools', 'cockpit-fullview');

function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : null;
}

const up = arg('--idrive-apps');
if (!up) {
  process.stderr.write('usage: node native/pack-fullview-tool.js --idrive-apps <patched, built checkout>\n');
  process.exit(2);
}

/* The files of a stock component.json, without what the shadow does not run. */
function filesOf(dir, skip) {
  const c = JSON.parse(fs.readFileSync(path.join(dir, 'component.json'), 'utf8'));
  return c.files.filter((f) => skip.indexOf(f.path) < 0).map((f) => ({ path: f.path, src: path.join(dir, f.from), mode: f.mode }));
}

const cr = path.join(up, 'native', 'cluster-render');
const woc = path.join(up, 'native', 'waze-on-cluster');
const entries = []
  // The JS client stays the stock one: apps load it from /var/opt/cluster-render/current.
  .concat(filesOf(cr, ['cluster_render_client.js', 'cluster_render_text.js']))
  .concat(filesOf(woc, ['LICENSE']))
  .map((e) => Object.assign(e, { from: 'files/' + e.path }));
entries.push({ path: 'LICENSE-cluster-render', src: path.join(cr, 'LICENSE'), mode: '0644', from: 'files/LICENSE-cluster-render' });
entries.push({ path: 'LICENSE-cluster-render-MPL-2.0', src: path.join(cr, 'LICENSES', 'MPL-2.0.txt'), mode: '0644', from: 'files/LICENSE-cluster-render-MPL-2.0' });
entries.push({ path: 'LICENSE-waze-on-cluster', src: path.join(woc, 'LICENSE'), mode: '0644', from: 'files/LICENSE-waze-on-cluster' });

const filesDir = path.join(TOOL, 'files');
const seen = new Set(['cockpit_fullview.js']);
for (const e of entries) {
  if (seen.has(e.path)) throw new Error('two files named ' + e.path);
  seen.add(e.path);
  fs.copyFileSync(e.src, path.join(filesDir, e.path));
  fs.chmodSync(path.join(filesDir, e.path), parseInt(e.mode, 8));
}
for (const name of fs.readdirSync(filesDir)) {
  if (!seen.has(name)) fs.unlinkSync(path.join(filesDir, name));
}

const compPath = path.join(TOOL, 'component.json');
const comp = JSON.parse(fs.readFileSync(compPath, 'utf8'));
comp.files = [{ path: 'cockpit_fullview.js', from: 'files/cockpit_fullview.js', mode: '0755' }]
  .concat(entries.map((e) => ({ path: e.path, from: e.from, mode: e.mode })));
fs.writeFileSync(compPath, JSON.stringify(comp, null, 2) + '\n');
process.stdout.write('cockpit-fullview: ' + comp.files.length + ' files\n');
