# Upstream Attribution

This repository is derived from [lyswhut/lx-music-desktop](https://github.com/lyswhut/lx-music-desktop), using upstream version v2.12.1 as its base.

The upstream project and its contributors retain attribution for the original work. The code remains distributed under Apache License 2.0, together with the supplemental agreements and third-party license files retained in this repository.

Changes made after the v2.12.1 base, current release artifacts, support channels, and maintenance decisions are the responsibility of `starkyYourEyes` and are not releases of the upstream project.

## Audio features

Advanced EQ filter design, the worklet, an example profile, DSP tests and portions of the transition and seek controls are adapted from [fssdyql/LX-music-BLive-desktop at feeaea7](https://github.com/fssdyql/LX-music-BLive-desktop/tree/feeaea70c96cfee1b60fab307993b08fdcaf6062) under Apache-2.0. The integration here uses the existing player, feature policies and cache, with on-demand processing, bounded profiles and additional lifecycle tests.
