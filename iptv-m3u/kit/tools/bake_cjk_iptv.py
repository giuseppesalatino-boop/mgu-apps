#!/usr/bin/env python3
"""IPTV M3U's Korean and Chinese atlases: only the letters its own and the kit's texts use (kit/localization/i18n,
apps/iptv_m3u/locales), so each stays short in the renderer's shared texture. After tools/i18n/split.py:

    python3 iptv-m3u/kit/tools/bake_cjk_iptv.py [NotoSansCJK-Bold.ttc]      (Pillow with raqm; the atlases are committed)

Latin with accents and Cyrillic come as they are from the collection's kit (tools/bake_i18n_fonts.py there).
"""
import hashlib
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
KIT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
import bake_fonts as baker  # noqa: E402
from i18n_runtime import NAMES  # noqa: E402
from PIL import ImageFont  # noqa: E402

NOTO = sys.argv[1] if len(sys.argv) > 1 else '/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc'
OUT = os.path.join(KIT, 'localization', 'fonts', 'i18n')
used = json.load(open(os.path.join(KIT, '..', 'apps', 'iptv_m3u', 'app.json'), encoding='utf-8'))
assert used.get('i18n')
for fam, index, code in (('korean', 1, 'ko'), ('cjk', 2, 'zh-CN'), ('cjk-tw', 3, 'zh-TW')):
    text = ''.join(n for _, n in NAMES)
    for d in (os.path.join(KIT, 'localization', 'i18n'), os.path.join(KIT, '..', 'apps', 'iptv_m3u', 'locales')):
        text += ''.join(json.load(open(os.path.join(d, code + '.json'), encoding='utf-8')).values())
    baker.load = lambda _n, _v, size, i=index: ImageFont.truetype(NOTO, size, index=i)
    chars = ''.join(sorted(set(baker.TEXT + text) - set('\n\r\t✕')))
    atlas = baker.bake(os.path.basename(NOTO), None, 32, chars)
    atlas['glyphs'][ord('✕')] = list(atlas['glyphs'][ord('×')])
    key = hashlib.sha256(json.dumps([atlas], separators=(',', ':')).encode()).hexdigest()[:16]
    with open(os.path.join(OUT, fam + '.json'), 'w', encoding='utf-8', newline='\n') as fh:
        fh.write(json.dumps({'family': fam, 'source': 'Noto Sans CJK (SIL OFL 1.1)', 'cacheKey': key, 'sizes': [atlas]}, ensure_ascii=False, separators=(',', ':')) + '\n')
    print(fam, len(atlas['glyphs']), 'glyphs,', atlas['atlasH'], 'rows')
