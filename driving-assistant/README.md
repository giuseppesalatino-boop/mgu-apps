# Driving Assistant

Road signs on the instrument cluster of a BMW with iDrive 7 (MGU, **ID7 only**), from OpenStreetMap data kept on the head unit: no network, no BMW function turned on.

- **Speed limit** (Settings, **off by default**): drawn in the cluster's own SLI circle, the one with "---" on cars without Speed Limit Info coded on the KAFAS camera. Leave it off if your car shows the limits already.
- **Warning and no-overtaking signs** (Settings, **on by default**): stop, give way, traffic lights, level crossings (with or without barriers) and roundabouts ahead with their distance above (as BMW's cluster does), else no overtaking; one at a time, beside the SLI circle (a sign lost for a moment, by GPS heading noise or standing still, stays: up to 3 s while moving, its distance counted down), in the shapes of the Italian Codice della Strada (triangles drawn 1.2x, so they look as big as the round signs). A give way up to 40 m before a roundabout is its entry: the roundabout is shown instead, from as far as it is seen. **Wrong way on a motorway**: after 3 s against the carriageway above 20 km/h, the no-entry sign takes the place over any other. Each kind can be switched off.
- **Place:** the app's bar has four buttons (all the car shows) and *Settings* above: **Sign/SLI** picks what moves (the warning sign or the speed limit in BMW's SLI circle), **Mode** what changes (height, side, size), **-** / **+** change it by 1 px (0.01 for the size). Each tap saves; for 30 s the cluster keeps the signs it shows now (a sample sign only if the place being moved is empty, none in the other place, so BMW's own SLI stays visible as the reference); the status says what - / + do now. The exact numbers, a reset and the 30 s test are in Settings > Place on the cluster.
- **Status screen** (M Tricolour): position, heading, speed, the road's limit, the sign ahead, the map data and the cluster link.
- **Only with Iterio's Clusters** (on by default): the signs go on the cluster only while Iterio's Clusters is shown there, recognised from cluster-render's status (its layers shown; Waze on Cluster's do not count), so they never cover BMW's own cluster; while placing them they show anyway. Settings shows the state; `cluster-slots.log` lists the renderer's apps (`app/da_iterio.js`).
- **Car signals** (Settings, Diagnostics, **off by default**): reads the car's own speed limit, no-overtaking and lane departure services (TrafficSignDisplayControl, DisplayDataServer2, FASuS, LateralCollisionAvoidance, the sign recognition events, SettingsDriverAssistanceFunctions, Guidance) and shows them as they come, with the signs they make drawn live beside them (speed limit from xSpeedLimitAssist and from TrafficSignDisplayControl, no overtaking, lane departure off / on / warning; Demo drive feeds made-up values); every value is written to `car-signals.log` when it first arrives and when it changes. Read-only; a service the car lacks is skipped (`app/da_car.js`).

Needs **Cluster renderer** (Robert Nisipeanu's cluster-render) from the MGU Store: without it nothing is drawn on the cluster.

The position comes from the navigation's positioning (`navigation.positioning.Positioning`, `Main_Instance`, `currentLocation`: degrees, with the car's dead reckoning), else from the GPS receiver on the CAN (`GPSData.GPSPositionCAN`); these interfaces and the CAN conversion were found by [metil31/idrive7-speed-limit-romania](https://github.com/metil31/idrive7-speed-limit-romania). The first values go to `position-probe.log` in the app's data folder (Settings > Diagnostics logs every value). *Demo drive* runs a drive on the map data without a car. If the position stays *waiting*, the app lists by itself the car's services that may carry it (from the unit's SOME/IP catalog; also written to `gps-sources.log`). *Cluster slots* (Settings > Diagnostics) lists every 3 s the slots the cluster reports through the Cluster renderer (content, class, map state) on the right of the app's screen, and writes each change to `cluster-slots.log` with whether our signs are shown: to see which slots there are and what our layer (`panel`, slot 0x203) takes off, such as the media widget (0x200).

## Map data

`app/osm/`: Piemonte (IT-21), stop / give way / traffic signals / level crossings / roundabout entries with the directions they apply to, and roads with `maxspeed` or `overtaking` tags (motorways 130 by default, and marked as such for the wrong-way warning), in 0.1° tiles, compact (`app/da_tile.js`: coordinates as differences, roads simplified to 2 m; 8.4 -> 3.4 MB, about 1.1 MB in the car's package). Older data: `node tools/compact-osm.js`. Rebuilt from the Overpass API with

```
npm run extract
```

(`node tools/extract-osm.js --region IT-21`; other ISO 3166-2 regions work the same way). Data (c) OpenStreetMap contributors, ODbL 1.0 (`app/osm/LICENSE`). OSM can be wrong or out of date: the road's real signs always prevail.

## Install

From the MGU Store: add the source **`giuseppesalatino-boop/mgu-apps`** and install **Cluster renderer** and **Driving Assistant** (see the [collection's README](../README.md)).

From a PC: `npm run setup`, `npm run emu`, `npm test`, `npm run build:car` (the `.mgu` contains BMW's SDK: for your own car only, never publish it).

MIT ([LICENSE](LICENSE)); `app/cluster_render_client.js` MPL-2.0 (cluster-render).
