"""Run-time languages for an app with app.json "i18n": true (added for True Time, ECU Live Data, DPF Monitoring;
not part of upstream idrive7-apps, see VENDORED.md).

The kit's own --language packages hold one language each: fine for a manual install, but the MGU Store builds
every app on the head unit in English. An "i18n" app instead ships every language below in one package and
picks one at run time (kit/runtime/mgu.js): the iDrive's display language, unless its Language setting names
one. What build.py does for it:

- i18n_spec: adds the Language setting (first in Settings) and the HMI context interfaces the display
  language is read from (optional: a unit without them installs the app, and the setting decides);
- i18n_catalogs: {code: {English: translation}}, the kit's own texts (kit/localization/i18n/<code>.json)
  under the app's (apps/<id>/locales/<code>.json), into kit/locale.json "languages";
- i18n_fonts: the glyph atlases those languages need (kit/localization/fonts/i18n): Latin with accents
  (Italian, German, Spanish: the English atlases plus their letters, every English glyph unchanged, their
  own cacheKey), Cyrillic, Korean, Simplified and Traditional Chinese (kit/tools/bake_i18n_fonts.py);
- rhmi_strings: the HMI's own texts (app title, Settings rows, bar buttons) for each HMI language, so the
  iDrive shows them in its language whatever the app's setting.
"""
import copy
import json
import os
import re
import shutil

LANGUAGES = ['it', 'de', 'es', 'ru', 'ko', 'zh-CN', 'zh-TW']
NAMES = [('auto', 'Automatic (iDrive)'), ('en', 'English'), ('it', 'Italiano'), ('de', 'Deutsch'), ('es', 'Español'),
         ('ru', 'Русский'), ('ko', '한국어'), ('zh-CN', '简体中文'), ('zh-TW', '繁體中文')]
# build.py's LANGS (the HMI's string bundles) -> the app's languages; the others stay English
HMI = {'it_IT': 'it', 'de_DE': 'de', 'es_ES': 'es', 'ru_RU': 'ru', 'ko_KR': 'ko', 'zh_CN': 'zh-CN', 'zh_TW': 'zh-TW'}
CONTEXTS = {
    'de.bmw.infotainment.hmi.hmicontext.HMIContext': 'HMI_CID',
    'de.bmw.infotainment.hmi.hmicontext2.HMIContext2': '1',
}


def i18n_spec(spec):
    s = copy.deepcopy(spec)
    settings = [x for x in s.get('settings', []) if x.get('key') != 'language']
    settings.insert(0, {'key': 'language', 'label': 'Language', 'type': 'choice', 'default': 'auto', 'options': [list(n) for n in NAMES]})
    s['settings'] = settings
    signals = s.setdefault('signals', {})
    for iface, inst in CONTEXTS.items():
        signals.setdefault(iface, {'_optional': "the iDrive's display language (the app's Language setting decides)",
                                   '_instances': inst, 'currentDisplayLanguage': 'rs'})
    return s


def i18n_catalogs(kit, app_dir):
    out = {}
    for code in LANGUAGES:
        words = {}
        for f in (os.path.join(kit, 'localization', 'i18n', code + '.json'), os.path.join(app_dir, 'locales', code + '.json')):
            if os.path.exists(f):
                with open(f, encoding='utf-8') as fh:
                    words.update(json.load(fh))
        out[code] = words
    return out


def i18n_fonts(kit, fonts_out):
    src = os.path.join(kit, 'localization', 'fonts', 'i18n')
    for name in sorted(os.listdir(src)):
        if name.endswith(('.json', '.txt')):
            shutil.copy(os.path.join(src, name), os.path.join(fonts_out, name))


def translate(text, words):
    """kit/runtime/i18n.js t() for the HMI's strings: the whole text, else its known phrases."""
    if not words or not isinstance(text, str) or not re.search('[A-Za-z]', text):
        return text
    key = text.strip()
    if key in words:
        return text.replace(key, words[key], 1)
    folded = {k.lower(): v for k, v in words.items()}
    if key.lower() in folded:
        return text.replace(key, folded[key.lower()], 1)
    phrases = sorted((k for k in words if len(k) >= 4 and '|' not in k), key=len, reverse=True)
    if not phrases:
        return text
    pattern = re.compile('(^|[^A-Za-z0-9_./])(' + '|'.join(re.escape(p) for p in phrases) + ')(?=$|[^A-Za-z0-9_./])', re.I)
    return pattern.sub(lambda m: m.group(1) + (words.get(m.group(2)) or folded[m.group(2).lower()]), text)


def rhmi_strings(strings, hmi_lang, cats):
    code = HMI.get(hmi_lang)
    if cats is None or code is None:
        return strings
    words = cats.get(code) or {}
    return {k: translate(v, words) for k, v in strings.items()}
