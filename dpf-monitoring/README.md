# DPF Monitoring

The diesel particulate filter of a BMW diesel on the iDrive 7 (MGU) head unit, in the look of BMW's own screens: soot and ash load, regenerations (live, interrupted, history), differential pressure and exhaust temperatures, read from the diesel engine unit (DDE) with UDS `0x22` ReadDataByIdentifier only. Nothing is ever written to the car.

- **Overview:** soot load and exhaust temperature as bars, a drawing of the filter with soot, ash, heat and the pressure difference, and the status (filter OK / regeneration due / running).
- **Live data:** soot, pressure difference and both exhaust temperatures with their last 5 minutes; every other value as a list, with the raw replies on request.
- **History:** the regenerations the app has watched and the intervals from the engine unit's memory.
- **Regeneration** (off by default; Settings > Experimental): the coolant and exhaust temperatures, the distance since the last regeneration and the lock status, against reference values. Information only: its button is a placeholder, and no regeneration is ever requested.

- **Background monitoring** (Settings > Background monitoring, **off by default**): with the app's screens closed it keeps reading the engine unit, so regenerations are seen, timed and logged (and shown on the instrument cluster) without opening the app. *Background: read every* sets its pace (2, 5, 10 (default), 30 or 60 s); with the app on screen, *Read the engine unit every* applies (1 to 10 s, default 2 s). Off, the app still starts with the car but reads nothing until it is opened. Both settings are this collection's.
- **Instrument cluster notifications** (needs Cluster Render 0.6.9 or later on the car; on by default when it is there): regeneration requested, running and completed, as a temporary bar, a bar and a persistent icon, or a persistent bar, with a duration and a test notification.

**1.2.0 is [sas46's DPF Monitor](https://github.com/sas46/idrive7_dpf_app) 0.1.16** (MIT), with this collection's icon, id and name. Over 1.1.1 it brings:
- both observed encodings of `44BB`: 1 and 6 = *Regeneration requested*, 2 and 4 = *Regeneration running*, 0 = idle; any other value is shown as *Regeneration status unknown* with the value (1.1.1 counted it as running). Live data shows the state in words, the raw value in Raw view;
- background monitoring and cluster notifications (above); the app starts with the car (`autostart`);
- a sleeping or silent engine unit gets a single probe, then reads slow down to 10, 20 and 60 s, and resume when it answers;
- History shows the distance between regenerations and skips missing or out-of-order readings;
- an experimental two-step Force regen preview on the Regeneration page: it sends nothing to the engine unit;
- the collection's new look (labels in normal case, the chosen tab and buttons lit from below).

Not yet validated in a car by sas46 (0.1.16). The collection's kit (`vendor/idrive7-apps`) has the background start and `autostart` backported for it (see its VENDORED.md).

The identifiers are in `app/app.json` (`config.dpf`), from the public SGBD reference of the G-series DDE 8.3 (B37 / B47 / B57).

## Install

From the MGU Store: add the source **`giuseppesalatino-boop/mgu-apps`** and install **DPF Monitoring** (see the [collection's README](../README.md)).

From a PC, with BMW's SDK in the collection's `vendor/idrive7-apps/oap-sdk/`: `npm run build:car` writes `dist/dpf_id7@<version>.mgu` (it contains BMW's SDK: for your own car only, never publish it), then install it with the kit's installer in `vendor/idrive7-apps/deploy`.

## Emulator

From this folder: `npm run emu`, then open http://localhost:8077. Without a DDE to answer, the app shows its demo values.

## Disclaimer

- **Not affiliated with BMW.** This is an independent, non-commercial project. It is not made, endorsed, supported or approved by BMW AG or any of its companies. BMW, iDrive and the names of BMW's models and control units are trademarks of BMW AG, used here only to say which cars and head units the software is for. No BMW logo, BMW software, BMW SDK or BMW data is part of this repository.
- **Read-only.** The apps only read values the car already provides; they never write to, code or flash a control unit, and they do not unlock or bypass any paid or protected function of the car.
- **At your own risk.** The software is provided "as is", without warranty of any kind (see LICENSE). Installing custom apps needs a modified head unit, which may affect the vehicle's warranty, and the values shown are estimates from the car's sensors. Use it only where it is legal and safe: performance runs only on closed courses, never on public roads, and don't operate the screen while driving.

## Licence

MIT ([LICENSE](LICENSE)). The app is [sas46's DPF Monitor](https://github.com/sas46/idrive7_dpf_app) (MIT, © sas46), grown from 2bhacker9's original DPF prototype ([idrive7-apps issue #88](https://github.com/cauliflowermossgrape/idrive7-apps/issues/88)); both copyright notices are in [LICENSE](LICENSE). `app/cluster_render_client.js` is Robert Nisipeanu's Cluster Render client, unmodified, under MPL-2.0 ([app/LICENSE](app/LICENSE)). Built on [idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps) by cauliflowermossgrape (MIT). Not affiliated with or endorsed by BMW.
