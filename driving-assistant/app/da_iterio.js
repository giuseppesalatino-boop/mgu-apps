'use strict';
/**
 * da_iterio.js - is Iterio's Clusters on the instrument cluster now? From cluster-render's status answer
 * (robertnisipeanu/idrive-apps native/cluster-render, server.cpp format_status), whose rows name each layer's and
 * scene's app and state: 'layer 12 image of <app> on panel, top z 10: shown', 'scene 3 of <app> ...: shown'.
 * Iterio's Clusters (iteriodev-clusterdesign, its tool "clusterkit") draws through cluster-render; the app name it
 * sends in its hello is not known here (not in the backup): matched loosely (ITERIO_APP). Waze on Cluster also
 * uses cluster-render: its layers don't count. Node 8.
 */
const ITERIO_APP = /iterio|clusterdesign|clusterkit/i;

/** The apps with a layer or scene in a status text: { app: true when one of its is shown }. */
function statusApps(text) {
    const out = {};
    String(text || '').split(/\r?\n/).forEach((l0) => {
        const l = l0.trim();
        const m = /^(?:layer \d+ \S+|scene \d+) of (\S+)/.exec(l);
        if (!m) return;
        const st = /: (shown|hidden|stalled|suspended|error|waiting)(?: - .*)?$/.exec(l);
        out[m[1]] = out[m[1]] === true || !!(st && st[1] === 'shown');
    });
    return out;
}

/** true: a layer or scene of Iterio's is shown; false: none is. */
function iterioIn(text) {
    const a = statusApps(text);
    return Object.keys(a).some((k) => ITERIO_APP.test(k) && a[k]);
}

/** iterioIn of a status answer got at `at` (ms), or null when there is none or it is older than maxAgeMs. */
function iterioFresh(text, at, now, maxAgeMs) {
    if (!text || !at || now - at > (maxAgeMs || 10000)) return null;
    return iterioIn(text);
}

module.exports = { ITERIO_APP, statusApps, iterioIn, iterioFresh };
