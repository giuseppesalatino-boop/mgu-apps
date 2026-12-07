#!/usr/bin/env python3
"""Bake the glyph atlases of the run-time languages (kit/tools/i18n_runtime.py) into kit/localization/fonts/i18n/.

    python3 kit/tools/bake_i18n_fonts.py [--ubuntu DIR] [--noto FILE]

Run it after the translations change (tools/i18n/split.py in the collection): the atlases hold only the
letters the translations use. Pillow with raqm is needed only here; the atlases are committed, so builds
(and the MGU Store's build on the car) need neither Pillow nor the fonts.

- label, bold, light, num: the English atlases (kit/runtime/fonts) plus the accented letters of Italian,
  German and Spanish, from the Ubuntu font (Ubuntu[wdth,wght].ttf, Ubuntu Font Licence 1.0; Debian/Ubuntu:
  fonts-ubuntu). Every English glyph stays exactly as it is (checked), so English text looks and measures
  the same; their own cacheKey keeps them apart from the English atlases in the renderer.
- cyrillic: Russian, from the same Ubuntu font.
- korean, cjk, cjk-tw: Korean, Simplified and Traditional Chinese, from Noto Sans CJK
  (NotoSansCJK-Regular.ttc, SIL OFL 1.1; Debian/Ubuntu: fonts-noto-cjk): faces KR, SC and TC.
"""
import argparse
import hashlib
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
KIT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
import bake_fonts as baker  # noqa: E402
from i18n_runtime import LANGUAGES, NAMES  # noqa: E402

OUT = os.path.join(KIT, 'localization', 'fonts', 'i18n')
LATIN = ('label', 'bold', 'light', 'num')
NOTO_FACES = {'korean': (1, 'ko', 'Noto Sans CJK KR'), 'cjk': (2, 'zh-CN', 'Noto Sans CJK SC'), 'cjk-tw': (3, 'zh-TW', 'Noto Sans CJK TC')}
GPU_ROWS = 2048                                  # the renderer's budget for one atlas (as the kit's Chinese atlas)


def catalogs():
    """{code: every translated text}: the kit's own (kit/localization/i18n) and every app's (apps' locales)."""
    root = os.path.dirname(os.path.dirname(os.path.dirname(KIT)))     # the collection (vendor/idrive7-apps/kit -> ..)
    files = {code: [os.path.join(KIT, 'localization', 'i18n', code + '.json')] for code in LANGUAGES}
    for d in sorted(os.listdir(root)):
        loc = os.path.join(root, d, 'app', 'locales')
        if os.path.isdir(loc):
            for code in LANGUAGES:
                files[code].append(os.path.join(loc, code + '.json'))
    text = {}
    for code, fs in files.items():
        t = ''
        for f in fs:
            if os.path.exists(f):
                with open(f, encoding='utf-8') as fh:
                    t += ''.join(json.load(fh).values())
        text[code] = t + ''.join(n for c, n in NAMES)
    return text


def key(sizes):
    return hashlib.sha256(json.dumps(sizes, separators=(',', ':')).encode()).hexdigest()[:16]


def write(name, data):
    p = os.path.join(OUT, name + '.json')
    with open(p, 'w', encoding='utf-8', newline='\n') as fh:
        fh.write(json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n')
    s = data['sizes']
    print('%-8s %5d glyphs, sizes %s, %d rows, %d KiB' % (name, max(len(x['glyphs']) for x in s), [x['size'] for x in s],
                                                         max(x['atlasH'] for x in s), os.path.getsize(p) // 1024))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--ubuntu', default='/usr/share/fonts/truetype/ubuntu', help='folder with Ubuntu[wdth,wght].ttf')
    ap.add_argument('--noto', default='/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc')
    a = ap.parse_args()
    from PIL import features, ImageFont
    if not features.check('raqm'):
        raise SystemExit('Pillow has no raqm layout here: the advances would not match the English atlases')
    baker.FONTDIR = a.ubuntu
    text = catalogs()
    os.makedirs(OUT, exist_ok=True)
    every = ''.join(text.values())

    # Latin with accents (it, de, es and the language names): the English atlases plus those letters
    latin = ''.join(sorted(set(text['it'] + text['de'] + text['es'] + 'ÀÁÂÄÈÉÊÌÍÒÓÔÖÙÚÛÜÑÇàáâäèéêìíîòóôöùúûüñçß¿¡ºª«»„“”’') - set(baker.TEXT) - set('\n\r\t')))
    latin = ''.join(c for c in latin if ord(c) < 0x0400)
    for fam in LATIN:
        fname, var, sizes = baker.FAMILIES[fam]
        with open(os.path.join(KIT, 'runtime', 'fonts', fam + '.json'), encoding='utf-8') as fh:
            english = json.load(fh)
        baked = []
        for (size, charset), before in zip(sizes, english['sizes']):
            atlas = baker.bake(fname, var, size, charset + latin if charset == baker.TEXT else charset)
            for code, glyph in before['glyphs'].items():
                if atlas['glyphs'][int(code)] != glyph:
                    raise SystemExit('%s %d: glyph %r differs from the English atlas' % (fam, size, chr(int(code))))
            baked.append(atlas)
        write(fam, {'family': fam, 'source': fname + ' (Ubuntu Font Licence 1.0)', 'cacheKey': key(baked), 'sizes': baked})

    # Russian
    cyr = ''.join(sorted(set(baker.TEXT + text['ru'] + 'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯабвгдеёжзийклмнопрстуфхцчшщъыьэюя«»—') - set('\n\r\t')))
    atlas = baker.bake('Ubuntu[wdth,wght].ttf', (85, 500), 48, cyr)
    write('cyrillic', {'family': 'cyrillic', 'source': 'Ubuntu (Ubuntu Font Licence 1.0)', 'cacheKey': key([atlas]), 'sizes': [atlas]})

    # Korean, Simplified and Traditional Chinese: only the letters the translations use
    for fam, (index, code, source) in NOTO_FACES.items():
        baker.load = lambda _n, _v, size, i=index: ImageFont.truetype(a.noto, size, index=i)
        chars = ''.join(sorted(set(baker.TEXT + text[code] + ('한국어' if fam == 'korean' else '简体中文繁體中文')) - set('\n\r\t✕')))
        for size in (40, 36, 32):
            atlas = baker.bake(os.path.basename(a.noto), None, size, chars)
            if atlas['atlasH'] <= GPU_ROWS:
                break
        if atlas['atlasH'] > GPU_ROWS:
            raise SystemExit(fam + ': atlas exceeds the GPU budget')
        atlas['glyphs'][ord('✕')] = list(atlas['glyphs'][ord('×')])
        with open(a.noto, 'rb') as fh:
            sha = hashlib.sha256(fh.read()).hexdigest()
        write(fam, {'family': fam, 'source': source + ' (SIL OFL 1.1)', 'fontSha256': sha, 'cacheKey': key([atlas]), 'sizes': [atlas]})
    missing = sorted(set(c for c in every if ord(c) > 0x2000 and not ('　' <= c <= '鿿' or '가' <= c <= '퟿' or '＀' <= c <= '￯' or 'ᄀ' <= c <= 'ᇿ' or '㄰' <= c <= '㆏')) - set(baker.TEXT))
    if missing:
        print('symbols outside the atlases (drawn as "?"): ' + ''.join(missing))


if __name__ == '__main__':
    main()
