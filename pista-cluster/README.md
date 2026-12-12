# Pista Cluster (`pista_cluster`)

La schermata **Pista** sul quadro strumenti dell'iDrive 7 (KOMBI, 1920x720), disegnata tramite
[cluster-render](https://github.com/robertnisipeanu/idrive-apps) (Robert Nisipeanu). Contiene:
- contagiri centrale con la banda illuminata fino alla lancetta (gialla da 6500, rossa da 6800, lampeggiante da 7000 a benzina);
- marcia, velocità e modalità di guida al centro, READY a motore spento;
- G-meter a sinistra e pagina CONSUMI a destra;
- carburante, autonomia, ora, temperatura esterna e refrigerante in basso;
- frecce e spie.

Versione **0.3.0**: testi nativi del servizio, barre e pagine BC disegnate dalla GPU, circa 2,6 MB di memoria immagini. L'app è in sola lettura: non scrive nulla sull'auto.

## 0.3.0: niente immagini mentre si guida
La 0.2.2 in auto mostrava rettangoli neri e numeri fuori posto: i testi erano immagini ridisegnate e rimandate al
quadro a ogni cambio. Nella 0.3 tutto ciò che cambia lo disegna il servizio da quello che riceve una volta sola:
- testi: livelli **testo** nativi di cluster-render (client nuovo, quello di Redline/Cockpit+), con un solo atlante
  dei glifi Orbitron; a ogni cambio parte solo la stringa;
- barre (carburante, refrigerante, MOTORE): uno shader con un parametro, nessuna immagine;
- pagine BC: la parte fissa di ciascuna è una texture ETC2, mostrata o nascosta;
- spie, frecce e punto del G-meter: piccole immagini caricate una volta, solo mostrate, nascoste o spostate.

**Tasto BC** del volante (`KombiIF.statusKombiSelection`, come Cockpit+): CONSUMI → MOTORE → PNEUMATICI.
- CONSUMI: MEDIO dal computer di bordo (`statusBordcomputerAverage`), autonomia; ISTANTANEO "--" finché il suo segnale è sospeso.
- MOTORE: olio, cambio ("--", nessuna fonte ancora), pressione turbo (`FES.statusSwitchDriveDynamicSport2`), scala 0-2 bar.
- PNEUMATICI: pressione e temperatura delle 4 ruote (`TPMS`).

**Impostazioni nuove**
- *Background texture*: ETC2 compressa (default) oppure immagine a colori pieni (più memoria); per confrontare.
- *Colour fix*: se sul quadro i grigi scuri escono chiari e slavati, corregge i colori (gamma 2,2).

**Log quadro come QR**: un log corto (servizio pronto e se disegna i testi, livelli mostrati o rifiutati, budget,
pagina BC, errori) che sta in pochi QR.

## Sicurezza
- **Spenta di default.** Sul quadro non compare nulla finché non attivi *Pista on the cluster* (pulsante *Quadro Pista on / off* o Impostazioni).
  Spegnerla rimuove subito tutti i livelli e il quadro torna quello BMW.
- **Start with the car** è spento di default: l'app parte solo quando la apri.
- Ogni livello viene creato una volta sola e poi solo aggiornato, mai distrutto e ricreato mentre l'app gira.
  Così non ricompare per un attimo il quadro BMW, il difetto di Rosso.
- Due shader leggerissimi, senza cicli: lo sfondo (1 lettura di texture, *loop load* 16) e il contagiri (1 lettura, *loop load* 138).
  Rosso arrivava a 17925 e faceva riavviare il KOMBI. Per misurarlo:
  `node -e "console.log(require('./tools/shader_budget').layer(require('./app/dial_fs'),756,606,'panel').text)"`.
- Non crea livelli mentre l'auto si accende o si spegne (stato veicolo ≤ 5, 8, 12) e li rimuove allo spegnimento.
  È la protezione di cluster-render, come in Redline e Cluster Themes.
- Se qualcosa va storto: spegni *Pista on the cluster* oppure disinstalla l'app dallo Store.
  Non terminare mai il processo dell'app a mano: la MGU ne cancella i dati e, al secondo crash, la disinstalla.

## Requisiti
- iDrive 7 (MGU) con lo Store.
- **cluster-render**: si installa con *Maps on cluster* dalla sorgente `robertnisipeanu/idrive-apps`.
  Pista Cluster lo richiede (`mgu-repo.json` `requires`).

## Impostazioni
| Impostazione | Valori |
|---|---|
| Pista on the cluster | on / **off** |
| Start with the car | on / **off** |
| Rev counter | **benzina 0-8** / diesel 0-6 |
| Driver camera | **off** / on (contagiri spostato in basso, provvisorio) |
| Units | **metriche** / imperiali (mph, mi, °F, mpg UK) |
| 24 h clock | **on** / off |
| Fuel tank | litri del serbatoio, **68**; l'auto manda i litri, la barra ne ricava la frazione |
| Demo data | **off** / on (prova da fermo) / auto |

Il pulsante **Check Control come QR** mostra i messaggi Check Control registrati come codici QR di testo semplice.
Si leggono con la fotocamera del telefono e servono a costruire la tabella "numero CC → spia" per freno, ABS e sterzo.

## Come è fatto
Tutta la grafica viene dall'anteprima approvata (`tools/preview/index.html`). `tools/preview/export.js` la esporta in `app/assets/`:

| File | Contenuto |
|---|---|
| `base_<cam><motore><unità>.etc2.gz` | 1920x720 ETC2 RGB (0,7 MB sulla GPU del quadro): cornici, contagiri spento, etichette, barre vuote |
| `lit_<cam><motore>.etc2.gz` | il contagiri acceso, ETC2 RGBA (0,45 MB): banda chiara, tacche e numeri scuri |
| `font.a8.gz` + `fonts.json.gz` | atlante dei glifi Orbitron, con lo 0 senza barra |
| `spr_*.rgba.gz` + `sprites.json.gz` | spie, frecce accese, punto del G-meter |
| `layout_<cam><motore>.json.gz` | geometria del contagiri e posizioni dei testi |

Sulla MGU (`app/pista.js`) non si disegnano curve né sfumature:
- lo sfondo è una texture ETC2 che l'effetto `base_fs.js` copia sullo schermo (una lettura per pixel);
- il contagiri acceso è una texture ETC2 che l'effetto `dial_fs.js` mostra fino all'angolo della lancetta;
- i testi sono copie di glifi in piccoli buffer, ridisegnati solo quando il valore cambia.

### Rigenerare gli asset dopo una modifica all'anteprima
1. Copia in `tools/preview/` i font `Orbitron[wght].ttf` e `BarlowCondensed-Bold.ttf` (Google Fonts, OFL).
2. Avvia `node tools/preview/server.js`.
3. Apri http://localhost:8079/index.html.
4. Nella console del browser esegui: `const s=document.createElement('script');s.src='export.js';document.body.appendChild(s);s.onload=()=>EXPORT_ALL().then(console.log)`
5. Comprimi in ETC2: `pip install etcpak` (MIT), poi `python tools/etc2.py`. Converte i `.rgba.gz` di sfondo e contagiri in `.etc2.gz`.

### Banco di prova sul PC
```
node tools/bench.js out.png 2500 rpm=6600 speed=180 mode=SPORT_INDIVIDUAL turn=8 lamps=autoh,belt engine=diesel units=imperial camera=on
```
Usa i dati demo del kit, sostituisce cluster-render con un simulatore e compone i livelli in un PNG.
Gli shader sono ricalcolati in JS e le texture ETC2 decodificate da `tools/etc2dec.js`, scritto dalla specifica Khronos indipendentemente dal compressore.
Stampa anche la memoria immagini occupata.

## Segnali sospesi (0.2.1)
La 0.2.0 non si installava: il generatore SOME/IP di BMW (`generateSomeipInterfaces`) la rifiutava.
Dal testo troncato non si capiva su quale voce.
La 0.2.1 dichiara solo i segnali già usati da app che si installano sulla stessa auto: Cluster Themes, Cockpit+ e DPF.
In attesa di reinserirli uno alla volta, restano spenti:
- cintura (`CDS2.statusBeltContacts2`) e DSC OFF (`FES.statusDSCSwitchHMI`);
- registro Check Control (`KombiIF` CC, `KombiInterface_2`, `CheckControlMaster`): il pulsante QR resta, ma è vuoto;
- pagina CONSUMI (`ResetLogic`): mostra "-";
- AUTO H e freno di stazionamento (`VehicleStabilizationManagement`), airbag passeggero (`AirbagConfiguration`);
- `VehicleCondition.vehicleConditionNoCrc`, solo un ripiego del kit.

Per riattivarne uno basta riaggiungerlo in `app.json` `signals`: `pista.js` legge solo i campi dichiarati lì.

## Da verificare in auto
- **Texture ETC2:** se il servizio cluster-render le rifiuta (log `refused` e `ETC2 textures refused`), l'app le decodifica una volta sola in RGBA e torna al metodo della 0.1.0, che usa più memoria. Se nel QR log compare quella riga, va aggiornato cluster-render.
- **Alpha:** cluster-render compone i livelli con alpha dritta o premoltiplicata? Guardare i bordi dei testi e della lancetta.
- **Segni del G-meter:** destra e accelerazione positive.
- **Consumi:** la scala di `ResetLogic` (`consumptionCombustionCurrentScale`) non è confermata. Il log riporta i valori grezzi (`consumption now raw`).
- **Lampeggio delle frecce:** è calcolato in locale (~1,5 Hz), perché il segnale dice solo "lampeggia".
- **Spie BMW:** BMW disegna le sue spie sopra il nostro livello. Le nostre stanno sotto, nello stesso punto.

## Licenze
Codice MIT (`LICENSE`). Materiale di terzi: vedi `app/NOTICE`.
- `cluster_render_client.js`: MPL-2.0, copia non modificata.
- Glifi Orbitron e Barlow Condensed: OFL-1.1, solo come immagini.
- Icone Material Design Icons: Apache-2.0.
