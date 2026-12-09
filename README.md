# mgu-apps

Apps for the BMW iDrive 7 (MGU) head unit by [giuseppesalatino-boop](https://github.com/giuseppesalatino-boop), in one repository: **one MGU Store source lists them all**, and each app installs and updates on its own.

| App | Folder | What it does |
|---|---|---|
| **True Time** | [`true-time/`](true-time) | Acceleration and braking times, measured and corrected for the road's slope (the DSC's acceleration sensor) |
| **ECU Live Data** | [`ecu-live-data/`](ecu-live-data) | Live engine data from the DDE (diesel) or DME (petrol), CSV logs, road dyno and drag timer, read-only. A fork of [boostline-idrive](https://github.com/clucraft/boostline-idrive) (MIT) |
| **DPF Monitoring** | [`dpf-monitoring/`](dpf-monitoring) | The diesel particulate filter in the iDrive 7 look: soot and ash load, regenerations, differential pressure, exhaust temperatures, AdBlue, EGR and injectors from the DDE; an optional regeneration request (off by default). [sas46's DPF Monitor](https://github.com/sas46/idrive7_dpf_app) (MIT) |
| **Driving Assistant** | [`driving-assistant/`](driving-assistant) | Road signs on the instrument cluster from OpenStreetMap, offline (ID7): the speed limit in the cluster's SLI circle for cars without SLI, and stop, give way, traffic lights, level crossings, roundabouts ahead (with their distance), no overtaking and a wrong-way warning on motorways beside it. Map data: Piemonte. Needs the Store's Cluster renderer |
| **Cockpit+** | [`cockpit-plus/`](cockpit-plus) | The CarPlay / Android Auto map on the instrument cluster (FullView, center or stock), GPU speedometer, BC cards (media, trip, tyres, charging) and an enhanced HUD, read-only. Italian / English edition of [Hyperionism's Cockpit+](https://github.com/Hyperionism/idrive7-cockpit-plus) (GPL-3.0). Works with the Store's Cluster renderer and Maps on cluster, which stay installed: its companion tool `cockpit-fullview` brings the FullView builds of both (GPL / MPL) |
| **Cluster Themes** | [`cluster-themes/apps/cluster_themes`](cluster-themes/apps/cluster_themes) | Redraws the whole instrument cluster in a theme (GT3, M, M view, Vector, Sport, Cruise, Dyno and more), one per drive mode, with calibration themes (grid, map window, warning lights). Needs the Store's cluster-render |
| **HUD Widgets** | [`cluster-themes/apps/idrive_hud_widgets`](cluster-themes/apps/idrive_hud_widgets) | Your own readouts on the windshield HUD: gear, shift lights, boost, temperatures, G-meter, trip figures; ten layouts. Needs the Store's cluster-render |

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

True Time, ECU Live Data and DPF Monitoring speak English, Italian, German, Spanish, Russian, Korean and Simplified and Traditional Chinese, all in the same package (app.json `"i18n": true`). They follow the iDrive's display language by themselves; **Settings > Language** picks another one (or *Automatic (iDrive)*). The HMI's own texts (the app's title in the menu, the Settings rows, the bar buttons) follow the iDrive's language. A text without a translation stays in English.

The translations are in [`tools/i18n/strings.tsv`](tools/i18n/strings.tsv), one row per English text and a column per language. After changing it:
```
python3 tools/i18n/split.py                                  # writes <app>/app/locales/ and the kit's own catalog
python3 vendor/idrive7-apps/kit/tools/bake_i18n_fonts.py     # only for new letters: the glyph atlases (Pillow, Ubuntu and Noto CJK fonts)
```
and commit what they write. How it works: `vendor/idrive7-apps/kit/tools/i18n_runtime.py`.

## Layout

```
mgu-repo.json         the Store's list of the apps (repo tree layout)
tools/build_unit.py   the Store's build of one app on the head unit (shared by every app)
vendor/idrive7-apps   the MGU app kit: runtime, GPU renderer, emulator, installer (MIT, shared)
vendor/boostline      Boostline's engine code for ECU Live Data (MIT)
patches/              the kit's patch (the emulator on Windows, its diagnostics hook)
tools/i18n/           the apps' translations (strings.tsv) and split.py, which writes them where the build reads them
true-time/            True Time: app/, tools/ (setup, emu, build-car), test/, README
ecu-live-data/        ECU Live Data: app/, core/, emu/, tools/, test/, README
dpf-monitoring/       DPF Monitoring: app/, tools/ (setup, emu, build-car), README
driving-assistant/    Driving Assistant: app/ (with osm/, the map data), tools/ (extract-osm, setup, emu, build-car), test/, README
cockpit-plus/         Cockpit+: apps/id7_cockpit_plus, tools/cockpit-fullview (its companion tool, with the FullView builds of cluster-render and waze-on-cluster), native/ (the FullView patch), its own kit in vendor/, test/, bench/, README
cluster-themes/       Cluster Themes and HUD Widgets: apps/, shared/ (their common code), kit/ (their own kit and build), bench/ (the display bench), tools/, docs/ (moved here from cluster-idrive)
```

Each app is worked on from its own folder, as before: `cd true-time` (or `ecu-live-data`, `dpf-monitoring`, `driving-assistant`), then `npm install` (ECU Live Data only), `npm run emu`, `npm test`, `npm run build:car`. See each app's README. Cockpit+ keeps its own build and tests (`cd cockpit-plus`, `npm run build:stub`, `npm test`): see its README.

**No BMW software in this repository.** BMW's oap-sdk, built car packages (`.mgu`, `dist/`) and BMW's DME data (`bmw-dme-data.json`) are never committed (see `.gitignore`).

## Adding an app

1. Put it in its own folder with its `app/` (the kit's `app.json` and code), as the others.
2. Add an entry to `mgu-repo.json` with the app's id, its `path` (`<folder>/app`) and the same `build` as the others.
3. Commit, push and, for the **Tags** channel, tag a new release (`git tag v1.1.0 && git push --tags`).

## Disclaimer

- **Not affiliated with BMW.** This is an independent, non-commercial project. It is not made, endorsed, supported or approved by BMW AG or any of its companies. BMW, iDrive and the names of BMW's models and control units are trademarks of BMW AG, used here only to say which cars and head units the software is for. No BMW logo, BMW software, BMW SDK or BMW data is part of this repository.
- **Read-only, with one exception.** The apps only read values the car already provides; they never code or flash a control unit, and they do not unlock or bypass any paid or protected function of the car. Driving Assistant draws its own signs from OpenStreetMap data: it does not turn on BMW's Speed Limit Info or any other coded function, and its signs can be wrong or missing, so the road's real signs always prevail. The one write is DPF Monitoring's regeneration request: off by default (Settings > Experimental), sent only after the driver confirms it twice, at the driver's own risk.
- **At your own risk.** The software is provided "as is", without warranty of any kind (see LICENSE). Installing custom apps needs a modified head unit, which may affect the vehicle's warranty, and the values shown are estimates from the car's sensors. Use it only where it is legal and safe: performance runs only on closed courses, never on public roads, and don't operate the screen while driving.

## Licence

MIT ([LICENSE](LICENSE)). Each app keeps its own LICENSE in its folder (ECU Live Data keeps Boostline's original copyright); the vendored kit and Boostline keep theirs. Cockpit+ is GPL-3.0-only (`cockpit-plus/LICENSE`), with its kit (MIT) and its other parts under their own licences. Driving Assistant's map data is (c) OpenStreetMap contributors, ODbL 1.0 (`driving-assistant/app/osm/LICENSE`). Not affiliated with or endorsed by BMW. All trademarks belong to their owners.
