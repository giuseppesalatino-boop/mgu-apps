# idrive7-apps (vendored)

The runtime, GPU renderer, emulator and installer of
[idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps) by cauliflowermossgrape (MIT, see LICENSE),
shared by every app of this collection (True Time, ECU Live Data, ...). Left out to keep the repository small
(the MGU Store downloads it to the car): the kit's own apps (`apps/`, where each app's `tools/setup.js` links
its `app/` on a PC and the Store's build copies it on the car), its documentation (`docs/`), Doom's sources
(`third_party/`) and the translated diagnostic texts (`kit/localization/diagnostic-full.*.json`), none of which
these apps use.

Updated on 2026-12-11 to upstream 3fed142 (2026-12-10; it was cbfd2d6 of 2026-11-02 before), merged three ways so
this collection's own changes stay: the run-time languages below (`kit/runtime/i18n.js`, `fonts.js`, `display.js`,
`mgu.js` `followLanguage`, `kit/tools/build.py`, `hu-stub.js`) and the emulator's diagnostics hook. The earlier
backports (`impl.background`, `"autostart"`, the new look of 2026-11-30) are upstream's own code now. The patch in
`../../patches/idrive7-apps/` (`emu.js --diag <responder>` answering UDS over TASU in the emulator, `PYTHON` to pick
the Python, the emulator's Language setting) is what this kit holds beyond upstream's `kit/tools`; upstream reaches
the emulator's named pipe on Windows by itself now.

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
