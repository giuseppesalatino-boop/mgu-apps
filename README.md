# mgu-apps

Apps for the BMW iDrive 7 (MGU) head unit by [giuseppesalatino-boop](https://github.com/giuseppesalatino-boop), in one repository: **one MGU Store source lists them all**, and each app installs and updates on its own.

## Tested car

Every app in this collection has been installed from the MGU Store and verified on this car:

| | |
|---|---|
| Model | BMW 520d xDrive Touring, **G31 LCI** (5 Series Touring, facelift) |
| Engine | B47 2.0 diesel with **48 V mild hybrid**, DDE 8.32 (`d83bx7c0`) |
| Drivetrain | xDrive (all-wheel drive, transfer case) |
| Head unit | iDrive 7 (MGU), HMI ID7 |

Other iDrive 7 cars should work, but they have not been tried: other engine units can answer differently (ECU Live Data's petrol side, the DME, is Boostline's and has not been tried on a car), and xDrive Live Data's transfer-case reading has been tried on a G31 xDrive only.

## Apps

| App | Store id | Version | Folder |
|---|---|---|---|
| **True Time** | `true_time` | 1.3.1 | [`true-time/`](true-time) |
| **ECU Live Data** | `boostline` | 1.4.4 | [`ecu-live-data/`](ecu-live-data) |
| **DPF Monitoring** | `dpf_id7` | 1.6.4 | [`dpf-monitoring/`](dpf-monitoring) |
| **xDrive Live Data** | `xdrive_live_data` | 1.1.0 | [`xdrive-live-data/`](xdrive-live-data) |
| **IPTV M3U** | `iptv_m3u` (+ service `iptv-m3u`) | 1.0.0 | [`iptv-m3u/`](iptv-m3u) |

### True Time

Acceleration and braking times, measured from the car's own signals and **corrected for the road's slope** with the DSC's longitudinal acceleration sensor, so a run on a slight rise or descent gives the time it would on level ground.

- Speed runs (0-100, 0-200, 100-200 km/h and others) and distance runs (400 m, 1000 m) with exit speed, braking distance 100-0.
- Results kept on the unit and shown as a QR code to take them to the phone.
- Reads only the car's signals: no engine-unit requests.

Details: [true-time/README.md](true-time/README.md).

### ECU Live Data

Live engine data from the engine unit, read-only, built for BMW diesels (DDE) and based on [Boostline](https://github.com/clucraft/boostline-idrive) (MIT), whose engine code it uses unchanged.

- Tiles with measured and target values: boost, rail pressure, air mass, EGR, exhaust and DPF temperatures, temperatures and pressures, and every other value in the BMW data of the car's DDE or DME.
- CSV logging of the chosen channels, viewable on the unit.
- Road dyno (wheel and crank power and torque) from the car's speed and acceleration signals.
- Status page: engine unit, software, diagnostic index, sample rate.

Details: [ecu-live-data/README.md](ecu-live-data/README.md).

### DPF Monitoring

The diesel particulate filter in the iDrive 7 look, from [sas46's DPF Monitor](https://github.com/sas46/idrive7_dpf_app) (MIT).

- Soot and ash load, differential pressure, exhaust temperatures before and after the filter, distance since the last regeneration.
- Regenerations detected and logged (completed or interrupted, duration, distance, peak heat), with the soot over the last 1,000 km.
- AdBlue and SCR (level, range, dosing, efficiency), EGR and learned injector corrections, on their own pages.
- Notifications on the instrument cluster (with Cluster Render 0.6.9 or later).
- An optional **regeneration request**, off by default (Settings > Experimental), sent only after a double confirmation and the engine unit's own conditions.
- Values the car's engine unit does not have are hidden by themselves.

Details: [dpf-monitoring/README.md](dpf-monitoring/README.md).

### xDrive Live Data

How the xDrive transfer case shares the torque between the front and rear axle, on a see-through car: 3 Series (G20, G21), 4 Series (G22), 5 Series (G30, G31), X3 (G01) or X5 (G05), picked in Settings. Read-only, except for the experimental **xDelete** page (off by default): xDrive off until the ignition is switched off.

- The driveline lights up where the torque flows; front / rear split in %, torque at each axle, engine torque, gear, speed.
- DSC mode (DSC ON / TRACTION / DSC OFF).
- The split from the car's own signal (SOME/IP `BasicDataSet`), or else estimated from the transfer case (LMV, UDS `22 DB32`) against the gearbox output; with neither, no split rather than made-up numbers.

Details: [xdrive-live-data/README.md](xdrive-live-data/README.md).

### IPTV M3U

Live TV on the centre screen, with its own native service and GPU player.

- A built-in list of free-to-air Italian channels, or your own M3U list loaded from the phone (QR code on the screen).
- Favourites, groups, search, XMLTV programme guide, full-screen player with the sound on the car's speakers.
- HLS (MPEG-TS, fMP4/CMAF, AES-128) and MPEG-TS over HTTP; no DRM, no DASH.
- Needs `mgu-render` and `mgu-uplink` from the Store and an internet connection; video only when the car is parked.
- Installing the app also installs its service (`iptv-m3u`); restart the head unit once.

Details (in Italian): [iptv-m3u/README.md](iptv-m3u/README.md).

## Install from the MGU Store

1. In the [MGU Store](https://github.com/robertnisipeanu/mgu-store), on its phone page (the QR code on the car's screen), add the GitHub source:
   ```
   giuseppesalatino-boop/mgu-apps
   ```
   on **Tags** (only the collection's releases) or on the branch **main** (every change).
2. Every app of the collection is listed: install the ones you want. The head unit downloads only the files of the app it builds (its folder and the shared kit) and builds it with the oap-sdk it takes from a BMW app already on the unit. No SDK, no PC, no cable.
3. An app updates when its own files change (on **main**) or when its version goes up in a new release (on **Tags**). The others are left alone.

A new app added to the collection shows up in the same source: nothing to add on the car.

## Languages

All the apps speak English, Italian, German, Spanish, Russian, Korean and Simplified and Traditional Chinese, all in the same package (app.json `"i18n": true`). They follow the iDrive's display language by themselves; **Settings > Language** picks another one (or *Automatic (iDrive)*). The HMI's own texts (the app's title in the menu, the Settings rows, the bar buttons) follow the iDrive's language. A text without a translation stays in English.

The translations are in [`tools/i18n/strings.tsv`](tools/i18n/strings.tsv), one row per English text and a column per language. After changing it:
```
python3 tools/i18n/split.py                                  # writes <app>/app/locales/ and the kit's own catalog
python3 vendor/idrive7-apps/kit/tools/bake_i18n_fonts.py     # only for new letters: the glyph atlases (Pillow, Ubuntu and Noto CJK fonts)
```
and commit what they write. How it works: `vendor/idrive7-apps/kit/tools/i18n_runtime.py`.

## Layout

```
mgu-repo.json         the Store's list of the apps (repo tree layout)
tools/build_unit.py   the Store's build of one app on the head unit (shared by the kit's apps)
tools/i18n/           the apps' translations (strings.tsv) and split.py, which writes them where the build reads them
vendor/idrive7-apps   the MGU app kit: runtime, GPU renderer, emulator, installer (MIT, shared)
vendor/boostline      Boostline's engine code for ECU Live Data (MIT)
patches/              the kit's patch (the emulator on Windows, its diagnostics hook)
true-time/            True Time: app/, tools/ (setup, emu, build-car), test/, README
ecu-live-data/        ECU Live Data: app/, core/, emu/, tools/, test/, README
dpf-monitoring/       DPF Monitoring: app/, tools/ (setup, emu, build-car), test/, README
xdrive-live-data/     xDrive Live Data: app/, art/, tools/ (setup, emu, build-car, image), README
iptv-m3u/             IPTV M3U: apps/iptv_m3u (the app), native/iptv-m3u (its service), native/tvh-player
                      (the player's source), its own kit/ and build, tests/, README
car-pull/             reference copy of the mgu-custom-apps head-unit kit, as found on the car (not used by the Store)
```

Each app is worked on from its own folder: `cd true-time` (or `ecu-live-data`, `dpf-monitoring`, `xdrive-live-data`), then `npm install` (ECU Live Data only), `npm run emu`, `npm test`, `npm run build:car`. IPTV M3U builds with its own kit (`iptv-m3u/kit/tools/build.py`). See each app's README.

**No BMW software in this repository.** BMW's oap-sdk, built car packages (`.mgu`, `dist/`) and BMW's DME data (`bmw-dme-data.json`) are never committed (see `.gitignore`).

## Adding an app

1. Put it in its own folder with its `app/` (the kit's `app.json` and code), as the others.
2. Add an entry to `mgu-repo.json` with the app's id, its `path` (`<folder>/app`) and the same `build` as the others.
3. Add its texts to `tools/i18n/strings.tsv` and run `split.py`.
4. Commit, push and, for the **Tags** channel, tag a new release (`git tag v1.1.0 && git push --tags`).

## Disclaimer

- **Not affiliated with BMW.** This is an independent, non-commercial project. It is not made, endorsed, supported or approved by BMW AG or any of its companies. BMW, iDrive, xDrive and the names of BMW's models and control units are trademarks of BMW AG, used here only to say which cars and head units the software is for. No BMW logo, BMW software, BMW SDK or BMW data is part of this repository.
- **Read-only, with one exception.** The apps only read values the car already provides; they never code or flash a control unit, and they do not unlock or bypass any paid or protected function of the car. The one write is DPF Monitoring's regeneration request: off by default (Settings > Experimental), sent only after the driver confirms it twice, at the driver's own risk.
- **Tested on one car.** "Verified" means verified on the car above. On another model, engine or software level values may be missing or read differently.
- **At your own risk.** The software is provided "as is", without warranty of any kind (see LICENSE). Installing custom apps needs a modified head unit, which may affect the vehicle's warranty, and the values shown are estimates from the car's sensors. Use it only where it is legal and safe: performance runs only on closed courses, never on public roads, and don't operate the screen while driving.
- **IPTV.** The built-in list points to public streams of free-to-air broadcasters, not hosted here; with your own list, use only content you have the rights to.

## Licence

The collection's own code is MIT ([LICENSE](LICENSE)). Each app keeps its own LICENSE in its folder, and third-party parts keep theirs:

| Part | Licence |
|---|---|
| True Time | MIT (giuseppesalatino-boop) |
| xDrive Live Data | MIT (giuseppesalatino-boop); xDelete's `app/xdrive.js` and `app/rescan.js` MIT (cauliflowermossgrape) |
| ECU Live Data | MIT (Boostline contributors, giuseppesalatino-boop) |
| DPF Monitoring | MIT (giuseppesalatino-boop, sas46); `app/cluster_render_client.js` MPL-2.0 (Robert Nisipeanu) |
| IPTV M3U app and kit | MIT (M850i-amn, giuseppesalatino-boop and the kits' authors, see [iptv-m3u/NOTICE.md](iptv-m3u/NOTICE.md)) |
| IPTV M3U service and `tvh-player` (`iptv-m3u/native/`) | GPL-3.0-or-later; FFmpeg LGPL-2.1-or-later |
| `vendor/idrive7-apps` | MIT (cauliflowermossgrape); its GPU renderer and the emulator's draw engine GPL-3.0-or-later |
| `vendor/boostline` | MIT (Boostline contributors) |
| `car-pull/mgu-custom-apps` | GPL-3.0 (its LICENSE files) |

Not affiliated with or endorsed by BMW. All trademarks belong to their owners.
