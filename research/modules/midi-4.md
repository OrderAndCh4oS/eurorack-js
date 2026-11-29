# Four-Voice MIDI-CV (`midi-4`)

## Reference And Scope

This is a four-voice MIDI-to-CV utility inspired by the polyphonic modes of Mutable Instruments Yarns. Shared protocol research is in [the MIDI module topic](../topics/midi-modules.md).

## Contract

- Four 1 V/octave pitch outputs and four 0/10 V gates.
- Rotate, lowest, and oldest-voice reassignment modes.
- Channel, transpose, and common pitch-bend controls.

## DSP Audit (2026-07-11)

- **Measured**: a deterministic three-note chord produces active voices across the full sample-rate/block-size matrix; all outputs remain finite and within their declarations.
- **Resolved**: focused tests cover polyphonic allocation, sample offsets, common bend, and the now-declared bend-range control.
- **Allocation contract**: `lowest` means the lowest numbered voice slot when all voices are occupied; `reassign` steals the oldest voice.

## Sources

- [MIDI 1.0 Core Specifications](https://midi.org/midi-1-0-core-specifications) - MIDI Association, accessed 2026-07-11.
- [Mutable Instruments Yarns documentation](https://pichenettes.github.io/mutable-instruments-documentation/modules/yarns/) - Mutable Instruments; polyphonic converter precedent.

## Individual Contract Audit (2026-07-30, complete)

- Reassign mode now steals the smallest allocation age (the oldest voice).
  Previously it selected the greatest age and stole the newest voice, contrary
  to the documented contract.
- Chord allocation, exact sample offsets, common bend, and all four pitch/gate
  pairs are covered. MIDI and panel values are bounded before CV conversion.
- Reset clears allocator ages, rotation, retrigger counters, outputs, and all
  four voice LEDs.
- The strict matrix completes nine scenarios with finite output, zero voltage
  flags, stable buffers, and maximum Node diagnostic time below 0.150ms/block.

## Panel layout plan (2026-11-28)

Two columns of channel controls and four pitch/gate pairs use the space between the old top controls and bottom sockets. The baseline is the 6 HP panel in the November 28 rack capture. Check the 4 HP layout at native scale in both skins for complete labels, clear socket separation, and unchanged control hit sizes. The [rack renderer](../../src/js/ui/renderer.js) supplies the existing controls and bindings. This change is confined to panel presentation and retains the saved patch and audio contracts.

Chromium rendered the revised panel at 72 px (4 HP) with 12 control and socket targets. All four light/dark and skin combinations passed the bounds, overlap, and pointer-center checks. The [catalogue audit](../topics/panel-layout-audit.md) records the original and revised widths.

## Industrial control spacing plan (2026-11-29)

Stack the four full-size MIDI controls and keep the four pitch/gate pairs together. In the native v6 reference, the closest knob pair (bendRange/mode) had 1 px of clear space, and the closest jack pair had 2 px. Compare both Industrial appearances against the [module renderer](../../src/js/ui/renderer.js) at 18 px per HP. Measure closest painted-circle edges including diagonal and cross-row pairs, with 8 px as the dial spacing target. Check caption and socket visibility while retaining the existing rack width and patch bindings.

Native Chromium captures of the 4 HP panel in Industrial light and dark measured 13 px between knobs and 8 px between jacks at the closest pair. All 12 interactive targets stayed reachable and the panel contained every visible caption.
