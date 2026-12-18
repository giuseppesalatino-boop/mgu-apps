#!/usr/bin/env python3
"""split.py - writes the translation catalogs the build reads, from tools/i18n/strings.tsv.

    python3 tools/i18n/split.py          (then commit the .json files it writes)

strings.tsv: one row per English text, a column per language (it de es ru ko zh-CN zh-TW) and a scope:
  kit   the kit's own texts and the settings the apps share -> vendor/idrive7-apps/kit/localization/i18n/<code>.json
  iptv_m3u  IPTV M3U's only (its own kit, iptv-m3u/kit, gets the kit's texts too)
  (empty) an app's text -> <app>/app/locales/<code>.json of every app whose code or app.json holds it

How it works on the car: vendor/idrive7-apps/kit/tools/i18n_runtime.py. A key is matched as kit/runtime/i18n.js
t() matches it: the whole drawn text, else (4 characters or more) as a phrase inside it. An empty cell leaves
that text in English.
"""
import json
import os
import re

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
KIT_OUT = os.path.join(ROOT, 'vendor', 'idrive7-apps', 'kit', 'localization', 'i18n')
KIT_OUTS = [KIT_OUT, os.path.join(ROOT, 'iptv-m3u', 'kit', 'localization', 'i18n')]   # IPTV M3U's kit: with video
OWN = {'iptv-m3u/apps/iptv_m3u': 'iptv_m3u'}     # apps whose texts have a scope of their own
APPS = {'true-time/app': 'True Time', 'ecu-live-data/app': 'ECU Live Data', 'dpf-monitoring/app': 'DPF Monitoring',
        'xdrive-live-data/app': 'xDrive Live Data', 'iptv-m3u/apps/iptv_m3u': 'IPTV M3U'}


def source(app):
    """The app's texts as they are drawn: its JavaScript (quotes unescaped) and app.json."""
    d = os.path.join(ROOT, app)
    out = []
    for f in sorted(os.listdir(d)):
        if f.endswith(('.js', '.json')):
            with open(os.path.join(d, f), encoding='utf-8') as fh:
                out.append(re.sub(r"\\(['\"`])", r'\1', fh.read()))
    return '\n'.join(out)


def main():
    with open(os.path.join(HERE, 'strings.tsv'), encoding='utf-8') as fh:
        lines = fh.read().rstrip('\n').split('\n')
    head = lines[0].split('\t')
    codes = head[1:head.index('scope')]
    rows = [dict(zip(head, ln.split('\t'))) for ln in lines[1:] if ln.strip()]
    for r in rows:
        if len(r) != len(head):
            raise SystemExit('strings.tsv: wrong number of columns for ' + repr(r.get('en')))
    for d in KIT_OUTS:
        os.makedirs(d, exist_ok=True)
    for code in codes:
        kit = {r['en']: r[code] for r in rows if r['scope'] == 'kit' and r[code]}
        for d in KIT_OUTS:
            with open(os.path.join(d, code + '.json'), 'w', encoding='utf-8', newline='\n') as fh:
                json.dump(kit, fh, ensure_ascii=False, indent=0, sort_keys=True)
                fh.write('\n')
    unused = [r['en'] for r in rows if r['scope'] != 'kit']
    for app, title in APPS.items():
        text = source(app)
        mine = [r for r in rows if r['scope'] == OWN.get(app, '') and r['en'] in text]
        unused = [u for u in unused if u not in text]
        out = os.path.join(ROOT, app, 'locales')
        os.makedirs(out, exist_ok=True)
        for code in codes:
            with open(os.path.join(out, code + '.json'), 'w', encoding='utf-8', newline='\n') as fh:
                json.dump({r['en']: r[code] for r in mine if r[code]}, fh, ensure_ascii=False, indent=0, sort_keys=True)
                fh.write('\n')
        print('%s: %d texts' % (title, len(mine)))
    if unused:
        print('not in any app (kept in strings.tsv): ' + '; '.join(unused))


if __name__ == '__main__':
    main()
