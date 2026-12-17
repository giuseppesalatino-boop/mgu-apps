'use strict';
/**
 * The live emulator (no car, no BMW SDK):
 *
 *   node tools/emu.js [--port 8077] [--no-touch]   ->  http://localhost:8077
 *
 * Runs the kit's emulator (the collection's vendor/idrive7-apps kit/tools/emu.js) on xDrive Live Data.
 * With no car the app plays its demo drive (app/demo.js); in Manual mode the "xDrive front" slider and
 * the DSC selector (patches/idrive7-apps/emulator-xdrive-split.patch) stand in for the car.
 * The app's data (settings) is kept in vendor/idrive7-apps/preview/emu/xdrive_live_data/.
 */
const path = require('path');
const { spawn } = require('child_process');
const { setup, KIT, APP_ID } = require('./setup');

setup();
const child = spawn(process.execPath, [path.join(KIT, 'kit', 'tools', 'emu.js'), APP_ID].concat(process.argv.slice(2)),
    { cwd: KIT, stdio: 'inherit' });
child.on('exit', (code) => process.exit(code || 0));
process.on('SIGINT', () => { child.kill(); process.exit(0); });
