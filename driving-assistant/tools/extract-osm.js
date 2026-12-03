'use strict';
/**
 * Builds app/osm/ (the offline road-sign data) from OpenStreetMap through the Overpass API.
 *
 *   node tools/extract-osm.js [--region IT-21] [--from file1.json,file2.json]
 *
 * IT-21 is Piemonte (ISO 3166-2). Other Italian regions: IT-23 Valle d'Aosta, IT-25 Lombardia, IT-42 Liguria...
 * --from reads Overpass answers saved earlier (nodes first, then ways) instead of downloading.
 *
 * What is kept (app/osm/README.md has the format):
 *   nodes  highway=stop / give_way / traffic_signals / mini_roundabout, railway=level_crossing (with or without
 *          barriers) and the entries of junction=roundabout ways, with the travel bearings each one applies to
 *          (from direction=forward/backward on its way, else every approach to the node)
 *   ways   car roads with maxspeed or overtaking tags (and every motorway, 130 by default), as polylines,
 *          oneway 2 / -2 on a motorway (for the wrong-way warning)
 * in tiles of 0.1 x 0.1 degrees, coordinates in 1e-5 degrees (about 1 m).
 *
 * Data (c) OpenStreetMap contributors, ODbL 1.0: app/osm/LICENSE.
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const G = require('../app/da_geo');
const T = require('../app/da_tile');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'app', 'osm');
const API = process.env.OVERPASS_URL || 'https://overpass-api.de/api/interpreter';
const UA = 'mgu-apps-driving-assistant-extract/0.1';
const CAR_ROADS = 'motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|road|' +
    'motorway_link|trunk_link|primary_link|secondary_link|tertiary_link';
const TYPES = { stop: 1, give_way: 2, traffic_signals: 3, mini_roundabout: 6 };
const ROUNDABOUT = 6;
const isRound = (t) => t.junction === 'roundabout' || t.junction === 'circular';
/** A node's sign type (da_db TYPE), or 0. Level crossings: barriers unless crossing:barrier=no (CdS fig. II 7 / II 8). */
function signType(t) {
    if (TYPES[t.highway]) return TYPES[t.highway];
    if (t.railway === 'level_crossing') return t['crossing:barrier'] === 'no' ? 5 : 4;
    return 0;
}
const MAX_SEG_M = 1500;            // longer segments are split, so each tile holds a vertex of every road crossing it

const arg = (name, def) => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : def; };

function overpass(query, file) {
    console.log('extract: Overpass ' + path.basename(file) + ' ...');
    // curl: it follows HTTPS_PROXY and ships with Windows 10+, Linux and macOS
    // a User-Agent of its own: overpass-api.de answers curl's default one with 406
    execFileSync('curl', ['-sS', '--fail', '-m', '900', '-A', UA, '-o', file, '--data-urlencode', 'data@-', API],
        { input: query, stdio: ['pipe', 'inherit', 'inherit'] });
    return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/** maxspeed text -> km/h (null: none or not a number). Italian implicit limits (Codice della Strada art. 142). */
function speed(v, highway) {
    if (v == null) return highway === 'motorway' ? 130 : null;
    const s = String(v).trim();
    const implicit = { 'IT:urban': 50, 'IT:rural': 90, 'IT:trunk': 110, 'IT:motorway': 130 };
    if (implicit[s]) return implicit[s];
    const m = /^(\d+)\s*(mph)?$/.exec(s);
    if (!m) return null;
    const n = Number(m[1]);
    return m[2] ? Math.round(n * 1.609) : n;
}

function onewayOf(t) {
    const o = t.oneway;
    if (o === 'yes' || o === '1' || o === 'true') return 1;
    if (o === '-1' || o === 'reverse') return -1;
    if (o === 'no') return 0;
    return t.highway === 'motorway' || t.junction === 'roundabout' || t.junction === 'circular' ? 1 : 0;
}

const noPass = (v) => v === 'no';

function tileKey(lat, lon) { return Math.floor(lat * 10) + '_' + Math.floor(lon * 10); }

function main() {
    const region = arg('region', 'IT-21');
    const from = arg('from', '');
    const tmp = path.join(ROOT, '.cache');
    fs.mkdirSync(tmp, { recursive: true });
    const area = 'area["ISO3166-2"="' + region + '"]->.a;';
    let nodesAns, waysAns;
    if (from) {
        const f = from.split(',');
        nodesAns = JSON.parse(fs.readFileSync(f[0], 'utf8'));
        waysAns = JSON.parse(fs.readFileSync(f[1], 'utf8'));
    } else {
        nodesAns = overpass('[out:json][timeout:600];' + area +
            '(node(area.a)[highway~"^(stop|give_way|traffic_signals|mini_roundabout)$"];node(area.a)[railway=level_crossing];)->.n;' +
            'way(area.a)[junction~"^(roundabout|circular)$"][highway~"^(' + CAR_ROADS + ')$"]->.r;node(w.r)->.rn;' +
            '(.n;.rn;)->.all;.all out body;' +
            'way(bn.all)[highway~"^(' + CAR_ROADS + ')$"];out body geom;', path.join(tmp, region + '-nodes.json'));
        waysAns = overpass('[out:json][timeout:900];' + area +
            '(way(area.a)[highway~"^(' + CAR_ROADS + ')$"][~"^(maxspeed|maxspeed:forward|maxspeed:backward|overtaking|overtaking:forward|overtaking:backward)$"~"."];' +
            'way(area.a)[highway=motorway];);out tags geom;', path.join(tmp, region + '-ways.json'));
    }
    build(nodesAns, waysAns, region, arg('out', '') || OUT);
}

/** Overpass-shaped answers (signs and their roads; roads with limits) -> app/osm/ (also used by tools/extract-pbf.js). */
function build(nodesAns, waysAns, region, out) {
    out = out || OUT;
    const tiles = {};
    const tile = (k) => tiles[k] || (tiles[k] = { n: [], w: [] });
    const E5 = (x) => Math.round(x * 1e5);

    /* ---------- signs ---------- */
    const nodeEls = nodesAns.elements.filter((e) => e.type === 'node');
    const parentWays = nodesAns.elements.filter((e) => e.type === 'way');
    const approaches = {};          // node id -> [travel bearing, ...]
    const add = (id, b) => { const a = approaches[id] || (approaches[id] = []); b = Math.round((b + 360) % 360); if (a.indexOf(b) < 0) a.push(b); };
    const byId = {};
    nodeEls.forEach((n) => { byId[n.id] = n; });
    // roundabout entries: a roundabout's nodes where another car road meets it; approached along that road only
    const onRound = {}, onOther = {};
    for (const w of parentWays) for (const id of w.nodes || []) (isRound(w.tags || {}) ? onRound : onOther)[id] = true;
    const entry = {};
    Object.keys(onRound).forEach((id) => { if (onOther[id] && byId[id]) entry[id] = true; });
    for (const w of parentWays) {
        const ow = onewayOf(w.tags || {});
        const round = isRound(w.tags || {});
        for (let i = 0; i < w.nodes.length; i++) {
            const n = byId[w.nodes[i]];
            if (!n || !w.geometry || !w.geometry[i]) continue;
            if (round && entry[n.id]) continue;
            const t = n.tags || {};
            const dir = t.direction || t['traffic_signals:direction'] || '';
            const here = w.geometry[i], prev = w.geometry[i - 1], next = w.geometry[i + 1];
            const fwd = prev ? G.bearing(prev.lat, prev.lon, here.lat, here.lon) : null;     // arriving along the way's order
            const bwd = next ? G.bearing(next.lat, next.lon, here.lat, here.lon) : null;     // arriving against it
            if (dir === 'forward') { if (fwd != null) add(n.id, fwd); }
            else if (dir === 'backward') { if (bwd != null) add(n.id, bwd); }
            else if (dir === 'both' || dir === '') {
                if (fwd != null && ow >= 0) add(n.id, fwd);
                if (bwd != null && ow <= 0) add(n.id, bwd);
            }
        }
    }
    let nSigns = 0;
    const seen = {};
    for (const n of nodeEls) {
        if (seen[n.id]) continue;
        seen[n.id] = true;
        const t = n.tags || {};
        if (entry[n.id] && (approaches[n.id] || []).length) {          // no approach: an exit only
            tile(tileKey(n.lat, n.lon)).n.push([E5(n.lat), E5(n.lon), ROUNDABOUT, approaches[n.id]]);
            nSigns++;
        }
        const type = signType(t);
        if (!type) continue;
        let ax = approaches[n.id] || [];
        const deg = Number(t.direction);
        if (t.direction && Number.isFinite(deg)) ax = [Math.round((deg + 180) % 360)];     // a number: the way the sign faces
        tile(tileKey(n.lat, n.lon)).n.push([E5(n.lat), E5(n.lon), type, ax]);
        nSigns++;
    }

    /* ---------- roads: speed limit and no overtaking ---------- */
    let nWays = 0;
    for (const w of waysAns.elements) {
        if (w.type !== 'way' || !w.geometry || w.geometry.length < 2) continue;
        const t = w.tags || {};
        const base = speed(t.maxspeed, t.highway);
        const sf = speed(t['maxspeed:forward'], null) || base || 0;
        const sb = speed(t['maxspeed:backward'], null) || base || 0;
        const of = noPass(t['overtaking:forward']) || noPass(t.overtaking) ? 1 : 0;
        const ob = noPass(t['overtaking:backward']) || noPass(t.overtaking) ? 1 : 0;
        if (!sf && !sb && !of && !ob) continue;
        // the polyline, long segments split; a way is cut where it leaves a tile so each tile keeps its own part
        const pts = [];
        w.geometry.forEach((p, i) => {
            if (i) {
                const q = w.geometry[i - 1], d = G.dist(q.lat, q.lon, p.lat, p.lon), k = Math.ceil(d / MAX_SEG_M);
                for (let j = 1; j < k; j++) pts.push([q.lat + (p.lat - q.lat) * j / k, q.lon + (p.lon - q.lon) * j / k]);
            }
            pts.push([p.lat, p.lon]);
        });
        const ow = onewayOf(t) * (t.highway === 'motorway' ? 2 : 1);
        let cur = null, curKey = null;
        for (let i = 0; i < pts.length; i++) {
            const k = tileKey(pts[i][0], pts[i][1]);
            if (k !== curKey) {
                if (cur && i > 0) cur.push(E5(pts[i][0]), E5(pts[i][1]));          // the segment crossing the edge stays in both
                cur = [sf, sb, of, ob, ow];
                tile(k).w.push(cur);
                curKey = k;
                if (i > 0) cur.push(E5(pts[i - 1][0]), E5(pts[i - 1][1]));
            }
            cur.push(E5(pts[i][0]), E5(pts[i][1]));
        }
        nWays++;
    }

    /* ---------- write ---------- */
    fs.rmSync(path.join(out, 't'), { recursive: true, force: true });
    fs.mkdirSync(path.join(out, 't'), { recursive: true });
    let bytes = 0, lat0 = 90, lat1 = -90, lon0 = 180, lon1 = -180;
    const keys = Object.keys(tiles).sort();
    for (const k of keys) {
        const s = JSON.stringify(T.encode(tiles[k]));
        bytes += s.length;
        fs.writeFileSync(path.join(out, 't', k + '.json'), s);
        const a = k.split('_').map(Number);
        lat0 = Math.min(lat0, a[0] / 10); lat1 = Math.max(lat1, (a[0] + 1) / 10);
        lon0 = Math.min(lon0, a[1] / 10); lon1 = Math.max(lon1, (a[1] + 1) / 10);
    }
    const stamp = (nodesAns.osm3s && nodesAns.osm3s.timestamp_osm_base) || new Date().toISOString();
    fs.writeFileSync(path.join(out, 'index.json'), JSON.stringify({
        region, fmt: 2, osm: stamp, built: new Date().toISOString().slice(0, 10),
        bbox: [lat0, lon0, lat1, lon1], tiles: keys, signs: nSigns, ways: nWays,
    }, null, 1) + '\n');
    console.log('extract: ' + region + ': ' + nSigns + ' signs, ' + nWays + ' roads, ' + keys.length + ' tiles, ' +
        (bytes / 1e6).toFixed(1) + ' MB (OSM ' + stamp + ')');
}

module.exports = { speed, onewayOf, signType, tileKey, build, CAR_ROADS, isRound };
if (require.main === module) main();
