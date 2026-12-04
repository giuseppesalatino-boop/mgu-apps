# Cockpit+ dependencies (prebuilt)

The two native tools Cockpit+ needs, listed in the collection's `mgu-repo.json` so the Store installs them from this source:

| Tool | Version | Folder | Licence |
|---|---|---|---|
| `cluster-render` | 2.9.9 | [`cluster-render/`](cluster-render) | client / protocol: MPL-2.0; service: GPL-3.0-or-later |
| `waze-on-cluster` | 2.9.5 | [`waze-on-cluster/`](waze-on-cluster) | GPL-3.0 ([`files/LICENSE`](waze-on-cluster/files/LICENSE)) |

They are the tool kits of [Hyperionism's release v0.9.22](https://github.com/Hyperionism/idrive7-cockpit-plus/releases/tag/v0.9.22), unpacked as they are: every file matches the release's `cluster-render@2.9.9.tgz` and `waze-on-cluster@2.9.5.tgz`. The only change is a `from` on each entry of `component.json`, which says where the file sits in the folder. The Store packs the folder back into the same kit, with the same files and the same manifest.

## Source code

These are binaries built from free software. Their corresponding source is:

- [`robertnisipeanu/idrive-apps`](https://github.com/robertnisipeanu/idrive-apps) at commit `9da968c8644ef4f6bcce174b0836f9f24d8db7fb` (`native/cluster-render`, `native/waze-on-cluster`);
- with Cockpit+'s FullView patch applied: [`../native/fullview-patch.js`](../native/fullview-patch.js) (`node native/fullview-patch.js --idrive-apps <checkout> --mgu-store <checkout>`);
- built with that repository's `node release/release.js build cluster-render waze-on-cluster`, as in Hyperionism's release workflow.

## Already installed from another source?

The Store updates a tool only from the source that installed it. If `cluster-render` or `waze-on-cluster` is already on the car from another source (for example `robertnisipeanu/idrive-apps`), this source's version shows as blocked. Remove that tool in the Store, or turn off the source it came from, then install Cockpit+ again: the Store installs both tools from here.
