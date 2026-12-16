'use strict';
/**
 * demo.js - a made-up DPF for the PC preview, the emulator and a bench unit (nothing answers UDS there).
 *
 * Driving at ~100 km/h: soot builds up, at the threshold the engine unit asks for a regeneration,
 * the exhaust heats up to ~620 deg C, the soot burns off, and "distance since regeneration" starts
 * again from 0. Sped up so a whole cycle takes about two minutes.
 */
const SPEED_KMS = 100 / 3600 * 6;     // km per second, 6x real time
const SOOT_PER_KM = 0.22;             // g per km (sped up as well)

class DemoDpf {
    constructor(threshold) {
        this.thr = threshold || 24;
        this.t = Date.now();
        this.soot = this.thr * 0.62;
        this.km = 168;                // since the last regeneration
        this.fuel = 9.4;              // l since the last regeneration
        this.odo = 48210;             // km
        this.regen = 0;               // s into the running regeneration, 0 = none
        this.tExh = 290;
        this.hist = [this.odo - this.km, this.odo - this.km - 402, this.odo - this.km - 811, this.odo - this.km - 1168, this.odo - this.km - 1603];
    }

    /** Advance to now and return the values as the engine unit would (in real units). */
    sample() {
        const now = Date.now(), dt = Math.min(2, (now - this.t) / 1000);
        this.t = now;
        const dkm = SPEED_KMS * dt;
        this.km += dkm; this.odo += dkm; this.fuel += dkm * 0.055;
        if (!this.regen && this.soot >= this.thr) this.regen = 0.001;
        let target = 280 + 40 * Math.sin(now / 9000);
        if (this.regen) {
            this.regen += dt;
            target = 625;
            if (this.tExh > 540) this.soot = Math.max(0.6, this.soot - dt * 0.55);
            if (this.regen > 70 || this.soot <= 0.6) {
                this.regen = 0;
                this.hist.unshift(this.odo); this.hist.length = 5;
                this.km = 0; this.fuel = 0;
            }
        } else {
            this.soot += dkm * SOOT_PER_KM * (0.8 + 0.4 * Math.random());
        }
        this.tExh += (target - this.tExh) * Math.min(1, dt * 0.12);
        const noise = (a) => (Math.random() - 0.5) * a;
        return {
            coolant: 88 + noise(2),
            soot: this.soot,
            sootSim: this.soot * 1.06 + 0.3,
            ash: 41.7,
            distSince: this.km,
            avgInterval: 412,
            fuelSince: this.fuel,
            regenReq: this.regen ? 4 : this.soot >= this.thr * 0.96 ? 1 : 0,
            interrupted: 0,
            lock: 0,
            // the engine unit's own flags and averages
            opMode: this.regen ? 3 : 1,
            pid8b: this.regen ? 3 : 0,
            loadPct: this.soot / this.thr * 100,
            avgStart: this.thr + 0.3,
            avgEnd: 1.9,
            regens: 287 + this.hist.filter((h) => h > 48210).length,
            sootMeas: this.soot * 1.04 + noise(0.4),
            lifeKm: 146240,
            // AdBlue / SCR
            adRange: 5900 - this.odo % 300,
            adLevel: 11.8 - (this.odo % 300) / 300 * 0.3,
            adMass: 12860,
            adQual: 32.5,
            scrEta1: 93.8, scrEta2: 97.1, scrEta3: 88.4,
            scrThr1: 60, scrThr2: 72, scrThr3: 55,
            scrAdap: 1.04,
            adCons: (this.odo % 300) * 1.15,
            scrReady: 1, scrErr: 0,
            adTankT: 14 + noise(1),
            scrT: this.regen ? 420 : 290 + noise(10),
            tScr: this.regen ? 445 : 305 + noise(10),
            scrEff: 96.4,
            // the engine: the EGR valves close while the filter regenerates
            egrHp: this.regen ? 0 : 34 + noise(6),
            egrHpSet: this.regen ? 0 : 35,
            egrLp: this.regen ? 0 : 12 + noise(3),
            egrLpSet: this.regen ? 0 : 12,
            egrRate: this.regen ? 0 : 18 + noise(3),
            air: 412 + noise(20),
            airSet: 430,
            fuel: this.regen ? 24 + noise(3) : 18.5 + noise(2.5),
            fuelSet: this.regen ? 24 : 18.5,
            rail: 1180 + noise(150),
            railSet: 1200,
            boost: 2450 + noise(200),
            boostSet: 2480,
            ambient: 1013,
            inj1: 0.42, inj2: -0.31, inj3: 1.18, inj4: -0.57,
            dp: 18 + this.soot * 1.4 + noise(3),
            tDpf: this.tExh + noise(4),
            tOxi: this.tExh * (this.regen ? 0.93 : 1.05) + noise(4),
            flowRes: 0.02 + this.soot * 0.0012,
            timeSince: this.km / 100 * 3600,
            history: this.hist.slice(),
        };
    }
}

module.exports = { DemoDpf };
