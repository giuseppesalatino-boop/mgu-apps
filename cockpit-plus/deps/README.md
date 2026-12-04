# Cockpit+ dependencies (prebuilt)

[Italiano](#italiano) | [English](#english)

| Tool | Version | Folder | Licence |
|---|---|---|---|
| `cluster-render` | 2.9.9 | [`cluster-render/`](cluster-render) | client / protocol: MPL-2.0; service: GPL-3.0-or-later |
| `waze-on-cluster` | 2.9.5 | [`waze-on-cluster/`](waze-on-cluster) | GPL-3.0 ([`files/LICENSE`](waze-on-cluster/files/LICENSE)) |

---

<a id="italiano"></a>

## Italiano

Sono i due tool nativi che servono a Cockpit+. Sono elencati nel `mgu-repo.json` della raccolta, quindi lo Store li installa da questa sorgente insieme a Cockpit+.

Sono i pacchetti della [release v0.9.22 di Hyperionism](https://github.com/Hyperionism/idrive7-cockpit-plus/releases/tag/v0.9.22), estratti così come sono: ogni file coincide con `cluster-render@2.9.9.tgz` e `waze-on-cluster@2.9.5.tgz` della release. L'unica modifica è un campo `from` in ogni voce di `component.json`, che indica dove si trova il file nella cartella. Lo Store ricompone la cartella nello stesso pacchetto, con gli stessi file e lo stesso manifest.

### Codice sorgente

Sono programmi compilati da software libero. Il codice sorgente corrispondente è:

- [`robertnisipeanu/idrive-apps`](https://github.com/robertnisipeanu/idrive-apps), commit `9da968c8644ef4f6bcce174b0836f9f24d8db7fb` (`native/cluster-render`, `native/waze-on-cluster`);
- con applicata la patch FullView di Cockpit+: [`../native/fullview-patch.js`](../native/fullview-patch.js) (`node native/fullview-patch.js --idrive-apps <checkout> --mgu-store <checkout>`);
- compilato con `node release/release.js build cluster-render waze-on-cluster` di quella repository, come nel workflow di release di Hyperionism.

### Già installati da un'altra sorgente?

Lo Store aggiorna un tool solo dalla sorgente che l'ha installato. Se `cluster-render` o `waze-on-cluster` sono già sull'auto da un'altra sorgente (per esempio `robertnisipeanu/idrive-apps`), la versione di questa sorgente risulta bloccata. Hai due possibilità:

- **Rimuovere quella sorgente.** Se nessun'altra sorgente li elenca, il tool passa a questa sorgente da solo, perché ha lo stesso titolo, senza disinstallare niente.
- **Disinstallare i tool.** Nello Store rimuovi prima **Maps on cluster**, poi `waze-on-cluster`, poi `cluster-render`. Poi installa Cockpit+, che li reinstalla da qui, e infine reinstalla Maps on cluster.

---

<a id="english"></a>

## English

These are the two native tools Cockpit+ needs. They are listed in the collection's `mgu-repo.json`, so the Store installs them from this source together with Cockpit+.

They are the tool kits of [Hyperionism's release v0.9.22](https://github.com/Hyperionism/idrive7-cockpit-plus/releases/tag/v0.9.22), unpacked as they are: every file matches the release's `cluster-render@2.9.9.tgz` and `waze-on-cluster@2.9.5.tgz`. The only change is a `from` on each entry of `component.json`, which says where the file sits in the folder. The Store packs the folder back into the same kit, with the same files and the same manifest.

### Source code

These are binaries built from free software. Their corresponding source is:

- [`robertnisipeanu/idrive-apps`](https://github.com/robertnisipeanu/idrive-apps) at commit `9da968c8644ef4f6bcce174b0836f9f24d8db7fb` (`native/cluster-render`, `native/waze-on-cluster`);
- with Cockpit+'s FullView patch applied: [`../native/fullview-patch.js`](../native/fullview-patch.js) (`node native/fullview-patch.js --idrive-apps <checkout> --mgu-store <checkout>`);
- built with that repository's `node release/release.js build cluster-render waze-on-cluster`, as in Hyperionism's release workflow.

### Already installed from another source?

The Store updates a tool only from the source that installed it. If `cluster-render` or `waze-on-cluster` is already on the car from another source (for example `robertnisipeanu/idrive-apps`), this source's version shows as blocked. You have two options:

- **Remove that source.** If no other source lists the tool, it moves to this source by itself, because the title is the same, and nothing has to be uninstalled.
- **Uninstall the tools.** In the Store, remove **Maps on cluster** first, then `waze-on-cluster`, then `cluster-render`. Then install Cockpit+, which installs them again from here, and finally install Maps on cluster again.
