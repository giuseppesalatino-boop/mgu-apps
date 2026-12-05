<img src="apps/id7_cockpit_plus/icon.png" width="76" align="right" alt="Cockpit+">

# Cockpit+ for iDrive 7 (`id7_cockpit_plus`)

[Italiano](#italiano) | [English](#english)

**Edizione italiano / inglese** di [Cockpit+ di Hyperionism](https://github.com/Hyperionism/idrive7-cockpit-plus) (0.9.22, GPL-3.0), inserita in questa raccolta. Il codice è quello originale. Sono stati aggiunti la lingua italiana, il menu iDrive in inglese per le auto non impostate in italiano e le unità metriche come predefinite in italiano.

![Cockpit+: mappa FullView, card BC e HUD](docs/cockpit-overview.png)

---

<a id="italiano"></a>

## Italiano

Cockpit+ porta la mappa di **CarPlay / Android Auto** sul quadro strumenti KOMBI4 e aggiunge sul quadro e sull'HUD dati letti dall'auto **in sola lettura** (UDS).

### Cosa fa

- **Tre modalità per la mappa sul quadro** (una sola impostazione):
  1. **FullView** (predefinita): mappa a schermo intero (1632x720) con bordi sfumati che si fondono con le cornici degli strumenti originali. La larghezza della sfumatura va da 28 a 160 px. Attiva anche la velocità digitale, le card a destra, la card di svolta, l'orario di arrivo e i dati esterni.
  2. **Mappa piccola centrale**: la mappa nello slot originale BMW (`0x100`) con la velocità originale. Restano le card a destra, la card di svolta, l'orario di arrivo e i dati esterni disegnati da Cockpit+.
  3. **Mappa originale**: quadro come da fabbrica (mappa `0x100` leggermente ingrandita e BC originale). Resta attivo solo l'HUD potenziato.
- **Velocità digitale disegnata dalla GPU.** Tre caratteri: sport corsivo, sport grassetto e BMW originale. Quattro dimensioni. Correzione opzionale per allinearla al tachimetro (come BMW, oppure ± unità).
- **Card a destra, che si cambiano con il tasto BC della leva:**
  - media, con copertina e testo delle canzoni;
  - viaggio e motore;
  - pressione e temperatura delle quattro gomme, con avvisi;
  - fine ricarica prevista per le ibride plug-in.

  Cockpit+ riconosce solo il vero tasto BC (bit `0x40`): lampeggio, frecce, abbaglianti e reset del parziale non cambiano card.
- **Dati esterni:**
  - temperatura di olio e refrigerante;
  - marcia (D1–D8);
  - temperatura dell'abitacolo;
  - barra del freno meccanico e del recupero;
  - batteria 12V e batteria ad alta tensione.

  Il tipo di auto (elettrica, ibrida plug-in o termica) e il quadro, anche M, vengono riconosciuti in automatico.
- **HUD:**
  - nomi delle strade e cartelli delle uscite;
  - 3 righe di dati;
  - distanza e velocità relativa del veicolo davanti;
  - frecce di svolta e corsie, che si fanno da parte quando compare l'ingrandimento dell'incrocio BMW.
- **Posizione dei componenti.** Sposta card, orario di arrivo, velocità, dati esterni e HUD con passi di 2, 10 o 30 px.

### Lingua

- **Menu iDrive:** è in **italiano** se l'auto è impostata in italiano, e in **inglese** per tutte le altre lingue dell'auto.
- **Testi sul quadro e sull'HUD:** sono in italiano. Si passa all'inglese da **Generale → Lingua → English**.
- **Unità:** con **Sistema di unità: Auto**, Cockpit+ segue le unità dell'auto. Se l'auto non le comunica, in italiano usa quelle metriche (km/h, °C, bar, L/100km).

### Installazione dal MGU Store

Cockpit+ è nella stessa sorgente delle altre app della raccolta (`giuseppesalatino-boop/mgu-apps`): installa **Cockpit+**.

Cockpit+ usa **Cluster renderer** (`cluster-render`) e **Maps on cluster** (`waze-on-cluster`) dello Store, dalla sorgente `robertnisipeanu/idrive-apps`: lo Store li installa da solo, se mancano. **Non serve disinstallarli.**

> [!IMPORTANT]
> Dopo l'installazione **riavvia l'iDrive una volta** (tieni premuta la manopola del volume per circa 30 secondi): la mappa FullView parte dal riavvio successivo. Lo Store lo segnala con un riavvio in sospeso.
>
> Per gestire la proiezione di CarPlay / Android Auto installa anche l'app **Maps on cluster** (`robertn_waze_cluster`). Non disinstallare mai `mgu-store` e `mgu-deploy`.

### Come funziona la FullView (`cockpit-fullview`)

La mappa FullView (1632x720 con i bordi sfumati) ha bisogno di una versione modificata di `cluster-render` e di `waze-on-cluster`. Il tool **`cockpit-fullview`**, che lo Store installa insieme a Cockpit+, contiene queste versioni, compilate dagli stessi sorgenti dello Store (`cluster-render` 0.8.23, `waze-on-cluster` 0.14.28) con in più la patch FullView di Hyperionism. Le versioni originali **restano installate**:

- `cockpit-fullview` mette i suoi programmi in `/var/opt/cockpit-fullview/` e aggiunge un drop-in systemd ai servizi `cluster-render` e `waze-on-cluster` (anche patchd, boot e recovery), che fa partire la sua copia al posto di quella originale;
- configurazioni, stato e log restano quelli dei tool originali (`/var/opt/cluster-render`, `/var/opt/waze-on-cluster`);
- **rimuovendo `cockpit-fullview`** dallo Store, i drop-in spariscono e dal riavvio successivo tornano i programmi originali.

Rispetto alla patch di Hyperionism, `cockpit-fullview` 1.2.1 corregge un caso: con più di 2 video sul quadro, `cluster-render` li unisce in un'unica immagine e la mappa usciva come rettangolo pieno sopra i quadranti. Ora i bordi sfumati restano anche quando i video vengono uniti. L'HUD è un display separato e non cambia.

Da sapere:

- Finché `cockpit-fullview` è installato, un aggiornamento di `cluster-render` o `waze-on-cluster` dallo Store si installa, ma i servizi continuano a usare la copia di Cockpit+ finché Cockpit+ non la aggiorna. Se un aggiornamento dello Store ti serve subito, rimuovi `cockpit-fullview`: Cockpit+ resta, senza FullView.
- L'app Maps on cluster può segnalare la patch di CarPlay come **"Update needed"** (aggiornamento necessario), perché non conosce la risoluzione 1632x720. Non serve fare niente; se premi **Patch**, la patch viene rifatta uguale.
- Driving Assistant usa anch'esso `cluster-render`: con la versione FullView va provato sull'auto.

### Codice sorgente dei programmi FullView

I programmi in [`tools/cockpit-fullview/files`](tools/cockpit-fullview/files) sono software libero (`cluster-render`: servizio GPL-3.0-or-later, client MPL-2.0; `waze-on-cluster`: GPL-3.0-or-later; licenze nella stessa cartella). Il sorgente corrispondente è:

1. [`robertnisipeanu/idrive-apps`](https://github.com/robertnisipeanu/idrive-apps) al commit `aad627b0f4eb2e185971cb8d7adbf7e6b1021a1e`;
2. con la patch [`native/fullview-patch.js`](native/fullview-patch.js) (`node native/fullview-patch.js --idrive-apps <checkout>`);
3. compilato con `make target` in `native/cluster-render` e `native/waze-on-cluster` (Docker, Ubuntu 18.04);
4. copiato nel tool con `node native/pack-fullview-tool.js --idrive-apps <checkout>`.

---

<a id="english"></a>

## English

Cockpit+ puts the **CarPlay / Android Auto** map on the KOMBI4 instrument cluster and adds car data, read **read-only** over UDS, to the cluster and the HUD.

### What it does

- **Three map modes for the cluster** (one setting):
  1. **FullView** (default): full-screen map (1632x720) with feathered edges that blend into the stock dial bezels. The feather is 28–160 px wide. Also turns on the digital speed, the right-hand cards, the turn card, the arrival time and the outer readouts.
  2. **Center small map**: the map in BMW's own slot (`0x100`) with the stock speed readout. Cockpit+'s right-hand cards, turn card, arrival time and outer readouts stay.
  3. **Stock map**: the cluster as from the factory (`0x100` map slightly zoomed, stock BC card). Only the enhanced HUD stays on.
- **GPU-drawn digital speed.** Three fonts: sport italic, sport bold and BMW stock. Four sizes. Optional correction to match the speedometer (BMW-style, or ± units).
- **Right-hand cards, cycled with the stalk's BC button:**
  - media, with album art and lyrics;
  - trip and powertrain;
  - pressure and temperature of all four tyres, with alerts;
  - estimated charge finish time for plug-in hybrids.

  Cockpit+ reacts only to the real BC button (bit `0x40`): flash-to-pass, indicators, high beam and trip reset don't change the card.
- **Outer readouts:**
  - oil and coolant temperatures;
  - gear (D1–D8);
  - cabin temperature;
  - friction brake and regen bar;
  - 12 V battery and high-voltage battery.

  The car type (electric, plug-in hybrid or combustion) and the cluster, M clusters included, are detected automatically.
- **HUD:**
  - street names and exit signs;
  - 3 lines of data;
  - distance to and closing speed on the car ahead;
  - turn arrows and lanes, which make way when BMW's junction view appears.
- **Widget positions.** Move the cards, arrival time, speed, outer readouts and HUD in steps of 2, 10 or 30 px.

### Language

- **iDrive menu:** **Italian** when the car is set to Italian, **English** for every other language of the car.
- **Cluster and HUD text:** Italian. Switch to English in **General → Display language → English**.
- **Units:** with **Units system: Auto**, Cockpit+ follows the car's units. If the car doesn't report them, Italian uses metric units (km/h, °C, bar, L/100km).

### Install from the MGU Store

Cockpit+ is in the same source as the other apps of the collection (`giuseppesalatino-boop/mgu-apps`): install **Cockpit+**.

Cockpit+ uses the Store's **Cluster renderer** (`cluster-render`) and **Maps on cluster** (`waze-on-cluster`), from the `robertnisipeanu/idrive-apps` source: the Store installs them by itself if they are missing. **You don't need to uninstall them.**

> [!IMPORTANT]
> After installing, **reboot the iDrive once** (hold the volume knob for about 30 seconds): the FullView map starts from the next start. The Store shows it as a pending restart.
>
> To manage CarPlay / Android Auto projection, also install the **Maps on cluster** app (`robertn_waze_cluster`). Never uninstall `mgu-store` or `mgu-deploy`.

### How FullView works (`cockpit-fullview`)

The FullView map (1632x720 with feathered edges) needs a modified `cluster-render` and `waze-on-cluster`. The **`cockpit-fullview`** tool, which the Store installs with Cockpit+, holds those builds. They are built from the same source as the Store's (`cluster-render` 0.8.23, `waze-on-cluster` 0.14.28), plus Hyperionism's FullView patch. The stock tools **stay installed**:

- `cockpit-fullview` puts its programs in `/var/opt/cockpit-fullview/`. It also adds a systemd drop-in to the `cluster-render` and `waze-on-cluster` services (patchd, boot and recovery too), which starts its copy in place of the stock one.
- The settings, state and logs stay the stock tools' own (`/var/opt/cluster-render`, `/var/opt/waze-on-cluster`).
- **When you remove `cockpit-fullview`** in the Store, the drop-ins go, and the stock programs run again from the next start.

Over Hyperionism's patch, `cockpit-fullview` 1.2.1 fixes one case: with more than 2 videos on the cluster, `cluster-render` merges them into one picture, and the map showed as a full rectangle over the dials. The feathered edges now stay when videos are merged. The HUD is a separate display and doesn't change.

Good to know:

- While `cockpit-fullview` is installed, a Store update of `cluster-render` or `waze-on-cluster` installs, but the services keep running Cockpit+'s copy until Cockpit+ updates it. If you need a Store update right away, remove `cockpit-fullview`: Cockpit+ stays, without FullView.
- The Maps on cluster app may show the CarPlay patch as **"Update needed"**, because it doesn't know the 1632x720 size. Nothing needs doing. If you press **Patch**, it applies the same patch again.
- Driving Assistant also uses `cluster-render`: try it on the car with the FullView build.

### Source code of the FullView programs

The programs in [`tools/cockpit-fullview/files`](tools/cockpit-fullview/files) are free software (`cluster-render`: service GPL-3.0-or-later, client MPL-2.0; `waze-on-cluster`: GPL-3.0-or-later; the licences are in the same folder). Their corresponding source is:

1. [`robertnisipeanu/idrive-apps`](https://github.com/robertnisipeanu/idrive-apps) at commit `aad627b0f4eb2e185971cb8d7adbf7e6b1021a1e`;
2. with the patch [`native/fullview-patch.js`](native/fullview-patch.js) (`node native/fullview-patch.js --idrive-apps <checkout>`);
3. built with `make target` in `native/cluster-render` and `native/waze-on-cluster` (Docker, Ubuntu 18.04);
4. copied into the tool with `node native/pack-fullview-tool.js --idrive-apps <checkout>`.

---

## Build & test (PC)

```sh
cd cockpit-plus
python3 vendor/cauliflowermossgrape-idrive7-apps/kit/tools/build.py --app-root . --language it --stub-sdk id7_cockpit_plus
REQUIRE_DIST=1 node test/run_tests.js
node test/fullview_companion_test.js
npm run bench          # desktop preview
```

The Store builds it on the car with its own kit (`vendor/cauliflowermossgrape-idrive7-apps`, the version Cockpit+ was made with, separate from the collection's `vendor/idrive7-apps`):
`build.py --app-root cockpit-plus --language it --omit-sdk id7_cockpit_plus`.

The translations are in `vendor/cauliflowermossgrape-idrive7-apps/kit/runtime/locales/it.json` (English text → Italian). English is the source text, so it needs no catalog.

## Credits & licence

- [Cockpit+](https://github.com/Hyperionism/idrive7-cockpit-plus) by Hyperionism, built upon [`chyiz/idrive7-cluster-plus`](https://github.com/chyiz/idrive7-cluster-plus), [`cauliflowermossgrape/idrive7-apps`](https://github.com/cauliflowermossgrape/idrive7-apps), [`robertnisipeanu/idrive-apps`](https://github.com/robertnisipeanu/idrive-apps) and [`robertnisipeanu/mgu-store`](https://github.com/robertnisipeanu/mgu-store).
- `id7_cockpit_plus` and this edition: **GPL-3.0-only** ([LICENSE](LICENSE)). The kit (`vendor/cauliflowermossgrape-idrive7-apps`): MIT. `cluster_render_client.js`: MPL-2.0. Fonts: Ubuntu Font Licence 1.0, SIL OFL 1.1 (see the app's NOTICE).
- Not affiliated with or endorsed by BMW. Read-only: it never writes to, codes or flashes a control unit. Use at your own risk; don't operate the screen while driving.
