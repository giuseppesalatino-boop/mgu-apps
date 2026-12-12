// export.js - builds the Pista Cluster app's assets from the preview's own drawing code (index.html globals).
// Run in the preview page: await EXPORT_ALL(). Each asset is POSTed to /asset?name=... (gzip) and lands in
// mgu-apps/pista-cluster/app/assets/. Nothing here runs in the car: the app only reads the files.
//
//   base_<cam><eng><units>.rgba.gz  1920x720 opaque: everything that never changes (frames, dial unlit, labels)
//   lit_<cam><eng>.rgba.gz          dial box, the lit look of the band (ticks, numerals dark): the effect shows it
//                                    up to the needle angle
//   fonts.json + font_<id>.a8.gz    glyph atlases (alpha) for the texts that change
//   sprites.json + spr_<id>.rgba.gz lamps, turn arrows lit, G-meter dot
//   layout_<cam><eng>.json          dial geometry for the shader + the text slots' positions
// cam: a (top 6) / c (driver camera, top 116); eng: p (petrol, 0-8) / d (diesel, 0-6); units: m / i.
(function () {
  const W = 1920, H = 720;
  async function post(name, data) {
    const z = await new Response(new Blob([data]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
    const r = await fetch('/asset?name=' + encodeURIComponent(name), { method: 'POST', body: z });
    if (!r.ok) throw new Error(name + ': ' + r.status);
    return z.byteLength;
  }
  const json = (name, o) => post(name + '.gz', new TextEncoder().encode(JSON.stringify(o)));
  const rgba = (x, y, w, h) => new Uint8Array(g.getImageData(x, y, w, h).data.buffer);
  const clear = () => { g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.shadowBlur = 0; g.clearRect(0, 0, W, H); };

  function setVariant(cam, eng, imp) {
    TOP = cam === 'c' ? 116 : 6; geom(370); S.max = eng === 'd' ? 6 : 8; UNITS.imp = imp;
  }

  // ---- the dial, unlit (rpm 0 look) or lit (the band lit everywhere it can be, ticks and numerals dark)
  function dial(lit) {
    const aRed = angOf(red0());
    let gr = g.createRadialGradient(CX, CY - 60, 40, CX, CY, RB);
    gr.addColorStop(0, '#1d2024'); gr.addColorStop(1, '#08090a');
    dialPath(); g.fillStyle = gr; g.fill();
    g.save(); dialPath(); g.clip();
    ring(R_IN, R_OUT, BA0, BA1); g.fillStyle = '#121417'; g.fill();
    ring(R_IN, R_OUT, aRed, BA1);
    gr = g.createRadialGradient(CX, CY, R_IN, CX, CY, R_OUT);
    gr.addColorStop(0, 'rgba(120,0,0,0.15)'); gr.addColorStop(0.55, 'rgba(200,10,10,0.55)'); gr.addColorStop(1, 'rgba(255,40,30,0.95)');
    g.fillStyle = gr; g.fill();
    if (lit) {
      ring(R_IN, R_OUT, BA0, aRed);
      gr = g.createRadialGradient(CX, CY, R_IN, CX, CY, R_OUT);
      gr.addColorStop(0, '#9da2a8'); gr.addColorStop(0.35, '#d4d7da'); gr.addColorStop(0.8, '#f2f3f4'); gr.addColorStop(1, '#c9ccd0');
      g.fillStyle = gr; g.fill();
    }
    g.restore();
    for (let r = 0; r <= S.max * 1000; r += 250) {
      const a = angOf(r), major = r % 1000 === 0, mid = r % 500 === 0, len = major ? 26 : mid ? 16 : 9, inRed = r >= red0();
      const [x0, y0] = pt(a, R_OUT - len), [x1, y1] = pt(a, R_OUT);
      g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1);
      g.strokeStyle = inRed ? '#ff3b30' : lit ? '#3a3d42' : '#e8e8e8'; g.lineWidth = major ? 5 : mid ? 3.5 : 2; g.stroke();
    }
    { const c = lit ? '#3a3d42' : '#9a9ea4', [x, y] = pt(A0 + 17, R_IN + 30); italic('RPM', x, y - 9, 17, c); italic('x1000', x, y + 11, 13, c); }
    for (let n = 0; n <= S.max; n++) {
      const a = angOf(n * 1000), [x, y] = pt(a, (R_IN + R_OUT) / 2 - 10), inRed = n * 1000 >= red0();
      italic(String(n), x, y, 58, inRed ? '#ff3b30' : lit ? '#2a2d31' : '#f4f4f4');
    }
    if (lit) return;
    { const r = RB - 2, a = Math.asin((YF - CY) / r);
      g.beginPath(); g.arc(CX, CY, r, Math.PI - a, 2 * Math.PI + a); g.strokeStyle = FRAME_COL; g.lineWidth = FRAME_W; g.lineCap = 'round'; g.stroke(); }
    g.save(); dialPath(); g.clip(); g.beginPath(); g.arc(CX, CY, R_IN, rad(BA0), rad(BA1)); g.strokeStyle = '#5b5f66'; g.lineWidth = 2; g.stroke(); g.restore();
    gr = g.createRadialGradient(CX, CY - 80, 20, CX, CY, R_HUB);
    gr.addColorStop(0, '#22262b'); gr.addColorStop(1, '#0b0c0e');
    g.beginPath(); g.arc(CX, CY, R_HUB, 0, Math.PI * 2); g.fillStyle = gr; g.fill(); g.strokeStyle = '#3c4047'; g.lineWidth = 3; g.stroke();
    gr = g.createLinearGradient(CX - 150, 0, CX + 150, 0);
    gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.5, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(CX - 150, CY + 22, 300, 2);
    italic(U.spdU(), CX, CY + 132, 20, '#c9ccd0', 'center', 0.1);
  }

  function gmeterStatic() {
    const { cx, cy, r, max } = GM, k = r / max, R = r / Math.cos(Math.PI / 6);
    g.save();
    g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2);
    const gr = g.createRadialGradient(cx, cy, 0, cx, cy, R); gr.addColorStop(0, 'rgba(34,38,43,0.9)'); gr.addColorStop(1, 'rgba(10,11,13,0)');
    g.fillStyle = gr; g.fill();
    for (const v of [0.5, 1.0, 1.5]) { hexCorners(cx, cy, v * k); g.strokeStyle = v === 1.5 ? FRAME_COL : 'rgba(217,220,224,0.35)'; g.lineWidth = v === 1.5 ? FRAME_W : 2; g.lineCap = 'round'; g.stroke(); }
    g.strokeStyle = 'rgba(217,220,224,0.28)'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(cx - R, cy); g.lineTo(cx + R, cy); g.moveTo(cx, cy - r); g.lineTo(cx, cy + r); g.stroke();
    g.restore();
  }
  function barStatic(x, y, w, h, redLeft) {
    g.fillStyle = '#121416'; g.fillRect(x, y, w, h);
    g.fillStyle = 'rgba(200,30,20,0.55)'; g.fillRect(redLeft ? x : x + w * 0.85, y, w * 0.15, h);
    g.strokeStyle = 'rgba(217,220,224,0.55)'; g.lineWidth = 1.5; g.strokeRect(x, y, w, h);
  }
  function base() {
    clear(); g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
    const left = S.left; S.left = 'gmeter'; zonesBg(); S.left = left;
    dial(false);
    frames();
    gmeterStatic();
    const y = 678, bw = 220;
    stripIcon('fuel', 120, y, 30); barStatic(148, y - 5, bw, 10, true); stripScale(148, y + 9, bw, 4, ['0', '1/2', '1']);
    barStatic(1920 - 148 - bw, y - 5, bw, 10, false);
    stripScale(1920 - 148 - bw, y + 9, bw, 8, [50, 90, 130].map((v) => String(Math.round(U.temp(v)))));
    stripIcon('coolant', 1920 - 120, y, 30);
    turnArrow(-1, false); turnArrow(1, false);
    return rgba(0, 0, W, H);
  }
  // the dial's box: x CX-RB-8 .. CX+RB+8 (the needle's halo), y 0 .. YF
  const dialBox = () => { const x = Math.floor(CX - RB - 8), w = Math.ceil(2 * RB + 16); return [x, 0, w, YF]; };
  function lit() { clear(); dial(true); const [x, y, w, h] = dialBox(); return rgba(x, y, w, h); }

  // ---- fonts: [id, size, skew, chars]
  const FONTS = [
    ['gear', 124, 0.18, '0123456789PRN'], ['gl', 46, 0.18, 'DSM'], ['speed', 76, 0.14, '0123456789'],
    ['mode', 24, 0.2, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ +'], ['mode2', 18, 0.2, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'],
    ['ready', 22, 0.2, 'READY'], ['val', 44, 0.16, '0123456789,-'], ['unit', 20, 0.12, 'l/100kmpgi'],
    ['g', 46, 0.16, '0123456789.'], ['strip', 26, 0.12, '0123456789,+-°CFkmi '], ['clock', 34, 0.12, '0123456789:'],
    ['ampm', 15, 0.1, 'AMP'], ['v34', 34, 0.16, '0123456789,-'],
  ];
  function fonts() {
    const out = {}, cells = [];
    for (const [id, size, skew, chars] of FONTS) {
      g.font = '800 ' + size + 'px Tach';
      const glyphs = {};
      for (const ch of chars) {
        const shown = ch === '0' ? 'O' : ch;
        const adv = g.measureText(shown).width;
        const padL = Math.ceil(size * skew * 0.8) + 4, cw = Math.ceil(adv + 2 * padL + 4), ch_ = Math.ceil(size * 1.4);
        clear(); g.save(); g.translate(padL, ch_ / 2); g.transform(1, 0, -skew, 1, 0, 0);
        g.font = '800 ' + size + 'px Tach'; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillStyle = '#fff'; g.fillText(shown, 0, 0); g.restore();
        const px = rgba(0, 0, cw, ch_), a = new Uint8Array(cw * ch_);
        for (let i = 0; i < a.length; i++) a[i] = px[i * 4 + 3];
        glyphs[ch] = { adv: +adv.toFixed(2), w: cw, h: ch_, ox: -padL, oy: -ch_ / 2, a };
      }
      out[id] = { size, skew, glyphs };
    }
    // pack every font's glyphs into one alpha atlas, rows of 2048
    let x = 0, y = 0, rowH = 0; const AW = 2048;
    for (const id in out) for (const ch in out[id].glyphs) {
      const gl = out[id].glyphs[ch];
      if (x + gl.w > AW) { x = 0; y += rowH; rowH = 0; }
      gl.x = x; gl.y = y; x += gl.w; rowH = Math.max(rowH, gl.h); cells.push(gl);
    }
    const AH = y + rowH, atlas = new Uint8Array(AW * AH);
    for (const gl of cells) { for (let r = 0; r < gl.h; r++) atlas.set(gl.a.subarray(r * gl.w, (r + 1) * gl.w), (gl.y + r) * AW + gl.x); delete gl.a; }
    return { meta: { w: AW, h: AH, fonts: out }, atlas };
  }

  // ---- sprites: drawn alone on a clear canvas, cut with a margin for the glow
  function sprite(box, fn) { clear(); fn(); const [x, y, w, h] = box; return { box, px: rgba(x, y, w, h) }; }
  function sprites() {
    const out = {}, M = 14;
    for (const k in LAMP_DEF) { const [, x, y, sz] = LAMP_DEF[k]; out['lamp_' + k] = sprite([Math.round(x - sz / 2 - M), Math.round(y - sz / 2 - M), sz + 2 * M, sz + 2 * M], () => lampIcon(k, true)); }
    out.lamp_autoh = sprite([1844 - 70, 189 - 26, 140, 52], () => {
      g.save(); g.font = '700 30px "Barlow Condensed"'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillStyle = LGRN; g.shadowColor = LGRN; g.shadowBlur = 10; g.fillText('AUTO H', 1844, 189); g.restore(); });
    const s = TURN.s;
    out.turn_l = sprite([TURN.x - 20, TURN.y - s - 20, Math.ceil(s * 1.75) + 40, 2 * s + 40], () => turnArrow(-1, true));
    out.turn_r = sprite([1920 - TURN.x - Math.ceil(s * 1.75) - 20, TURN.y - s - 20, Math.ceil(s * 1.75) + 40, 2 * s + 40], () => turnArrow(1, true));
    out.gdot = sprite([GM.cx - 40, GM.cy - 40, 80, 80], () => {       // centred on the G-meter's middle; moved with x/y
      g.save(); g.shadowColor = 'rgba(255,30,20,0.95)'; g.shadowBlur = 26;
      g.beginPath(); g.arc(GM.cx, GM.cy, 15, 0, Math.PI * 2); g.fillStyle = 'rgba(255,40,30,0.45)'; g.fill();
      g.shadowBlur = 10; g.beginPath(); g.arc(GM.cx, GM.cy, 9, 0, Math.PI * 2); g.fillStyle = '#ff2a1f'; g.fill(); g.restore(); });
    return out;
  }

  // ---- BC pages: what never changes on each page (labels, symbols, empty bars, scales, units), one texture each;
  // the values are text layers, the bars' fill a shader (bar_fs.js). Box PAGE_BOX, a multiple of 4 px.
  const PAGE_BOX = [1356, 170, 444, 384];
  const MOTOR = { D: 96, bars: [] };
  function track(x, y, w, h) {
    g.fillStyle = '#121416'; g.fillRect(x, y, w, h);
    g.fillStyle = 'rgba(200,30,20,0.55)'; g.fillRect(x + w * 0.9, y, w * 0.1, h);
    g.strokeStyle = 'rgba(217,220,224,0.55)'; g.lineWidth = 2; g.strokeRect(x, y, w, h);
  }
  function pageCons() {
    const { cx, cy, w } = PT, x = cx - w / 2, D = 72;
    [['ISTANTANEO', cy - D, U.consU()], ['MEDIO', cy, U.consU()], ['AUTONOMIA', cy + D, U.distU()]].forEach(([l, y, u]) => {
      italic(l, x, y + 2, 22, '#c9ccd0', 'left', 0.15);
      italic(u, x + 312, y + 4, 20, '#c9ccd0', 'left', 0.12);
    });
  }
  function pageMotor() {
    const { cx, cy, w } = PT, x = cx - w / 2, bx = x + 64, bw = w - 64 - 128, t = (v) => String(Math.round(v));
    const b = (v) => (Math.abs(v - Math.round(v)) < 0.01 ? String(Math.round(v)) : v.toFixed(1).replace('.', ','));
    const rows = [['oil', U.temp(70), U.temp(130), t, U.tempU()], ['gbx', U.temp(50), U.temp(100), t, U.tempU()],
      UNITS.imp ? ['turbo', 0, U.pres(2), t, 'psi'] : ['turbo', 0, 2, b, 'bar']];
    rows.forEach(([kind, lo, hi, fmt, unit], i) => {
      const yc = cy + (i - 1) * MOTOR.D, by = yc - 10;
      icon(kind, x + 24, by + 7);
      track(bx, by, bw, 14);
      italic(fmt(lo), bx, by + 34, 15, '#8d9197', 'left', 0.12);
      italic(fmt((lo + hi) / 2), bx + bw / 2, by + 34, 15, '#8d9197', 'center', 0.12);
      italic(fmt(hi), bx + bw, by + 34, 15, '#8d9197', 'right', 0.12);
      italic(unit, x + w, by + 11, 16, '#c9ccd0', 'right', 0.12);
    });
  }
  function pageTyres() {
    const { cx, cy } = PT;
    g.save(); g.strokeStyle = 'rgba(217,220,224,0.55)'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(cx, cy - 130); g.lineTo(cx, cy - 46); g.moveTo(cx, cy + 46); g.lineTo(cx, cy + 130);
    g.moveTo(cx - 34, cy); g.lineTo(cx - 140, cy); g.moveTo(cx + 34, cy); g.lineTo(cx + 140, cy); g.stroke();
    g.strokeStyle = '#d9dce0'; g.lineWidth = 2.5;
    g.beginPath(); g.roundRect(cx - 15, cy - 36, 30, 72, 9); g.stroke();
    g.beginPath(); g.moveTo(cx - 11, cy - 14); g.quadraticCurveTo(cx, cy - 20, cx + 11, cy - 14); g.moveTo(cx - 11, cy + 18); g.quadraticCurveTo(cx, cy + 23, cx + 11, cy + 18); g.stroke();
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sy]) => { g.fillStyle = '#8d9197'; g.fillRect(cx + sx * 19 - 3.5, cy + sy * 22 - 8, 7, 16); });
    g.restore();
    const hy = cy - 158, fy = cy + 158, hw = 34 + 10 + textW(U.presU(), 24);
    wheelIcon(cx - hw / 2 + 17, hy, 17);
    italic(U.presU(), cx - hw / 2 + 44, hy + 1, 24, '#d9dce0', 'left', 0.12);
    italic(U.tempU(), cx, fy, 24, '#d9dce0', 'center', 0.12);
  }
  function page(fn) { clear(); fn(); const [x, y, w, h] = PAGE_BOX; return rgba(x, y, w, h); }

  function layout() {
    const [bx, by, bw, bh] = dialBox();
    return {
      dial: { box: [bx, by, bw, bh], cx: CX, cy: CY, rb: RB, rIn: R_IN, rOut: R_OUT, a0: A0, sweep: SWEEP, max: S.max, red0: red0(), yf: YF },
      // text anchors (x, y = the text's middle line, as italic()); boxes are the layers that hold them
      hub: { box: [CX - 200, CY - 140, 400, CY + 240 - (CY - 140)], gear: [CX, CY - 62], gearL: [CX - 58, CY - 46], speed: [CX, CY + 80],
        mode: [CX, CY + 166], mode1: [CX, CY + 158], mode2: [CX, CY + 186], ready: [CX, CY + 214] },
      cons: { box: [PT.cx - PT.w / 2 + 190, PT.cy - 72 - 40, 420, 2 * 72 + 80], x: PT.cx - PT.w / 2 + 200, rows: [PT.cy - 72, PT.cy, PT.cy + 72] },
      gval: { box: [GM.cx - 120, GM.cy + GM.r + 20, 240, 60], at: [GM.cx, GM.cy + GM.r + 50] },
      gm: { cx: GM.cx, cy: GM.cy, r: GM.r, max: GM.max },
      // BC pages: texture box; CONSUMI values right-aligned at valX; MOTORE bars [x, y, w, h] and values (right);
      // PNEUMATICI pressure / temperature centres (FL, FR, RL, RR)
      pages: { box: PAGE_BOX,
        cons: { valX: PT.cx - PT.w / 2 + 300, rows: [PT.cy - 72, PT.cy, PT.cy + 72] },
        motor: { bars: [0, 1, 2].map((i) => [PT.cx - PT.w / 2 + 64, PT.cy + (i - 1) * MOTOR.D - 10, PT.w - 64 - 128, 14]),
          valX: PT.cx + PT.w / 2 - 44, vals: [0, 1, 2].map((i) => PT.cy + (i - 1) * MOTOR.D - 2), boostMax: 2 },
        tyres: [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sy]) => { const x = PT.cx + sx * 86, yp = PT.cy + sy * 80 - 21; return [x, yp, yp + 42]; }) },
      bars: { fuel: [148, 673, 220, 10], cool: [1920 - 148 - 220, 673, 220, 10] },
      strip: { y: 678, bw: 220, fuel: [148, 673], cool: [1920 - 148 - 220, 673], range: [400, 678], clock: [960, 678], ext: [1520, 678],
        rangeBox: [392, 650, 230, 56], clockBox: [820, 650, 280, 56], extBox: [1300, 650, 228, 56] },
    };
  }

  window.EXPORT_ALL = async function () {
    const keep = draw; draw = function () {};
    const log = [];
    try {
      for (const cam of ['a', 'c']) for (const eng of ['p', 'd']) {
        for (const imp of [false, true]) {
          setVariant(cam, eng, imp);
          log.push('base_' + cam + eng + (imp ? 'i' : 'm') + ' ' + await post('base_' + cam + eng + (imp ? 'i' : 'm') + '.rgba.gz', base()));
        }
        setVariant(cam, eng, false);
        log.push('lit_' + cam + eng + ' ' + await post('lit_' + cam + eng + '.rgba.gz', lit()));
        log.push('layout ' + await json('layout_' + cam + eng + '.json', layout()));
      }
      for (const imp of [false, true]) {
        setVariant('a', 'p', imp);
        const u = imp ? 'i' : 'm';
        log.push('pages ' + u + ' ' + await post('page_cons_' + u + '.rgba.gz', page(pageCons)) + ' ' +
          await post('page_motor_' + u + '.rgba.gz', page(pageMotor)) + ' ' + await post('page_tyres_' + u + '.rgba.gz', page(pageTyres)));
      }
      setVariant('a', 'p', false);
      const f = fonts();
      log.push('fonts ' + await json('fonts.json', f.meta) + ' atlas ' + await post('font.a8.gz', f.atlas) + ' (' + f.meta.w + 'x' + f.meta.h + ')');
      const sp = sprites(), meta = {};
      for (const k in sp) { meta[k] = sp[k].box; log.push(k + ' ' + await post('spr_' + k + '.rgba.gz', sp[k].px)); }
      await json('sprites.json', meta);
    } finally { draw = keep; setVariant('a', 'p', false); }
    return log.join('\n');
  };
})();
