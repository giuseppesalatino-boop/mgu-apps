'use strict';
/**
 * da_cluster.js - the signs on the instrument cluster, through the Store's "Cluster renderer" tool
 * (cluster-render, Robert Nisipeanu): up to three small image layers on the "panel" target (the whole
 * cluster, 1920 x 720), side by side from the left in this order: speed limit, no overtaking, the sign ahead with its distance.
 * Each layer gets new pixels only when its sign changes (the distance in 10 / 50 m steps), so the cluster
 * link carries a few small pictures a second at most. Nothing is drawn when the renderer isn't installed.
 * Node 8: no ?., ??, object spread or optional catch binding.
 */
const fs = require('fs');
const { ClusterRender, DEFAULT_PATH } = require('./cluster_render_client');
const S = require('./da_signs');

const PANEL_W = 1920, PANEL_H = 720;
const Z = 20;
const GAP = 10;
const SLOTS = 2;          // [0] the speed limit, in BMW's SLI circle; [1] one warning / prohibition sign
const SLI = { x: 541, y: 625, scale: 0.78 };   // centre and size of BMW's SLI circle (G-series cluster, measured on photos)

const { statusApps, iterioFresh } = require('./da_iterio');

class ClusterSigns {
    constructor(log) {
        this.log = log;
        this.cr = null;
        this.refs = [];          // per slot: layer ref
        this.iws = [];           // per slot: its picture's size, 'w x h'
        this.keys = [];          // per slot: what its pixels show
        this.want = [];          // per slot: what it should show (null: hidden)
        this.place = { x: 600, y: 608, scale: 0.78 };
        this.sli = Object.assign({}, SLI);
        this.state = 'off';
        this.cv = null;
    }

    note(s) { if (this.log) this.log.info('cluster: ' + s); }
    available() { return fs.existsSync(DEFAULT_PATH); }

    /** sli: { x, y } the speed limit's centre on the cluster (px), scale of the slot size. */
    setSli(p) {
        this.sli = { x: p.x, y: p.y, scale: p.scale };
        if (this.cr && this.cr.ready) { this.relayout(true); }
    }

    /** place: { x, y } the row's left edge and vertical centre on the cluster (px), scale of the slot size. */
    setPlace(p) {
        this.place = { x: p.x, y: p.y, scale: p.scale };
        if (this.cr && this.cr.ready) { this.relayout(true); }
    }

    open() {
        if (this.cr) return;
        const cr = this.cr = new ClusterRender('driving_assistant');
        this.state = 'connecting';
        cr.on('ready', () => {
            if (this.cr !== cr) return;
            this.state = 'connected';
            this.refs = []; this.keys = []; this.iws = [];
            this.note('ready');
            this.relayout(true);
        });
        cr.on('disconnected', () => { if (this.cr === cr) { this.state = 'disconnected'; } });
        cr.on('layer', (ref, state, reason) => { if (this.cr === cr && this.refs.indexOf(ref) >= 0) { this.state = 'layer ' + state; if (state === 'error') this.note('layer ' + ref + ' error ' + (reason || '')); } });
        cr.on('refused', (op, ref, reason) => { if (this.cr === cr) { this.state = 'refused: ' + reason; this.note('refused ' + op + ' ' + reason); } });
        cr.on('status', (text) => { if (this.cr === cr) { this.slotsText = String(text || ''); this.slotsAt = Date.now(); } });
        cr.connect();
    }

    /** Diagnostics: ask the renderer which slots the cluster reports (answer in slotsText); opens the link if needed. */
    askSlots() {
        if (!this.available()) return;
        if (!this.cr) { this.open(); return; }
        if (this.cr.ready) this.cr.status();
    }

    /** The slot rows of the last status answer: 'slot 0x203 status 2: 0x1000400 class 0 map 1' ... */
    slots() { return (this.slotsText || '').split(/\r?\n/).filter((l) => /slot 0x/i.test(l)).map((l) => l.trim()); }

    /** The apps with layers on the renderer in the last status answer: { app: shown } (diagnostics). */
    apps() { return statusApps(this.slotsText); }

    /**
     * Iterio's Clusters on screen? (da_iterio) true / false from the last status answer, null when there is no
     * fresh one (older than maxAgeMs, or none yet). Waze on Cluster uses cluster-render too: its layers don't count.
     */
    iterioActive(maxAgeMs) {
        return iterioFresh(this.slotsText, this.slotsAt, Date.now(), maxAgeMs);
    }

    close() {
        const cr = this.cr;
        this.cr = null; this.refs = []; this.keys = []; this.iws = []; this.state = 'off';
        if (cr) { try { cr.close(); } catch (e) { /* gone */ } }
    }

    /** list: [speed limit or null, sign or null], each { kind, kmh?, dist? }. */
    show(list) {
        const want = [0, 1].map((i) => (list && list[i]) || null);
        const same = want.every((w, i) => S.key(w) === S.key(this.want[i]));
        if (same && this.cr) return;
        const layoutChanged = want.some((w, i) => !w !== !this.want[i] || (w && w.kind !== this.want[i].kind));
        this.want = want;
        if (!want[0] && !want[1]) { this.hideAll(); return; }
        if (!this.cr) { this.open(); return; }          // 'ready' draws
        if (this.cr.ready) this.relayout(layoutChanged);
    }

    hideAll() {
        if (!this.cr) return;
        this.refs.forEach((r) => { if (r) this.cr.set(r, { visible: false }); });
    }

    rect(i) {
        const p = i === 0 ? this.sli : this.place;
        const z = S.size(this.want[i], p.scale || 1), w = z.w, h = z.h;
        // [0] centred on BMW's SLI circle; [1] its left edge at place.x, right of that circle;
        // y: the sign's centre (as BMW's SLI circle's); a distance stands above its sign
        let x = Math.round(i === 0 ? p.x - w / 2 : p.x);
        let y = Math.round(p.y - z.oy - w / 2);
        x = Math.max(0, Math.min(PANEL_W - w, x)); y = Math.max(0, Math.min(PANEL_H - h, y));
        return { x: x, y: y, w: w, h: h, sc: z.base };   // the base scale: slot() applies the triangle factor itself
    }

    relayout(move) {
        const cr = this.cr;
        if (!cr || !cr.ready) return;
        for (let i = 0; i < SLOTS; i++) {
            const w = this.want[i];
            if (!w) { if (this.refs[i]) cr.set(this.refs[i], { visible: false }); continue; }
            const r = this.rect(i), dim = r.w + 'x' + r.h;
            // drawn at its size on the cluster (sharp, no resampling): a new size (with / without distance, bigger / smaller) needs a new image
            if (this.refs[i] && this.iws[i] !== dim) { cr.drop(this.refs[i]); this.refs[i] = 0; }
            if (!this.refs[i]) {
                this.refs[i] = cr.image({ target: 'panel', klass: 'content', z: Z, x: r.x, y: r.y, w: r.w, h: r.h, iw: r.w, ih: r.h, visible: true });
                this.iws[i] = dim; this.keys[i] = '';
            } else if (move) cr.set(this.refs[i], { x: r.x, y: r.y, w: r.w, h: r.h, visible: true });
            const k = S.key(w);
            if (k !== this.keys[i]) {
                this.cv = S.slot(w, this.cv, r.sc);
                if (cr.pixels(this.refs[i], null, Buffer.from(this.cv.d))) this.keys[i] = k;
                cr.set(this.refs[i], { visible: true });
            }
        }
    }
}

module.exports = { ClusterSigns, SLI, PANEL_W, PANEL_H };
