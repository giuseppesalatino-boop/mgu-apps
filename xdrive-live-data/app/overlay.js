'use strict';
/**
 * overlay.js - the G31 picture (car_image.js) and what lights up on it.
 *
 * Everything shown is cut from the artwork (tools/make_car_image.py): the base picture, and the lit
 * parts as the generator drew them in the RWD and 4WD pictures:
 *   rear  (whenever the engine drives): rearLit, the rear driveline, wheels and arrow;
 *   front (when the transfer case sends torque forward): frontLit, the same at the front.
 * The arrows are static and there is no text on the picture: the split is in the panel on the left.
 */
const zlib = require('zlib');
const IMG = require('./car_image');

/** Columns of a picture: [[y, [r, g, b, a]], ...] per column. */
function decode(data, w) {
    const b = zlib.inflateSync(Buffer.from(data, 'base64'));
    const cols = [];
    let i = 0;
    for (let x = 0; x < w; x++) {
        const n = b.readUInt16LE(i); i += 2;
        const col = [];
        for (let k = 0; k < n; k++, i += 6) col.push([b.readUInt16LE(i), [b[i + 2], b[i + 3], b[i + 4], b[i + 5]]]);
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
        this.w = IMG.w; this.h = IMG.h;
    }

    _sprite(cv, name) {
        const s = IMG.sprites[name];
        cv.blit(this.G.layer('xd-' + name, s.w, s.h, (c) => drawPicture(c, s.data, s.w)), this.x + s.x, this.y + s.y);
    }

    /** st: { rearOn, frontOn } */
    draw(cv, st) {
        cv.blit(this.G.layer('xd-g31', this.w, this.h, (c) => drawPicture(c, IMG.data, IMG.w)), this.x, this.y);
        [['rear', st.rearOn], ['front', st.frontOn]].forEach(([id, on]) => {
            if (on) this._sprite(cv, id + 'Lit');
        });
    }
}

module.exports = { CarPicture };
