# Notice

IPTV M3U (`apps/iptv_m3u`, `native/iptv-m3u`, `native/tvh-player`, `kit/`) builds on, and keeps the licences of:

- **M850i-amn/idrive7-apps** (MIT, `LICENSE`): the IPTV app and the MGU App Kit as used here, from which this app
  is derived. Changed here: M3U lists in place of the Xtream Codes account, the built-in Italian list, the XMLTV
  guide, the app's id and name (`iptv_m3u`).
- **massilucio97-eng/idrive7-apps** (MIT): the Stretch picture mode (`MGU_STRETCH`) in `tvh-player` and the service.
- **nickgcode/idrive7-apps** (MIT, `kit/LICENSE.nickgcode`) and **cauliflowermossgrape/idrive7-apps** (MIT,
  `kit/LICENSE.idrive7-apps`): the MGU App Kit, including `kit/runtime/hud_claim.js`, `readonly-diag.js` and `dids.js`.
  Changed in the kit: the encrypted crash-log uploader (`remotelog.js`, `ringlog.js`, `x25519.js`) and the unused
  `gif_drop.js` are removed, and `kit/runtime/mgu.js` no longer loads them.
- **aurelmarius/bmw-apps** (commit 921832956f301c0b889c0643a768f05c2b0216df): the TVH Player service and its player
  `tvh-player`, **GPL-3.0-or-later** (`native/iptv-m3u/LICENSE`, `native/tvh-player/LICENSE`). The service is
  changed for M3U lists (`m3u.js`, `hls.js`, `ts.js`, `epg.js`); the player's source is in `native/tvh-player`.
  FFmpeg: LGPL-2.1-or-later (`native/iptv-m3u/FFMPEG-LICENSE`). The decoder builds on Robert Nisipeanu's
  waze-on-cluster via Moonride (GPL-3.0-or-later).
- **leschi/mgu-media-client** (MIT): park check, on-screen keyboard, PNG decoder (changed to keep transparency).
- jpeg-js (BSD-3-Clause), pdf.js decoder core (Apache-2.0), Project Nayuki QR code generator (MIT), Inter (SIL Open
  Font License 1.1): `apps/iptv_m3u/LICENSE.third-party`, `apps/iptv_m3u/data/fonts/LICENSE-Inter.txt`.
- **robertnisipeanu** (mgu-store, mgu-render, cluster-render): the Store and the renderer, used as installed.

The built-in list (`native/iptv-m3u/lista-italia.m3u`) only points to public streams of free-to-air broadcasters;
the streams are theirs and are not hosted here.

No BMW code or SDK is in this repository. `oap-sdk/` and `dist/` are never committed.
