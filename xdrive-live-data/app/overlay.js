'use strict';
/**
 * overlay.js - the car's picture and what lights up on it: the G31 (car_image.js) or another model (Settings >
 * Car model: car_<model>.js, the same scene with another body, tools/make_car_models.py).
 *
 * Everything shown is cut from the artwork (tools/make_car_image.py): the base picture, and the lit
 * parts as the generator drew them in the RWD and 4WD pictures:
 *   rear  (whenever the engine drives): rearLit, the rear driveline, wheels and arrow;
 *   front (when the transfer case sends torque forward): frontLit, the same at the front.
 * The arrows are static and there is no text on the picture: the split is in the panel on the left.
 */
const zlib = require('zlib');
const G31 = require('./car_image');

/** The models: [base picture, lit parts], read only when picked. Saloons, Tourings and the coupe have the G31's
 *  driveline and wheels, so they share its lit parts; the SUVs sit on wheels of their own. */
const suv = () => require('./car_lit_suv');
const MODELS = {
    g31: () => [G31, G31.sprites],
    g20: () => [require('./car_g20'), G31.sprites],
    g21: () => [require('./car_g21'), G31.sprites],
    g22: () => [require('./car_g22'), G31.sprites],
    g30: () => [require('./car_g30'), G31.sprites],
    g01: () => [require('./car_g01'), suv()],
    g05: () => [require('./car_g05'), suv()],
};

/** Columns of a picture: [[y, [r, g, b, a]], ...] per column. */
function decode(data, w) {
    const b = zlib.inflateSync(Buffer.from(data, 'base64'));
    const total = (b.length - 2 * w) / 5;
    const cols = [];
    let i = 2 * w;                       // the dy plane; the colour planes follow, 'total' bytes each
    for (let x = 0; x < w; x++) {
        const col = [];
        let y = 0, r = 0, g = 0, bl = 0, a = 0;
        for (let n = b.readUInt16LE(2 * x); n > 0; n--, i++) {
            const dg = b[i + 2 * total];
            y += b[i];
            r = (r + b[i + total] + dg) & 255; g = (g + dg) & 255; bl = (bl + b[i + 3 * total] + dg) & 255; a = (a + b[i + 4 * total]) & 255;
            col.push([y, [r, g, bl, a]]);
        }
        cols.push(col);
    }
    return cols;
}
/** Draw a picture at 0, 0: one gradient per column, at most 64 stops each (the renderer's limit). */
function drawPicture(c, data, w) {
    decode(data, w).forEach((col, x) => {
        for (let i = 0; i < col.length - 1;) {
            const j = Math.min(col.length - 1, i + 63), last = j === col.length - 1;
            const y0 = col[i][0], y1 = col[j][0] + (last ? 1 : 0);
            const part = col.slice(i, j + 1);
            if (y1 > y0 && part.some((s) => s[1][3] > 0)) c.gradientRect(x, y0, 1, y1 - y0, part.map((s) => [(s[0] - y0) / (y1 - y0), s[1]]));
            i = j;
        }
    });
}

class CarPicture {
    /** x, y: the picture's top left on the page; G: kit/gauges (layer cache). */
    constructor(x, y, G) {
        this.x = x; this.y = y; this.G = G;
        this.setModel('g31');
    }

    /** The setting's model (an unknown one: the G31). */
    setModel(id) {
        const m = MODELS[id] ? id : 'g31';
        if (m === this.model) return;
        const [img, lit] = MODELS[m]();
        this.model = m; this.img = img; this.lit = lit;
        this.litKey = lit === G31.sprites ? 'xd-' : 'xd-suv-';
        this.w = img.w; this.h = img.h;
    }

    _sprite(cv, name) {
        const s = this.lit[name];
        cv.blit(this.G.layer(this.litKey + name, s.w, s.h, (c) => drawPicture(c, s.data, s.w)), this.x + s.x, this.y + s.y);
    }

    /** st: { rearOn, frontOn } */
    draw(cv, st) {
        cv.blit(this.G.layer('xd-' + this.model, this.w, this.h, (c) => drawPicture(c, this.img.data, this.img.w)), this.x, this.y);
        [['rear', st.rearOn], ['front', st.frontOn]].forEach(([id, on]) => {
            if (on) this._sprite(cv, id + 'Lit');
        });
    }
}

module.exports = { CarPicture };
