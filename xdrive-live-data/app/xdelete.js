'use strict';
/**
 * xdelete.js - the xDelete page: xDrive off (rear-wheel drive) until the next ignition cycle.
 * Only the drawing is here (after drawXDrive in ui.js of idrive7-apps' Engine Config, MIT, see NOTICE); the
 * conditions, the double press and the one write to the DSC / VIP are xdrive.js, an unchanged copy from there.
 *
 *   draw(cv, G, t, x, act)   x = XDriveControl.view(), act = { off, on } (the buttons' presses)
 */
const W = 1600;
const CENTER = { align: 'center', font: 'label' };

/** A row of equal buttons centred across the page bottom; spec = [label, run, selected]. */
function buttonRow(cv, G, t, specs, bottom, bw, busy) {
    const bh = 56, gap = 26, by = bottom - bh;
    let bx = (W - (specs.length * bw + (specs.length - 1) * gap)) / 2;
    specs.forEach(([label, run, on], i) => {
        const opts = { key: 'xdel' + i, busy: !!busy };
        if (on) Object.assign(opts, { color: t.crit || '#ef2b2d', primary: true });
        G.button(cv, t, bx, by, bw, bh, label, run, opts);
        bx += bw + gap;
    });
}

function draw(cv, G, t, x, act) {
    const red = t.crit || '#ef2b2d', warn = t.warn || '#d29922', go = t.go || '#2fd27a';
    G.panel(cv, t, 24, G.TOP, W - 48, G.BOTTOM - G.TOP, null);
    const bottom = G.pageBottom(cv) - (cv.own ? G.MARGIN : 0);
    const cy = G.TOP + 30;
    if (!x.enabled) {
        // the setting ships Off: nothing is read or sent
        cv.text('xDelete', W / 2, cy + 110, 80, t.dim, { align: 'center', font: 'bold', literal: true });
        cv.text('Switches xDrive off (rear-wheel drive) until the ignition is switched off', W / 2, cy + 170, 22, t.text, CENTER);
        cv.text('Switch on xDelete (experimental) in Settings', W / 2, cy + 210, 20, t.dim, CENTER);
        return;
    }

    // the mode the transfer case / DSC reports
    const word = x.mode === 'AWD' ? 'AWD' : x.mode === 'RWD' ? 'RWD' : x.mode === 'REQUESTED' ? 'RWD REQUESTED' : '–';
    const col = x.mode === 'RWD' ? red : x.mode === 'AWD' ? t.text : x.mode === 'REQUESTED' ? warn : t.dim;
    cv.text(word, W / 2, cy + 64, x.mode === 'REQUESTED' ? 64 : 96, col, { align: 'center', font: 'bold', spacing: 0.3 });
    const from = x.modeFrom === 'lmv' ? 'read from the transfer case' : 'read from the DSC';
    const back = x.onAvailable ? 'xDrive on brings it back' : 'back after an ignition cycle';
    const sub = x.mode === 'AWD' ? 'xDrive active · ' + from
        : x.mode === 'RWD' ? 'xDrive off · ' + from + ' · ' + back
        : x.mode === 'REQUESTED' ? (x.path === 'vip' ? 'Accepted by the VIP · the front-axle torque shows the effect'
            : 'Start the engine without switching the ignition off')
        : x.supported === false ? 'This DSC does not offer LMV_FUNKTION'
        : x.path === 'vip' ? 'Sent through the VIP · the front-axle torque shows the effect'
        : 'The transfer case reports the mode once read';
    cv.text(sub, W / 2, cy + 100, 18, t.dim, CENTER);

    // the conditions the DSC wants: green = seen, red = not met, grey = the head unit cannot tell
    const checks = x.checks || [], cw = 245, cx0 = (W - checks.length * cw) / 2, ry = cy + 150;
    checks.forEach((c, i) => {
        const x0 = cx0 + i * cw + 10;
        cv.circle(x0 + 7, ry - 6, 7, c.ok === true ? go : c.ok === false ? red : G.withAlpha('#ffffff', 0.35));
        cv.text(c.label, x0 + 22, ry, 17, c.ok === false ? t.text : t.dim, { font: 'label' });
    });
    const dsc = (x.index ? (x.unit || 'DSC') + ' ' + x.index + (x.tested ? ' · tested variant' : ' · untested variant') : 'DSC variant unknown')
        + (x.path === 'vip' ? ' · via VIP ' + x.vipIndex : '');
    const lmv = x.lmvIndex ? ' · transfer case ' + (x.lmvName ? x.lmvName + ' (' + x.lmvIndex + ')' : x.lmvIndex) : '';
    cv.text(dsc + lmv + (x.onAvailable ? ' · xDrive on restores it, or an ignition cycle' : ' · xDrive returns when the ignition is switched off'),
        W / 2, ry + 40, 16, x.index && !x.tested ? warn : t.dim, CENTER);

    // front-axle torque from the transfer case: 0 Nm while driving = xDrive is off
    const nm = (v) => (v < 0 ? '−' : '') + Math.abs(v).toFixed(1) + ' Nm';
    const tq = x.torqueOk === false ? 'Front axle torque · the transfer case does not report it'
        : x.torque ? 'Front axle · requested torque ' + nm(x.torque.requested) + ' · actual torque ' + nm(x.torque.actual)
            + (x.peakRequested != null ? ' · peak requested while moving ' + nm(x.peakRequested) : '')
        : x.supported === true ? 'Front axle torque shows with the engine running' : null;
    if (tq) cv.text(tq, W / 2, ry + 76, 18, x.torque ? t.text : t.dim, CENTER);

    // what the DSC said, or why nothing was sent
    if (x.note) cv.text(x.note, W / 2, bottom - 80, 18, x.noteType === 'warn' ? warn : x.noteType === 'go' ? go : t.dim, CENTER);
    if (!cv.own) {
        cv.text('The buttons need Screen layout: Full screen and Renderer: GPU (Settings)', W / 2, bottom - 30, 18, warn, CENTER);
        return;
    }
    const off = [x.confirmWhat === 'off' ? 'Confirm xDrive off' : 'xDrive off', act.off, x.confirmWhat === 'off'];
    // "xDrive on" only on the DSC variants where it was measured to work (xdrive.js ON_INDEX)
    const on = [x.confirmWhat === 'on' ? 'Confirm xDrive on' : 'xDrive on', act.on, x.confirmWhat === 'on'];
    buttonRow(cv, G, t, x.onAvailable ? [off, on] : [off], bottom, 360, x.busy);
}

module.exports = { draw };
