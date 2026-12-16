'use strict';
/**
 * DPF Monitoring's tests: the identifiers in app.json and the regeneration request's bytes and gates.
 *
 *   node test/run.js
 */
const assert = require('assert');
const path = require('path');
const Module = require('module');
// app/kit/* is the collection's kit (vendor/idrive7-apps/kit/runtime), linked in by tools/setup.js for the car
const KIT = path.join(__dirname, '..', '..', 'vendor', 'idrive7-apps', 'kit', 'runtime');
const resolve0 = Module._resolveFilename;
Module._resolveFilename = function (req, parent) {
    const args = Array.prototype.slice.call(arguments);
    if (req.indexOf('./kit/') === 0) args[0] = path.join(KIT, req.slice(6));
    return resolve0.apply(this, args);
};
const spec = require(path.join(__dirname, '..', 'app', 'app.json'));
const { RegenRequest } = require(path.join(__dirname, '..', 'app', 'regen-request'));

let failed = 0, passed = 0;
const pending = [];
function test(name, fn) {
    const ok = () => { passed++; console.log('  ok  ' + name); };
    const bad = (e) => { failed++; console.log('  FAIL ' + name + '\n       ' + (e.stack || e).toString().split('\n').slice(0, 3).join('\n       ')); };
    try { const r = fn(); if (r && r.then) pending.push(r.then(ok, bad)); else ok(); } catch (e) { bad(e); }
}

const cfg = spec.config.dpf;
/** A candidate's value from its data bytes (after 62 <DID>), as kit/dids.js computes it; null when not plausible. */
function value(c, data) {
    let raw = 0;
    for (let i = 0; i < (c.bytes || 1); i++) raw = raw * 256 + data[(c.at || 0) + i];
    const v = raw * (c.factor == null ? 1 : c.factor) + (c.offset || 0);
    return (c.min != null && v < c.min) || (c.max != null && v > c.max) ? null : v;
}
const pick = (k, fam) => cfg[k].filter((c) => !c.dde || c.dde.indexOf(fam) >= 0);

console.log('identifiers');
test('every candidate has a 4-digit DID and a byte count', () => {
    Object.keys(cfg).filter((k) => Array.isArray(cfg[k]) && typeof cfg[k][0] === 'object').forEach((k) => cfg[k].forEach((c) => {
        assert.ok(/^[0-9A-F]{4}$/.test(c.did), k + ' ' + c.did);
        assert.ok([1, 2, 4].indexOf(c.bytes) >= 0, k);
    }));
});
test('every value the pages show is in app.json', () => {
    const src = require('fs').readFileSync(path.join(__dirname, '..', 'app', 'main.js'), 'utf8');
    const names = src.slice(src.indexOf('const NAMES = {'), src.indexOf('const ALL ='));
    (names.match(/(\w+): '/g) || []).map((m) => m.slice(0, -3)).forEach((k) => assert.ok(cfg[k], k + ' has no identifier'));
});
test('the engine unit families: DDE 8.3 and DDE 7 layouts', () => {
    assert.ok(cfg.families.d83.indexOf('0F267C') >= 0 && cfg.families.d7x.indexOf('0F1F80') >= 0);
    assert.strictEqual(pick('egrHp', 'd83')[0].did, '4D8C');
    assert.strictEqual(pick('egrHp', 'd7x')[0].did, '4C97');
    assert.strictEqual(pick('pid8b', 'd7x').length, 0);         // DDE 7 has no 53xx status
    // DDE 8.3 injectors: the learned FBC I parts by cylinder number first (5591), the live FBC output in firing order after
    assert.deepStrictEqual(pick('inj1', 'd83').map((c) => c.did + (c.order || '')), ['5591cyl', '5570']);
    assert.strictEqual(pick('inj6', 'd83')[0].did, '5596');
});
test('scalings: load %, exhaust, EGR, injectors, AdBlue', () => {
    const near = (a, b, e) => assert.ok(Math.abs(a - b) < (e || 0.05), a + ' vs ' + b);
    near(value(cfg.loadPct[0], [0x7F, 0xFF]), 0, 0.2);                 // 0 % after a regeneration
    near(value(cfg.loadPct[0], [0x80, 0xFE]), 100, 0.3);               // 32767 + 255 = 100 %
    near(value(cfg.tDpf[1], [0x4B, 0x00]), 19200 * 0.03128099 - 50);    // 44EF: 550.6 deg C
    near(value(pick('egrHp', 'd83')[0], [0x7F, 0xFF]), 0, 0.01);        // 32767 x 0.0122 - 400 = 0 %
    near(value(pick('inj1', 'd83')[0], [0x80, 0x31]), 0.5, 0.01);       // 32817 x 0.01 - 327.67
    near(value(pick('inj1', 'd7x')[0], [0x80, 0x00]), 0.0064, 0.01);    // 32768 x 0.003052 - 100
    near(value(cfg.adLevel[0], [0x30, 0x00]), 12.0, 0.01);              // 12288 x 0.00097656 l
    assert.strictEqual(cfg.adLevel[0].ecu, 11);
    assert.strictEqual(value(cfg.adQual[0], [0xFF]), null);              // FF = no value
});
test('AdBlue range: FFFF (10,000 km, the DDE 8.3 full-tank value Boostline shows) is not out of range', () => {
    const c = spec.config.dpf.adRange[0];
    assert.ok(0xFFFF * c.factor <= c.max, 'FFFF -> ' + 0xFFFF * c.factor + ' > max ' + c.max);
});

test('SCR health (DDE 8.3): efficiency, fault threshold, dosing correction, AdBlue used', () => {
    const v = (k, raw) => raw * cfg[k][0].factor + (cfg[k][0].offset || 0);
    assert.ok(Math.abs(v('scrEta1', 938) - 93.8) < 1e-9, 'efficiency 0.001 -> %');
    assert.strictEqual(v('scrThr1', 188), 60, 'threshold u8 0.01 -1.28 -> %');
    assert.ok(Math.abs(v('scrAdap', 328) - 1.001) < 0.001, 'dosing factor ~1');
    assert.ok(Math.abs(v('adCons', 2048) - 1000) < 0.05, 'AdBlue used, g');
    assert.ok(!cfg.noxIn && !cfg.noxOut, 'the NOx values are gone');
});

test('numbers: a value that rounds to 0 shows 0, not -0', () => {
    const { fmt } = require(path.join(__dirname, '..', 'app', 'id7'));
    assert.strictEqual(fmt(-0.02, 0), '0');
    assert.strictEqual(fmt(-0.004, 2), '0.00');
    assert.strictEqual(fmt(-0.4, 1), '-0.4');
    assert.strictEqual(fmt(-3.6, 0), '-4');
});

test('the AdBlue unit: its level from its own identifier only (SCR04 E439, SCR03 D4D1)', () => {
    const scrOf = (k, fam) => cfg[k].filter((c) => !c.scr || (!!fam && c.scr.indexOf(fam) >= 0));
    assert.strictEqual(cfg.scrFamilies.scr04[0], '0F2940');
    assert.strictEqual(cfg.scrFamilies.scr03[0], '0F22B0');
    assert.deepStrictEqual(scrOf('adLevel', 'scr04').map((c) => c.did), ['E439']);
    assert.deepStrictEqual(scrOf('adLevel', 'scr03').map((c) => c.did), ['D4D1']);
    assert.strictEqual(scrOf('adLevel', null).length, 0);              // unit not known: no blind read
    assert.ok(cfg.adLevel.every((c) => c.ecu === 11 && Array.isArray(c.scr)));
});

console.log('regeneration request');
test('DDE 8.3: 5F B4 + 95 bytes, QFL 4E 20 at 43-44', () => {
    const r = RegenRequest.record('d83');
    assert.strictEqual(r.length, 97);
    assert.deepStrictEqual(r.slice(0, 2), [0x5F, 0xB4]);
    assert.deepStrictEqual([r[45], r[46]], [0x4E, 0x20]);
    assert.strictEqual(r.filter((b) => b).length, 4);
});
test('DDE 7 / 9: 5F B4 04 06 05 + 94 bytes, QFL at 45-46', () => {
    ['d7x', 'd94'].forEach((f) => {
        const r = RegenRequest.record(f);
        assert.strictEqual(r.length, 99);
        assert.deepStrictEqual(r.slice(0, 5), [0x5F, 0xB4, 0x04, 0x06, 0x05]);
        assert.deepStrictEqual([r[47], r[48]], [0x4E, 0x20]);
        assert.strictEqual(r.filter((b) => b).length, 7);
    });
});
test('nothing for an unknown engine unit', () => {
    assert.strictEqual(RegenRequest.record('unknown'), null);
    assert.strictEqual(RegenRequest.record(null), null);
});
test('gates: running, blocked, cold, no answer, unknown unit', () => {
    const rq = new RegenRequest({});
    const ok = { family: 'd83', live: true, running: false, lock: 0, coolant: 85, demo: false };
    assert.strictEqual(rq.blocked(ok), null);
    assert.ok(rq.blocked(Object.assign({}, ok, { running: true })));
    assert.ok(rq.blocked(Object.assign({}, ok, { lock: 1 })));
    assert.ok(rq.blocked(Object.assign({}, ok, { coolant: 60 })));
    assert.ok(rq.blocked(Object.assign({}, ok, { live: false })));
    assert.ok(rq.blocked(Object.assign({}, ok, { family: 'unknown' })));
    assert.strictEqual(rq.blocked(Object.assign({}, ok, { family: null, live: false, demo: true })), null);
});
test('the demo sends nothing; once accepted, no second request for 10 min', () => {
    const rq = new RegenRequest({ signals: null });
    return rq.send('d83', true).then((res) => {
        assert.ok(res.ok && res.demo);
        assert.ok(rq.blocked({ family: 'd83', live: true, running: false, lock: 0, coolant: 85 }));
        assert.strictEqual(rq.diag, null);
    });
});

Promise.all(pending).then(() => {
    console.log('\n' + passed + ' passed, ' + failed + ' failed');
    process.exit(failed ? 1 : 0);
});
