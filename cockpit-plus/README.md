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

> [!IMPORTANT]
> Cockpit+ richiede **`cluster-render` 2.9.9** e **`waze-on-cluster` 2.9.5**. Sono le versioni modificate da Hyperionism per la FullView e non si trovano in questa raccolta. Se lo Store non le trova nelle sorgenti che hai, aggiungi anche la sorgente **Releases** `Hyperionism/idrive7-cockpit-plus`, che le pubblica. Quella sorgente elenca anche il suo Cockpit+ (in cinese): installa quello di questa raccolta.
>
> Per gestire la proiezione di CarPlay / Android Auto installa anche **Maps on cluster** (`robertn_waze_cluster`). Il companion **`cockpit-fullview`** si installa da solo.
>
> Dopo l'installazione, riavvia l'iDrive una volta (tieni premuta la manopola del volume per circa 30 secondi). Non disinstallare mai `mgu-store` e `mgu-deploy`.

Driving Assistant usa anch'esso `cluster-render`: con la versione 2.9.9 di Hyperionism va provato sull'auto.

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

> [!IMPORTANT]
> Cockpit+ needs **`cluster-render` 2.9.9** and **`waze-on-cluster` 2.9.5**. These are Hyperionism's FullView builds and are not part of this collection. If the Store can't find them in your sources, also add the **Releases** source `Hyperionism/idrive7-cockpit-plus`, which publishes them. That source also lists its own Cockpit+ (in Chinese): install the one from this collection.
>
> To manage CarPlay / Android Auto projection, also install **Maps on cluster** (`robertn_waze_cluster`). The **`cockpit-fullview`** companion installs by itself.
>
> After installing, reboot the iDrive once (hold the volume knob for about 30 seconds). Never uninstall `mgu-store` or `mgu-deploy`.

Driving Assistant also uses `cluster-render`: try it on the car with Hyperionism's 2.9.9.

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
