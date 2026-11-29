# MIDI Drum Triggers (`midi-drum`)

## Reference And Scope

This utility maps MIDI notes to eight trigger outputs plus a velocity CV. It is a practical GM-style drum adapter, not an emulation of one hardware module. Shared protocol notes are in [the MIDI module topic](../topics/midi-modules.md).

## Contract

- Configurable notes for kick, snare, closed hat, open hat, and percussion.
- Per-hit 0/10 V triggers with configurable duration.
- Velocity maps from 0-127 to 0-10 V.
- Channel zero means omni; other values select MIDI channels 1-16.

## DSP Audit (2026-07-11)

- **Measured**: deterministic drum-note events produce finite trigger activity across the full matrix.
- **Resolved**: velocity explicitly declares 0..10 V and focused tests cover note mapping, channel filtering, sample offsets, velocity, and reset.

## Sources

- [MIDI 1.0 Core Specifications](https://midi.org/midi-1-0-core-specifications) - MIDI Association, accessed 2026-07-11.
- [General MIDI Level 1](https://midi.org/general-midi-level-1) - MIDI Association; percussion-channel and note-map context.

## Individual Contract Audit (2026-07-30, complete)

- Note/channel/velocity data and all eight assignments are bounded to MIDI
  ranges. Velocity remains 0-10V and trigger outputs remain exact 0/10V.
- A note now triggers every pad assigned to it. Previously `indexOf` silently
  ignored duplicate user mappings after the first pad.
- Sample-offset hits, simultaneous triggers, omni/explicit channels,
  five-millisecond pulse continuation, LED decay, and reset are covered.
- The strict matrix completes nineteen scenarios with finite output, zero
  voltage flags, stable buffers, and maximum Node diagnostic time below
  0.210ms/block.

## Panel layout plan (2026-11-28)

Two columns of MIDI note controls above a three-column trigger bank replace the large empty center. The baseline is the 8 HP panel in the November 28 rack capture. Check the 4 HP layout at native scale in both skins for complete labels, clear socket separation, and unchanged control hit sizes. The [rack renderer](../../src/js/ui/renderer.js) supplies the existing controls and bindings. This change is confined to panel presentation and retains the saved patch and audio contracts.

Chromium rendered the revised panel at 72 px (4 HP) with 18 control and socket targets. All four light/dark and skin combinations passed the bounds, overlap, and pointer-center checks. The [catalogue audit](../topics/panel-layout-audit.md) records the original and revised widths.

## Industrial control spacing plan (2026-11-29)

Offset alternate note controls and the middle trigger column. Reuse the existing LEDs and remove the redundant output section heading. In the native v6 reference, the closest knob pair (channel/note1) had 0 px of clear space, and the closest jack pair had 0 px. Compare both Industrial appearances against the [module renderer](../../src/js/ui/renderer.js) at 18 px per HP. Measure closest painted-circle edges including diagonal and cross-row pairs, with 8 px as the dial spacing target. Check caption and socket visibility while retaining the existing rack width and patch bindings.

Native Chromium captures of the 4 HP panel in Industrial light and dark measured 8.08 px between knobs and 8.61 px between jacks at the closest pair. All 18 interactive targets stayed reachable and the panel contained every visible caption.
