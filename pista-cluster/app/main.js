'use strict';
/**
 * Pista Cluster: the Pista screen (big central rev counter, G-meter, CONSUMI, bottom strip, our lamps) on the
 * iDrive 7 instrument cluster through cluster-render. The engine is pista.js; this file starts it and draws the
 * app's own page on the centre screen (status, on / off, the Check Control log as QR).
 *
 * Off by default: nothing goes on the cluster until "Pista on the cluster" is switched on in the settings.
 * "Start with the car" (also off by default) starts the engine without opening the app.
 */
const mgu = require('./kit/mgu');
const G = require('./kit/gauges');
const { qrLogSheet } = require('./kit/qrlog');
const Pista = require('./pista');

function startPista(ctx) {
    try {
        const p = new Pista(ctx);
        p.start();
        process.on('exit', () => { try { p.stop(); } catch (e) { /* exiting anyway */ } });
        return p;
    } catch (e) {
        ctx.log.error('Pista failed to start: ' + (e && e.stack || e));
        return null;
    }
}

mgu.run({
    background(bg) {
        if (bg.settings.get('autoStart') !== true) { bg.log.info('Start with the car is off: waiting to be opened'); return null; }
        return startPista(bg);
    },
    start(ctx) {
        const p = ctx.background || startPista(ctx);
        ctx.ui.onClick('BTN_TOGGLE', () => ctx.settings.set('enabled', !(ctx.settings.get('enabled') === true), 'user'));
        // the short log: what cluster-render answered (text layers, layers shown / refused, budget) and our warnings
        ctx.ui.onClick('BTN_LOGQR', () => setTimeout(() => {
            const text = () => {
                const d = p ? p.car.data() : {};
                const head = ['Pista ' + ctx.spec.version + ' | ' + (p ? p.statusText() : 'not started') + ' | rpm ' + Math.round(d.rpm || 0)
                    + ' | state ' + d.condition + ' | page ' + (p ? p.page : '-')];
                return head.concat(p ? p.diag : []).join('\n');
            };
            const sh = qrLogSheet({ title: 'Cluster log as QR', plain: true, text, app: 'Pista Cluster', version: ctx.spec.version,
                help: ['Inquadra il codice con la fotocamera del telefono:', 'si legge come testo, senza app.', 'Piu pagine: una foto ciascuna.'] });
            ctx.sheet(sh);
        }, 50));
        ctx.loop('MAIN', 4, () => {
            const t = ctx.theme();
            const cv = ctx.canvas(1600, 520).clear(t.bg);
            const on = ctx.settings.get('enabled') === true;
            G.frame(cv, t, ['Pista Cluster'], 0, [{ text: on ? 'ON' : 'OFF' }]);
            let y = 120;
            const line = (k, v, warn) => {
                cv.text(k, 80, y, 28, t.dim, { font: 'label' });
                cv.text(String(v), 620, y, 28, warn ? t.warn : t.text, { font: 'bold' });
                y += 52;
            };
            const d = p ? p.car.data() : {};
            line('Quadro', p ? p.statusText() : 'non avviato (errore: vedi log)', !p);
            line('Dati', d.demo ? 'demo' : 'auto');
            line('Giri / velocita', (Math.round(d.rpm || 0)) + ' rpm  ' + Math.round(d.speed || 0) + ' km/h');
            line('Stato veicolo', d.condition === undefined ? '-' : d.condition);
            line('Pagina BC', p ? ['CONSUMI', 'MOTORE', 'PNEUMATICI'][p.page] : '-');
            return ctx.ui.image('MAIN_GFX', cv);
        });
    },
});
