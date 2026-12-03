'use strict';
/**
 * da_db.js - the offline road-sign data (osm/, built by tools/extract-osm.js from OpenStreetMap) and the
 * two questions the app asks it:
 *
 *   road(lat, lon, heading)          the road the car is on: { limit, noPass, dist } or null
 *   ahead(lat, lon, heading, range)  the nearest stop / give way / traffic lights / level crossing / roundabout ahead: { type, dist } or null
 *   wrongWay(lat, lon, heading)      true: on a motorway carriageway, against its direction
 *
 * Tiles are 0.1 x 0.1 degrees; only the 3 x 3 around the car are kept in memory.
 * Node 8: no ?., ??, object spread or optional catch binding.
 */
const path = require('path');
const G = require('./da_geo');
const T = require('./da_tile');

const TYPE = { 1: 'stop', 2: 'give_way', 3: 'signals', 4: 'crossing_gates', 5: 'crossing_open', 6: 'roundabout' };
const ROAD_MAX_M = 20;          // farther from every road: no match
const ROAD_ANGLE = 35;          // the road's direction against the heading
const SIGN_LATERAL_M = 18;      // a sign this far beside the car's line still counts (junctions, wide roads)
const SIGN_ANGLE = 40;          // the sign's approach against the heading
const SIGN_MIN_M = 3;           // closer: passed
const GIVEWAY_ROUND_M = 40;    // a give way this close before a roundabout is its entry
const WRONG_ANGLE = 30;         // wrong way: the heading against the carriageway's direction
const WRONG_MAX_M = 8;          // ... the car this close to it
const WRONG_MARGIN_M = 6;       // ... and no road the right way within this much more (the other carriageway, GPS error)

class Db {
    /** dir: the osm folder (or a .pack of it); reader: optional { json(name) } for tests. */
    constructor(dir, reader) {
        this.r = reader || require('./kit/pack').open(dir || path.join(__dirname, 'osm'));
        this.index = this.r.json('index.json') || {};
        this.have = {};
        (this.index.tiles || []).forEach((k) => { this.have[k] = true; });
        this.cache = new Map();
    }

    get ready() { return !!(this.index.tiles && this.index.tiles.length); }
    centre() { const b = this.index.bbox; return b ? [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2] : null; }
    covers(lat, lon) { return !!this.have[Math.floor(lat * 10) + '_' + Math.floor(lon * 10)]; }

    tile(k) {
        if (!this.have[k]) return null;
        let t = this.cache.get(k);
        if (!t) {
            t = this.r.json('t/' + k + '.json') || { n: [], w: [] };
            if (this.index.fmt === 2) t = T.decode(t);
            this.cache.set(k, t);
            if (this.cache.size > 16) this.cache.delete(this.cache.keys().next().value);
        }
        return t;
    }

    around(lat, lon) {
        const a = Math.floor(lat * 10), b = Math.floor(lon * 10), out = [];
        for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const t = this.tile((a + i) + '_' + (b + j)); if (t) out.push(t); }
        return out;
    }

    /** fn(w, d, fwdA, bwdA) for each road segment within ROAD_MAX_M: its way, distance, angles of the heading to it. */
    segments(lat, lon, heading, fn) {
        const L = G.local(lat, lon);
        for (const t of this.around(lat, lon)) {
            for (const w of t.w) {
                // w: [speed forward, speed backward, no pass forward, no pass backward, oneway, lat, lon, lat, lon...] (1e-5 deg)
                // oneway: 1 / -1 along / against the points, 0 both ways; 2 / -2 the same on a motorway
                for (let i = 5; i + 3 < w.length; i += 2) {
                    const ax = L.x(w[i + 1] / 1e5), ay = L.y(w[i] / 1e5), bx = L.x(w[i + 3] / 1e5), by = L.y(w[i + 2] / 1e5);
                    if (Math.min(ax, bx) > ROAD_MAX_M || Math.max(ax, bx) < -ROAD_MAX_M || Math.min(ay, by) > ROAD_MAX_M || Math.max(ay, by) < -ROAD_MAX_M) continue;
                    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
                    if (!len2) continue;
                    const u = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
                    const px = ax + u * dx, py = ay + u * dy, d = Math.sqrt(px * px + py * py);
                    if (d > ROAD_MAX_M) continue;
                    const segB = (Math.atan2(dx, dy) / G.RAD + 360) % 360;
                    fn(w, d, G.angleDiff(segB, heading), G.angleDiff(segB + 180, heading));
                }
            }
        }
    }

    road(lat, lon, heading) {
        if (heading == null) return null;
        let best = null, bestScore = Infinity;
        this.segments(lat, lon, heading, (w, d, fwdA, bwdA) => {
            let dirn = 0, ang = 180;
            if (fwdA <= ROAD_ANGLE && w[4] >= 0) { dirn = 1; ang = fwdA; }
            else if (bwdA <= ROAD_ANGLE && w[4] <= 0) { dirn = -1; ang = bwdA; }
            if (!dirn) return;
            const score = d + ang * 0.3;
            if (score < bestScore) {
                bestScore = score;
                best = { limit: (dirn > 0 ? w[0] : w[1]) || null, noPass: !!(dirn > 0 ? w[2] : w[3]), dist: d };
            }
        });
        return best;
    }

    wrongWay(lat, lon, heading) {
        if (heading == null) return false;
        let wrong = Infinity, right = Infinity;
        this.segments(lat, lon, heading, (w, d, fwdA, bwdA) => {
            const ow = w[4];
            if ((ow === 2 && bwdA <= WRONG_ANGLE) || (ow === -2 && fwdA <= WRONG_ANGLE)) wrong = Math.min(wrong, d);
            if ((fwdA <= ROAD_ANGLE && ow >= 0) || (bwdA <= ROAD_ANGLE && ow <= 0)) right = Math.min(right, d);
        });
        return wrong <= WRONG_MAX_M && right > wrong + WRONG_MARGIN_M;
    }

    ahead(lat, lon, heading, range, types) {
        if (heading == null) return null;
        const L = G.local(lat, lon), hx = Math.sin(heading * G.RAD), hy = Math.cos(heading * G.RAD);
        let best = null, round = null;
        for (const t of this.around(lat, lon)) {
            for (const n of t.n) {
                // n: [lat, lon, type, [travel bearings it applies to]]
                const type = TYPE[n[2]];
                if (types && !types[type]) continue;
                const x = L.x(n[1] / 1e5), y = L.y(n[0] / 1e5);
                const along = x * hx + y * hy;
                if (along < SIGN_MIN_M || along > range) continue;
                const lateral = Math.abs(x * hy - y * hx);
                if (lateral > SIGN_LATERAL_M + along * 0.05) continue;
                const ax = n[3];
                if (ax && ax.length && !ax.some((b) => G.angleDiff(b, heading) <= SIGN_ANGLE)) continue;
                if (!best || along < best.dist) best = { type: type, dist: along };
                if (type === 'roundabout' && (!round || along < round.dist)) round = { type: type, dist: along };
            }
        }
        // the give way at a roundabout's entry: show the roundabout instead, from as far as it's seen
        if (best && best.type === 'give_way' && round && round.dist - best.dist <= GIVEWAY_ROUND_M) return round;
        return best;
    }
}

module.exports = { Db, TYPE };
