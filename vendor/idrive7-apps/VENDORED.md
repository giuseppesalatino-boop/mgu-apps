# idrive7-apps (vendored)

The runtime, GPU renderer, emulator and installer of
[idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps) by cauliflowermossgrape (MIT, see LICENSE),
shared by every app of this collection (True Time, ECU Live Data, ...). Left out to keep the repository small
(the MGU Store downloads it to the car): the kit's own apps (`apps/`, where each app's `tools/setup.js` links
its `app/` on a PC and the Store's build copies it on the car), its documentation (`docs/`), Doom's sources
(`third_party/`) and the translated diagnostic texts (`kit/localization/diagnostic-full.*.json`), none of which
these apps use. The patch in `../../patches/idrive7-apps/` (the emulator on Windows and its diagnostics hook)
is applied.

Backported from a newer idrive7-apps kit (as shipped with sas46's DPF Monitor 0.1.16) for DPF Monitoring 1.2.0:
`impl.background` in `kit/runtime/mgu.js` (started before the screens, `ctx.background` for `impl.start`, the only
thing run when the platform starts the app without screens) and app.json `"autostart"` in `kit/tools/build.py`
(`mguAppStartType: autostart`). Apps without them build and run as before.

Backported from idrive7-apps of 2026-11-30 (da1207c, c20d65f, 6d175d6) for the collection's new look: tabs, page
buttons, status labels and badges in normal case (`nameCase`), the chosen tab and a primary button lit from below,
buttons with 6 px corners, a pressed button lit with a ring spreading from it (`display.js`, `_press`). The rest of
the newer kit (segments, chips, glyphs) is not taken.

Added for this collection (not in upstream idrive7-apps): run-time languages for an app with app.json `"i18n": true`
(True Time, ECU Live Data, DPF Monitoring). One package holds English, Italian, German, Spanish, Russian, Korean and
Simplified / Traditional Chinese, because the MGU Store builds every app on the car in English. `kit/tools/i18n_runtime.py`
(called by `kit/tools/build.py`) adds the Language setting and the HMI context interfaces, writes every language into
`kit/locale.json` (`kit/localization/i18n/<code>.json` under the app's `locales/<code>.json`) and the HMI's string bundles
per HMI language, and ships the atlases of `kit/localization/fonts/i18n` (`kit/tools/bake_i18n_fonts.py`: Latin with
accents keeping every English glyph, Cyrillic, Korean, Chinese). At run time `kit/runtime/mgu.js` follows the iDrive's
display language (HMIContext `currentDisplayLanguage`, as the MGU Store reads it) unless the setting names one,
`kit/runtime/i18n.js` switches (`setLanguage`), `kit/runtime/fonts.js` routes Korean and Traditional Chinese text to their
atlases and `kit/runtime/display.js` draws again; the emulator (`kit/tools/hu-stub.js`) takes the setting, else
`MGU_EMU_LANG`. `I18N_MISS=<file>` appends every drawn text left in English to that file (finding untranslated texts).
Apps without `"i18n"` build and run as before.
