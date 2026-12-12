# Pista Cluster (`pista_cluster`)

La schermata **Pista** sul quadro strumenti dell'iDrive 7 (KOMBI, 1920x720), disegnata tramite
[cluster-render](https://github.com/robertnisipeanu/idrive-apps) (Robert Nisipeanu). Contiene:
- contagiri centrale con la banda illuminata fino alla lancetta (gialla da 6500, rossa da 6800, lampeggiante da 7000 a benzina);
- marcia, velocità e modalità di guida al centro, READY a motore spento;
- G-meter a sinistra e pagina CONSUMI a destra;
- carburante, autonomia, ora, temperatura esterna e refrigerante in basso;
- frecce e spie.

Versione **0.1.0, primo test**. L'app è in sola lettura: non scrive nulla sull'auto.

## Sicurezza
- **Spenta di default.** Sul quadro non compare nulla finché non attivi *Pista on the cluster* (pulsante *Quadro Pista on / off* o Impostazioni).
  Spegnerla rimuove subito tutti i livelli e il quadro torna quello BMW.
- **Start with the car** è spento di default: l'app parte solo quando la apri.
- Ogni livello viene creato una volta sola e poi solo aggiornato, mai distrutto e ricreato mentre l'app gira.
  Così non ricompare per un attimo il quadro BMW, il difetto di Rosso.
- Lo shader del contagiri è uno solo e leggero: 1 lettura di texture, nessun ciclo, *loop load* 138.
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
| `base_<cam><motore><unità>.rgba.gz` | 1920x720 opaco: cornici, contagiri spento, etichette, barre vuote |
| `lit_<cam><motore>.rgba.gz` | il contagiri acceso: banda chiara, tacche e numeri scuri |
| `font.a8.gz` + `fonts.json.gz` | atlante dei glifi Orbitron, con lo 0 senza barra |
| `spr_*.rgba.gz` + `sprites.json.gz` | spie, frecce accese, punto del G-meter |
| `layout_<cam><motore>.json.gz` | geometria del contagiri e posizioni dei testi |

Sulla MGU (`app/pista.js`) non si disegnano curve né sfumature:
- l'immagine base va su un livello opaco;
- il contagiri acceso è una texture che l'effetto `dial_fs.js` mostra fino all'angolo della lancetta;
- i testi sono copie di glifi in piccoli buffer, ridisegnati solo quando il valore cambia.

### Rigenerare gli asset dopo una modifica all'anteprima
1. Copia in `tools/preview/` i font `Orbitron[wght].ttf` e `BarlowCondensed-Bold.ttf` (Google Fonts, OFL).
2. Avvia `node tools/preview/server.js`.
3. Apri http://localhost:8079/index.html.
4. Nella console del browser esegui: `const s=document.createElement('script');s.src='export.js';document.body.appendChild(s);s.onload=()=>EXPORT_ALL().then(console.log)`

### Banco di prova sul PC
```
node tools/bench.js out.png 2500 rpm=6600 speed=180 mode=SPORT_INDIVIDUAL turn=8 lamps=autoh,belt engine=diesel units=imperial camera=on
```
Usa i dati demo del kit, sostituisce cluster-render con un simulatore e compone i livelli in un PNG.
Lo shader del contagiri è ricalcolato in JS.

## Da verificare in auto (0.1.0)
- **Memoria del quadro:** la base 1920x720 pesa 5,5 MB e il contagiri acceso 1,8 MB.
  Il log mostra le righe `budget`, `layer ... shown`, `refused`.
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
