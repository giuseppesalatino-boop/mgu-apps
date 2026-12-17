# xDrive Live Data

How the xDrive transfer case shares the torque between the front and rear axle, on a see-through
G31 5 Series Touring, for the BMW iDrive 7 (MGU) head unit. Read-only.

- **Picture**: where torque flows the driveline lights up in light blue: the rear whenever the engine
  drives, the front axle too when the transfer case sends torque forward.
- **Left panel**: front / rear split in %, torque at each axle, engine torque, gear, speed, and the DSC
  mode (DSC ON / TRACTION / DSC OFF, from FES `statusDSCSwitchHMI`).
- **Settings**: units (km/h, Nm or mph, lb-ft), colour theme, demo data.
- **Languages**: English, Italian, German, Spanish, Russian, Korean, Simplified and Traditional Chinese,
  following the iDrive's language (texts in `tools/i18n/strings.tsv` of this collection).

Status: the split is not read from the car yet (the transfer case, LMV 0x19 `22 DB32`, comes next).
Without it a car shows no split rather than made-up numbers; the demo drive shows every state.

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
