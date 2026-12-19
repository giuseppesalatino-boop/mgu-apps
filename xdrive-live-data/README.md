# xDrive Live Data

How the xDrive transfer case shares the torque between the front and rear axle, on a see-through
car, for the BMW iDrive 7 (MGU) head unit. Read-only, except for the experimental xDelete page (off by default).

> **Status (1.1.0):** verified on the car (xDelete included), a BMW 520d xDrive Touring (G31 LCI, B47 with 48 V mild hybrid), iDrive 7,
> installed from the MGU Store.

- **Picture**: where torque flows the driveline lights up in light blue: the rear whenever the engine
  drives, the front axle too when the transfer case sends torque forward.
- **Left panel**: front / rear split in %, torque at each axle, engine torque, gear, speed, and the DSC
  mode (DSC ON / TRACTION / DSC OFF, from FES `statusDSCSwitchHMI`).
- **xDelete** (experimental, its setting ships Off): xDrive off until the ignition is switched off, see below.
- **Car model** (Settings): 3 Series G20 / G21, 4 Series G22, 5 Series G30 / G31 (default), X3 G01, X5 G05. Only the
  picture changes; the readings have been tried on a G31 only.
- **Settings**: car model, units (km/h, Nm or mph, lb-ft), xDelete, colour theme, demo data.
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

## xDelete (experimental)

Switches xDrive off (rear-wheel drive) until the next ignition cycle, with BMW's own diagnostic job: UDS
`2E DB E1 00` to the DSC (0x29), or `2E DB 2F 00` to the VIP (0x39) on some G05. Nothing is coded or flashed.
The code (`app/xdrive.js`, `app/rescan.js`) is an unchanged copy from Engine Config of
[idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps) (MIT, `app/NOTICE`), where its research
and the tested cars are described.

- With the setting *xDelete (experimental)* **Off** the page sends nothing.
- It wants the ignition on, the engine off, P, the parking brake on (the app can't read that one) and the car
  stationary. The button has to be pressed twice within 6 s.
- Then start the engine **without switching the ignition off**. The mode shown is the transfer case's own.
- Tried with this app on a 520d xDrive Touring (G31 LCI): DSC `DSC_G30N 0F2850`, transfer case `LMV-G ATC13` (`0F2180`).
  With this DSC the engine may stay running, the selector may be in P or D, and an **xDrive on** button brings
  xDrive back at once, without switching the ignition off.
- The cluster shows an all-wheel-drive notice and the DSC stores DTC `480724`.
- How ABS and stability control behave in motion with xDrive off is **not established**. At your own risk,
  on closed courses only.

## Emulator

    node tools/emu.js --port 8078

Manual mode adds an **xDrive front** slider and a **DSC** selector
(`patches/idrive7-apps/emulator-xdrive-split.patch`).

## Picture

`app/car_image.js` is generated from `art/g31-*.webp` (artwork made with Gemini, not BMW's) by
`tools/make_car_image.py` (Pillow, numpy).

The other models are the same scene with another body (`art/<model>-glow.webp`, Gemini too): `tools/make_car_models.py`
writes `app/car_<model>.js`. What lights up is the G31's; the SUVs get it moved to their wheels (`app/car_lit_suv.js`).

## Car package

    node tools/build-car.js

Needs BMW's SDK from your own head unit; the `.mgu` contains it: never publish it.
