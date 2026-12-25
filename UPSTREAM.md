# Upstream Attribution

This repository is derived from [lyswhut/lx-music-desktop](https://github.com/lyswhut/lx-music-desktop), using upstream version v2.12.1 as its base.

The upstream project and its contributors retain attribution for the original work. The code remains distributed under Apache License 2.0, together with the supplemental agreements and third-party license files retained in this repository.

Changes made after the v2.12.1 base, current release artifacts, support channels, and maintenance decisions are the responsibility of `starkyYourEyes` and are not releases of the upstream project.

The project has been called Nyatune since v3.1.0. Releases up to v3.0.0 used the name LX Music. The package name, the installer file names and the data folder are still `starky-lx-music-desktop`.

## Changes to the upstream code

Files of the upstream project were changed, replaced or removed. The main changes are:

- the name, the icons and the whole interface
- recommendations and account playlists of NetEase Cloud Music, QQ Music and KuGou
- MusicFree plugins as a second source framework beside the LX custom sources
- a local music library and WebDAV
- more quality levels, transitions between songs, an advanced equalizer, headphone corrections and sound effect scenes
- synchronisation of listening time and rooms for listening together, both with a [separate sync server](https://github.com/starkyYourEyes/lx-music-sync-server)
- features that load on demand, and other work on memory use

## Audio features

Advanced EQ filter design, the worklet, an example profile, DSP tests and portions of the transition and seek controls are adapted from [fssdyql/LX-music-BLive-desktop at feeaea7](https://github.com/fssdyql/LX-music-BLive-desktop/tree/feeaea70c96cfee1b60fab307993b08fdcaf6062) under Apache-2.0. The integration here uses the existing player, feature policies and cache, with on-demand processing, bounded profiles and additional lifecycle tests.

The headphone corrections in `src/renderer/assets/autoeq/headphones.json` are taken from [AutoEq](https://github.com/jaakkopasanen/AutoEq) by Jaakko Pasanen under the MIT License. Its text is in [licenses/AutoEq-MIT.txt](./licenses/AutoEq-MIT.txt).
