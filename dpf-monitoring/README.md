# DPF Monitoring

The diesel particulate filter of a BMW diesel on the iDrive 7 (MGU) head unit, in the look of BMW's own screens: soot and ash load, regenerations (live, interrupted, history), differential pressure and exhaust temperatures, with the rest of the after-treatment (AdBlue / SCR) and the engine's EGR, air, rail, boost and injector corrections. Everything is read from the diesel engine unit (DDE) and the AdBlue unit with UDS `0x22` ReadDataByIdentifier; the one write is the optional regeneration request (below), off by default.

- **Overview:** soot load and exhaust temperature as bars, a drawing of the filter with soot, ash, heat and the pressure difference, and the status (filter OK / regeneration due / running).
- **Live data:** soot, pressure difference and both exhaust temperatures with their last 5 minutes; the other filter values as a list (the raw replies are on Details).
- **History:** the regenerations the app has watched (soot before and after, duration, distance, peak heat, the distance before it), completed or interrupted, the intervals from the engine unit's memory, and the soot over the last 1,000 km as a sawtooth.
- **AdBlue:** range and level (the AdBlue unit, `0x0B`: SCR04 / SCR03; else approximated from the engine unit's tank value), *AdBlue OK* / *Refill soon* (2,400 km) / *Refill now* (1,000 km), NOx before and after the SCR catalyst and the share removed now (with the catalyst warm), the catalyst's temperatures, the stored average conversion and the AdBlue quality.
- **Engine:** the high- and low-pressure EGR valves (open / closed, opening against target), EGR rate, air mass per stroke, rail pressure and boost against their targets, and the injectors' quantity corrections under their cylinders (B47 1-3-4-2, B57 1-5-3-6-2-4; marked beyond ±1 mg/stroke, meaningful at warm idle).
- **Details:** every value with its identifier, or the reply's bytes / the reason when it has no value; the engine unit's SGBD index and family.
- **Regeneration** (off by default; Settings > Experimental): what a regeneration needs (warm engine, exhaust, lock) and **Request regeneration**: pressed, then pressed again within 10 s, it sends one WriteDataByIdentifier to the engine unit, `2E 5F B4` (the SGBD's CSF service record) with QFL, the fuel since the last regeneration, set to 200 l, as BimmerLink does: the engine unit then counts a regeneration as due and runs it when the driving allows (20-30 min at a steady 60 km/h or more). Not sent while one runs, while the engine unit blocks them (`44C2`), with the coolant under 75 °C, without a live engine unit or for one whose family isn't known; then none for 10 minutes. DDE 8.3: `2E 5F B4` + 95 bytes; DDE 7 / 9: `2E 5F B4 04 06 05` + 94 bytes. **Not yet tried on a car by this collection; at your own risk.**

**How regenerations are told (1.3.0).** Running: the engine unit's own flag, the operating mode's bit 1 (`467E`) or the after-treatment status bit 0 (`5372`, DDE 8.3), trusted alone once it has been seen both at 0 and at 1; until then the flag or the heat before the filter (500 °C for 30 s with the soot at least half way to the regeneration point; under 420 °C for 30 s ends it). Requested: `44BB` not 0 while none runs (so both encodings seen so far work). A pause under 3 minutes goes on as the same regeneration; it is *completed* when the distance since the last one (`44BF`) starts again from 0 (or most of the soot is gone), *interrupted* after 3 minutes of engine running without; heat that burnt no soot isn't logged. The regeneration point is the setting, else the engine unit's own load (`5371`), its average soot at a start (`4B52`), the starts the app has watched, or 24 g. The engine unit's family comes from its SGBD index (`22 F1 50`): DDE 8.3 and DDE 7 have their own layouts for EGR and injectors, DDE 9 and unknown ones are read like DDE 8.3. With the car locked and left nothing is read, so it can sleep.

- **Background monitoring** (Settings > Background monitoring, **off by default**): with the app's screens closed it keeps reading the engine unit, so regenerations are seen, timed and logged (and shown on the instrument cluster) without opening the app. *Background: read every* sets its pace (2, 5, 10 (default), 30 or 60 s); with the app on screen, *Read the engine unit every* applies (1 to 10 s, default 2 s). Off, the app still starts with the car but reads nothing until it is opened. Both settings are this collection's.
- **Instrument cluster notifications** (needs Cluster Render 0.6.9 or later on the car; on by default when it is there): regeneration requested, running and completed, as a temporary bar, a bar and a persistent icon, or a persistent bar, with a duration and a test notification.

**1.6.1** brings back the AdBlue range and the AdBlue unit's level. Since 1.5.0 a value refused twice was hidden and never asked again, so a range or a level refused for a moment (the unit busy or waking) stayed away for good and the level showed the engine unit's estimate instead (litres from its AdBlue mass, often well below the real level). Now hidden values are asked again at every start and every 10 minutes, and come back as soon as they answer; the AdBlue unit's values are never hidden this way. The AdBlue unit (0x0B) is identified first by its SGBD index, as in Hubert Rybak's *Diesel* app, and its level read only from its own identifier: E439 on SCR04, D4D1 on SCR03 (before, both were tried blind). Details shows the AdBlue unit and its index. Tried with a simulated engine unit and AdBlue unit; not yet on a car.

**1.6.0** draws the AdBlue level against the tank: the bar goes from empty to the tank, and the level shows in litres and as a share of the tank. The tank is the most AdBlue seen in it so far (a refill fills it, so the share is right from the first refill on), or as set in Settings > **AdBlue tank** (10-30 l). Before, the bar went to a fixed 25 l. Tried in the emulator; not yet on a car.

**1.5.0** shows only what this car's engine unit has. As soon as the engine unit is known, the app asks for every value a few at a time; one whose every identifier the engine unit refuses as not there (`NRC 31`, `11` or `12`, twice in a row) is no longer shown, nor read, and a page left without any value goes from the tabs (AdBlue on a car without SCR, for instance). The list is kept for this engine unit and starts again when the engine unit or the setting changes; a value that answers again comes back. Settings: **Engine unit** (Auto, from its SGBD index; or DDE 8.x for the G series' B37 / B47 / B57; or DDE 7.x) and **Hide values this car doesn't have** (on; off shows and reads everything again, as before). Tried in the emulator with a test engine unit that lacks AdBlue, the low-pressure EGR valve and the flow resistance; not yet on a car.

**1.4.0** speaks Italian, German, Spanish, Russian, Korean and Chinese (Simplified and Traditional) besides English: it follows the iDrive's language, or Settings > Language (see the collection's README, *Languages*); not yet tried on the car.

**1.3.0** adds the AdBlue, Engine and Details pages, the regeneration tracking above, the soot over 1,000 km, km / miles, and the regeneration request. Written for this collection from the public SGBDs; the idea of these pages and of reading the regeneration this way comes from Hubert Rybak's *Diesel* app (github.com/Hubert-Rybak/bmw-apps). The new values are not yet confirmed on a car: a photo of the Details page helps.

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
- **Read-only, with one exception.** The app only reads values the car already provides, except the regeneration request: off by default, sent only after the driver confirms it twice, at the driver's own risk. It never codes or flashes a control unit, and it does not unlock or bypass any paid or protected function of the car.
- **At your own risk.** The software is provided "as is", without warranty of any kind (see LICENSE). Installing custom apps needs a modified head unit, which may affect the vehicle's warranty, and the values shown are estimates from the car's sensors. Use it only where it is legal and safe: performance runs only on closed courses, never on public roads, and don't operate the screen while driving.

## Licence

MIT ([LICENSE](LICENSE)). The app is [sas46's DPF Monitor](https://github.com/sas46/idrive7_dpf_app) (MIT, © sas46), grown from 2bhacker9's original DPF prototype ([idrive7-apps issue #88](https://github.com/cauliflowermossgrape/idrive7-apps/issues/88)); both copyright notices are in [LICENSE](LICENSE). `app/cluster_render_client.js` is Robert Nisipeanu's Cluster Render client, unmodified, under MPL-2.0 ([app/LICENSE](app/LICENSE)). Built on [idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps) by cauliflowermossgrape (MIT). Not affiliated with or endorsed by BMW.
