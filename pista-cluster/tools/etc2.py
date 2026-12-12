"""
etc2.py - turns the exported pictures (app/assets/*.rgba.gz, from tools/preview/export.js) into ETC2 textures the
KOMBI's GPU reads compressed (cluster-render asset formats etc2rgb / etc2rgba), 8x less memory than RGBA:

  base_<cam><eng><units>.rgba.gz -> base_<cam><eng><units>.etc2.gz   1920x720 ETC2 RGB (0.5 byte a pixel, was 4)
  lit_<cam><eng>.rgba.gz         -> lit_<cam><eng>.etc2.gz           ETC2 RGBA (1 byte a pixel), height padded to
                                                                     a multiple of 4; layout dial.tex = its size
  page_<name>_<units>.rgba.gz    -> page_<name>_<units>.etc2.gz      a BC page's fixed parts, ETC2 RGBA

The .rgba.gz inputs are removed. Needs etcpak (pip install etcpak, MIT; input RGBA, output standard ETC2 blocks):
  python tools/etc2.py [assets dir]
"""
import gzip, json, os, sys

import etcpak

W, H = 1920, 720
D = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), '..', 'app', 'assets')


def rd(name):
    with open(os.path.join(D, name), 'rb') as f:
        return gzip.decompress(f.read())


def wr(name, data):
    with open(os.path.join(D, name), 'wb') as f:
        f.write(gzip.compress(bytes(data), 9, mtime=0))
    return len(data)


for cam in 'ac':
    for eng in 'pd':
        v = cam + eng
        for u in 'mi':
            n = wr('base_%s%s.etc2.gz' % (v, u), etcpak.compress_etc2_rgb(rd('base_%s%s.rgba.gz' % (v, u)), W, H))
            os.remove(os.path.join(D, 'base_%s%s.rgba.gz' % (v, u)))
        lay = json.loads(rd('layout_%s.json.gz' % v))
        bw, bh = lay['dial']['box'][2], lay['dial']['box'][3]
        lit = rd('lit_%s.rgba.gz' % v)
        bw4, bh4 = -(-bw // 4) * 4, -(-bh // 4) * 4
        if (bw4, bh4) != (bw, bh):
            rows = [lit[r * bw * 4:(r + 1) * bw * 4] + bytes((bw4 - bw) * 4) for r in range(bh)]
            lit = b''.join(rows) + bytes(bw4 * 4 * (bh4 - bh))
        nl = wr('lit_%s.etc2.gz' % v, etcpak.compress_etc2_rgba(lit, bw4, bh4))
        os.remove(os.path.join(D, 'lit_%s.rgba.gz' % v))
        lay['dial']['tex'] = [bw4, bh4]
        wr('layout_%s.json.gz' % v, json.dumps(lay).encode())
        print('%s: base %d KB on the GPU, lit %dx%d %d KB' % (v, n // 1024, bw4, bh4, nl // 1024))

lay = json.loads(rd('layout_ap.json.gz'))
pw, ph = lay['pages']['box'][2], lay['pages']['box'][3]
for name in ('cons', 'motor', 'tyres'):
    for u in 'mi':
        f = 'page_%s_%s' % (name, u)
        n = wr(f + '.etc2.gz', etcpak.compress_etc2_rgba(rd(f + '.rgba.gz'), pw, ph))
        os.remove(os.path.join(D, f + '.rgba.gz'))
        print('%s: %dx%d %d KB' % (f, pw, ph, n // 1024))
