'use strict';
// Local display translation only. Never use this on signal names, IDs or stored settings.
//
// locale.json (kit/tools/build.py) holds either one fixed language ({language, strings}: a package built
// with --language) or, for an app with app.json "i18n", every language it ships
// ({language: 'en', strings: {}, languages: {it: {...}, de: {...}, ...}}): then setLanguage() switches at
// run time (kit/runtime/mgu.js: the iDrive's display language, or the app's Language setting) and the
// next frame draws in it. Untranslated text stays English.
const locale = require('./locale.json');
const LANGS = locale.languages || null;          // run-time languages, or null (fixed package)
let language = locale.language || 'en';
let dict = locale.strings || {};
let localizedValues, cache, folded, phrases, pattern;
const listeners = [];
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function index() {
    localizedValues = new Set(Object.values(dict));
    cache = new Map();
    folded = Object.create(null);
    Object.keys(dict).forEach((key) => { folded[key.toLowerCase()] = dict[key]; });
    phrases = Object.keys(dict).filter((s) => s.length >= 4 && s.indexOf('|') < 0).sort((a, b) => b.length - a.length);
    pattern = phrases.length ? new RegExp('(^|[^A-Za-z0-9_./])(' + phrases.map(escape).join('|') + ')(?=$|[^A-Za-z0-9_./])', 'gi') : null;
}
index();
function getLanguage() { return language; }
/** The languages this package can switch to at run time (English first), or [] for a fixed package. */
function languages() { return LANGS ? ['en'].concat(Object.keys(LANGS)) : []; }
/** Switch to code (run-time packages only); unknown codes fall back to English. Returns whether it changed. */
function setLanguage(code) {
    if (!LANGS) return false;
    const next = code && LANGS[code] ? code : 'en';
    if (next === language) return false;
    language = next;
    dict = next === 'en' ? {} : LANGS[next];
    index();
    listeners.forEach((fn) => { try { fn(language); } catch (e) { /* a listener's own problem */ } });
    return true;
}
function onChange(fn) { listeners.push(fn); }
// Plural forms live in the locale catalogs: "fault|faults<TAB>ошибка|ошибки|ошибок".
// The key is the English text for 1 and for many, exactly as English shows it (both the same
// when English does not change, e.g. "items|items"). Without a row the English form is returned
// and the drawn line goes through t() as before, so catalogs without plural rows (zh-CN) render unchanged.
// The rule picks the form index; Node 8 on the car has no Intl.PluralRules.
const one = (n) => (n === 1 ? 0 : 1);
const PLURAL_RULES = {
    en: one, it: one, de: one, es: one,
    ru: (n) => { // one | few | many
        const mod100 = Math.abs(n) % 100, mod10 = mod100 % 10;
        if (mod100 >= 11 && mod100 <= 14) return 2;
        if (mod10 === 1) return 0;
        return mod10 >= 2 && mod10 <= 4 ? 1 : 2;
    },
    ko: () => 0, 'zh-CN': () => 0, 'zh-TW': () => 0,
};
function plural(n, one1, other, lang) {
    const key = one1 + '|' + other, lng = lang || language;
    const translated = lng !== 'en' && Object.prototype.hasOwnProperty.call(dict, key) && (!lang || lang === language);
    if (!translated) return n === 1 ? one1 : other;
    const forms = dict[key].split('|'), rule = PLURAL_RULES[lng] || PLURAL_RULES.en;
    return forms[Math.min(rule(n), forms.length - 1)];
}
// Spanish: a text found only through a key of another case takes the case the English draws it in:
// "HARDEST STOP" by "Hardest stop" stays uppercase, "Dial" by "dial" starts with a capital, "shifts" in
// a sentence by "Shifts" starts small (unless the translation starts with an acronym such as HUD).
// Other catalogs keep their own case.
function caseLike(word, text) {
    if (language !== 'es' || !text) return text;
    if (/[A-Z]/.test(word) && word === word.toUpperCase()) return text.toUpperCase();
    if (/^[A-Z]/.test(word)) return text.charAt(0).toUpperCase() + text.slice(1);
    if (/^[a-z]/.test(word) && /^.\p{Ll}/u.test(text)) return text.charAt(0).toLowerCase() + text.slice(1);
    return text;
}
function t(value) {
    const s = String(value == null ? '' : value);
    if (language === 'en') return s;
    if (!/[A-Za-z]/.test(s)) return s; // numeric telemetry / already translated labels: hot path
    if (s.trim() === 'rpm') return s; // preserve the physical unit; uppercase RPM headings may translate
    if (cache.has(s)) return cache.get(s);
    const key = s.trim();
    if (localizedValues.has(key)) return s;
    let out;
    if (Object.prototype.hasOwnProperty.call(dict, key)) {
        out = s.slice(0, s.indexOf(key)) + dict[key] + s.slice(s.indexOf(key) + key.length);
    } else if (Object.prototype.hasOwnProperty.call(folded, key.toLowerCase())) {
        out = s.slice(0, s.indexOf(key)) + caseLike(key, folded[key.toLowerCase()]) + s.slice(s.indexOf(key) + key.length);
    } else {
        // Short words need context: "min 70" is a minimum, "12 min" is minutes.
        // Keep numeric battery capacity values/units while removing the English "of".
        out = language === 'ko' ? s.replace(/(\d+(?:\.\d+)?)\s+of\s+(\d+(?:\.\d+)?)\s+Ah\b/gi, '$1 / $2 Ah') :
            (language === 'zh-CN' || language === 'zh-TW') ? s.replace(/\bmin(?=\s+-?\d)/g, '最小').replace(/\bmax(?=\s+-?\d)/g, '最大')
            .replace(/\bAVG(?=\s+[+-]?\d)/g, '平均').replace(/\bACC\b/g, '加速') :
            language === 'ru' ? s.replace(/\bmin(?=\s+-?\d)/g, 'мин.').replace(/\bmax(?=\s+-?\d)/g, 'макс.')
                .replace(/\bAVG(?=\s+[+-]?\d)/g, 'СРЕД.').replace(/\bACC\b/g, 'РАЗГОН') :
            language === 'es' ? s.replace(/\bmin(?=\s+-?\d)/g, 'mín.').replace(/\bmax(?=\s+-?\d)/g, 'máx.')
                .replace(/\bAVG(?=\s+[+-]?\d)/g, 'MED.').replace(/\bACC\b/g, 'ACEL.')
                // "2 of 3" -> "2 de 3"; "5 min ago" (or a number before a translated "min atrás") -> "hace 5 min"
                .replace(/(\d) of (?=[~\d])/g, '$1 de ')
                .replace(/(\d+) ?(s|m|min|h|days|días) (?:ago|atrás)\b/g, (_, n, u) => 'hace ' + n + ' ' + ({ m: 'min', days: 'días' }[u] || u)) : s;
        if (pattern) out = out.replace(pattern, (_, before, word) => before + (dict[word] || caseLike(word, folded[word.toLowerCase()])));
    }
    if (out === s && process.env.I18N_MISS) { try { require('fs').appendFileSync(process.env.I18N_MISS, s + '\n'); } catch (e) { /* debug only */ } }
    if (cache.size >= 2048) cache.clear();
    cache.set(s, out);
    return out;
}
// (dict is replaced by setLanguage: read it through the getter)
module.exports = { t, plural, PLURAL_RULES, getLanguage, languages, setLanguage, onChange };
Object.defineProperty(module.exports, 'dict', { enumerable: true, get: () => dict });
