# IPTV M3U

I canali in diretta sullo schermo centrale iDrive 7 (MGU). Di serie c'è una lista di canali italiani in chiaro
(`native/iptv-m3u/lista-italia.m3u`); per altri Paesi si carica la propria lista M3U. Due componenti:

> **Stato (1.0.0):** verificata in auto, BMW 520d xDrive Touring (G31 LCI, B47 mild hybrid 48 V), iDrive 7,
> installata dal MGU Store.

| Componente | Cartella | Cosa fa |
|---|---|---|
| **IPTV M3U** (`iptv_m3u`) | `apps/iptv_m3u` | L'app: preferiti, gruppi, ricerca, guida TV, player a schermo intero |
| **IPTV M3U service** (`iptv-m3u`) | `native/iptv-m3u` | Lista, HLS, guida XMLTV, player video e audio |

## Uso

1. Nello Store installa **IPTV M3U** (installa anche il servizio) e riavvia una volta la head unit.
2. La lista italiana è già attiva. Per usarne un'altra, collega il telefono al Wi-Fi dell'auto, apri l'app, **Lista > Carica lista** e inquadra il codice QR.
3. Incolla il link oppure scegli il file `.m3u`. L'indirizzo XMLTV è facoltativo: vale `url-tvg` della lista.

Servono `mgu-render` e `mgu-uplink` dallo Store e una connessione internet.

## Formati

| Riprodotti | Non riprodotti |
|---|---|
| HLS con segmenti MPEG-TS, fMP4/CMAF, AAC | DRM e SAMPLE-AES (Widevine, FairPlay) |
| HLS con audio in una playlist separata (italiano preferito) | DASH (`.mpd`) |
| HLS AES-128 standard | Pagine web (YouTube, Twitch), file `.mp4` / `.wmv` |
| MPEG-TS diretto su HTTP | Video VP9 e AV1 |

Video H.264 o HEVC a 8 bit; audio AAC, AC-3, E-AC-3 (non MP2: il canale resta muto).

## Lingue

Italiano, inglese, tedesco, spagnolo, russo, coreano, cinese semplificato e tradizionale, come le altre app della
raccolta: seguono la lingua dell'iDrive, o l'impostazione Lingua. Testi in `tools/i18n/strings.tsv` (scope `iptv_m3u`).
La pagina aperta sul telefono è in italiano.

## Lista italiana di serie

Contiene solo indirizzi pubblici di canali in chiaro; i flussi restano degli editori e molti sono visibili solo
dall'Italia. Gli indirizzi cambiano: la lista si aggiorna con le nuove versioni del servizio, se non ne hai caricata una
tua. Per tornare a quella di serie: **Impostazioni > Torna alla lista italiana di serie**.

## Come funziona

`tvh-player` accetta solo MPEG-TS con una timeline continua. `hls.js` sceglie la variante, scarica i segmenti e, con
`ts.js`, riporta video e audio su un'unica timeline MPEG-TS, anche attraverso le discontinuità degli spot.
Con la qualità automatica il servizio scende di variante quando il flusso si svuota e risale dopo 5 minuti regolari.

La lista resta in `/var/opt/iptv-m3u/state/account.json` (root, 0600): un link può contenere credenziali, quindi non
compare nei log, nello stato o nell'app. Il video si vede solo da fermo; l'impostazione per il passeggero è spenta.

## Test (PC, senza auto)

```sh
sh tests/media.sh /tmp/media        # ffmpeg e openssl
node tests/run.js /tmp/media        # anche con Node 8.9.4, la versione della head unit
```

Usano un player finto: decodifica GPU e altoparlanti si verificano solo in auto.

## Origine e licenze

Derivato da [massilucio97-eng/idrive7-apps](https://github.com/massilucio97-eng/idrive7-apps) e
[M850i-amn/idrive7-apps](https://github.com/M850i-amn/idrive7-apps) (app e kit: MIT, `LICENSE`, `NOTICE.md`), con il
servizio e `tvh-player` di [aurelmarius/bmw-apps](https://github.com/aurelmarius/bmw-apps). `native/` è
**GPL-3.0-or-later** (`native/iptv-m3u/LICENSE`); FFmpeg è LGPL-2.1-or-later. Il binario `tvh-player` è quello del
progetto di origine, non ricompilato; i sorgenti sono in `native/tvh-player`.

Progetto non affiliato a BMW AG. La lista inclusa rimanda a flussi pubblici di terzi, non ospitati qui: un editore può chiedere di togliere il
proprio. Con una tua lista, usa solo contenuti a cui hai diritto.
