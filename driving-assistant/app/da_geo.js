'use strict';
/**
 * da_geo.js - small geometry on the Earth (metres, degrees) and the GPS fix read from the head unit.
 * Node 8: no ?., ??, object spread or optional catch binding.
 */
const R = 6371008.8;
const RAD = Math.PI / 180;

function dist(lat1, lon1, lat2, lon2) {
    const dLat = (lat2 - lat1) * RAD, dLon = (lon2 - lon1) * RAD;
    const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Initial bearing from 1 to 2, degrees 0..360 (0 = north, 90 = east). */
function bearing(lat1, lon1, lat2, lon2) {
    const p1 = lat1 * RAD, p2 = lat2 * RAD, dl = (lon2 - lon1) * RAD;
    const y = Math.sin(dl) * Math.cos(p2);
    const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
    return (Math.atan2(y, x) / RAD + 360) % 360;
}

/** Smallest difference between two bearings, 0..180. */
function angleDiff(a, b) { const d = Math.abs(((a - b) % 360 + 360) % 360); return d > 180 ? 360 - d : d; }

/** Local flat frame around (lat0, lon0): metres east (x) and north (y). Good to a few km. */
function local(lat0, lon0) {
    const ky = R * RAD, kx = R * RAD * Math.cos(lat0 * RAD);
    return { x: (lon) => (lon - lon0) * kx, y: (lat) => (lat - lat0) * ky, kx: kx, ky: ky };
}

/** Moves a point d metres along bearing b (flat, for short steps). */
function move(lat, lon, b, d) {
    const ky = R * RAD, kx = R * RAD * Math.cos(lat * RAD);
    return [lat + Math.cos(b * RAD) * d / ky, lon + Math.sin(b * RAD) * d / kx];
}

/**
 * The position in a value from the head unit (NavigationStatus.currentLocation): its structure isn't
 * documented, so the first object holding a latitude and a longitude (any depth) is taken, and its numbers
 * are read as degrees or as the usual integer encodings (1e-6 / 1e-7 degrees, 2^32 per turn, milliarcseconds).
 * near: [lat, lon] to prefer (the last fix, or the middle of the map data). Returns { lat, lon, heading?, raw } or null.
 */
const ENC = [1, 1e-6, 1e-7, 360 / 4294967296, 1 / 3600000];
function findFix(v, near) {
    let found = null;
    const walk = (o, depth) => {
        if (found || !o || typeof o !== 'object' || depth > 8) return;
        const keys = Object.keys(o);
        const kLat = keys.filter((k) => /^(lat|latitude|wgs84lat\w*|.*latitude)$/i.test(k))[0];
        const kLon = keys.filter((k) => /^(lon|lng|long|longitude|wgs84lon\w*|.*longitude)$/i.test(k))[0];
        if (kLat && kLon) {
            const la = num(o[kLat]), lo = num(o[kLon]);
            if (la != null && lo != null && !(la === 0 && lo === 0)) {
                const kH = keys.filter((k) => /heading|course|direction/i.test(k))[0];
                found = { la: la, lo: lo, h: kH ? num(o[kH]) : null };
                return;
            }
        }
        keys.forEach((k) => walk(o[k], depth + 1));
    };
    walk(v, 0);
    if (!found) return null;
    let best = null, bestD = Infinity;
    for (const f of ENC) {
        const lat = found.la * f, lon = found.lo * f;
        if (Math.abs(lat) > 90 || Math.abs(lon) > 180 || (Math.abs(lat) < 1e-3 && Math.abs(lon) < 1e-3)) continue;
        const d = near ? dist(lat, lon, near[0], near[1]) : 0;
        if (d < bestD) { bestD = d; best = { lat: lat, lon: lon, enc: f }; }
        if (!near) break;
    }
    if (!best) return null;
    if (found.h != null && found.h >= 0 && found.h <= 360) best.heading = found.h;
    return best;
}

/** A number in a value: a plain number, or a {value} / {valid, value} wrapper. */
function num(x) {
    if (typeof x === 'number' && isFinite(x)) return x;
    if (typeof x === 'string' && x !== '' && isFinite(Number(x))) return Number(x);
    if (x && typeof x === 'object') {
        if (x.valid === false) return null;
        if ('value' in x) return num(x.value);
    }
    return null;
}

/** GPSData's CAN coordinate -> degrees (null: no value). deg = (0.001 * raw - 2147483.648) / 3600. */
function canDeg(raw) {
    if (typeof raw !== 'number' || raw >= 4294967293 || raw === 2147483647) return null;
    return (0.001 * raw - 2147483.648) / 3600;
}

module.exports = { dist, bearing, angleDiff, local, move, findFix, num, canDeg, RAD };
