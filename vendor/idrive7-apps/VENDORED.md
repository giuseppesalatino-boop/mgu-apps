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
