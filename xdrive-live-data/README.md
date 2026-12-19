# xDrive Live Data

How the xDrive transfer case shares the torque between the front and rear axle, on a see-through
G31 5 Series Touring, for the BMW iDrive 7 (MGU) head unit. Read-only.

> **Status (0.2.1):** verified on the car, a BMW 520d xDrive Touring (G31 LCI, B47 with 48 V mild hybrid), iDrive 7,
> installed from the MGU Store.

- **Picture**: where torque flows the driveline lights up in light blue: the rear whenever the engine
  drives, the front axle too when the transfer case sends torque forward.
- **Left panel**: front / rear split in %, torque at each axle, engine torque, gear, speed, and the DSC
  mode (DSC ON / TRACTION / DSC OFF, from FES `statusDSCSwitchHMI`).
- **Settings**: units (km/h, Nm or mph, lb-ft), colour theme, demo data.
- **Languages**: English, Italian, German, Spanish, Russian, Korean, Simplified and Traditional Chinese,
  following the iDrive's language (texts in `tools/i18n/strings.tsv` of this collection).

The split comes from the same places M Vitals reads it, first one with data wins:

1. the car's own torque split, SOME/IP `BasicDataSet` `valueDistributionLongitudinalTorqueRearAxisFrontAxis`;
2. the transfer case (LMV, address 0x19, read-only UDS `22 DB32`, torque to the front axle) against the
   gearbox output (engine torque x gear ratio): an estimate, asked only while the screen is shown.
   Under 10 km/h (the torque converter slips) or when it would exceed 100 % the split shows `--`, and only
   the measured front axle torque stays;
3. none: no split rather than made-up numbers.

The line under the panel says which one is in use, and the log has `xDrive split from: car / lmv / none`
plus the first raw values. The demo drive shows every state.

## Emulator

    node tools/emu.js --port 8078

Manual mode adds an **xDrive front** slider and a **DSC** selector
(`patches/idrive7-apps/emulator-xdrive-split.patch`).

## Picture

`app/car_image.js` is generated from `art/g31-*.webp` (artwork made with Gemini, not BMW's) by
`tools/make_car_image.py` (Pillow, numpy).

## Car package

    node tools/build-car.js

Needs BMW's SDK from your own head unit; the `.mgu` contains it: never publish it.
