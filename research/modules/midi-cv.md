# MIDI-CV (`midi-cv`)

## Reference And Scope

This is a utility adaptation of a monophonic MIDI-to-CV interface, informed by the official MIDI 1.0 message contract and Mutable Instruments Yarns. It is not intended as a circuit-level emulation. Shared MIDI protocol notes live in [the MIDI module topic](../topics/midi-modules.md).

## Contract

- Last-note priority with optional legato behavior.
- Note 60 maps to 0 V; pitch follows 1 V/octave.
- Gate is 0/10 V. Velocity and modulation are 0-10 V.
- Pitch bend is bipolar and scaled by the configurable bend range.

## DSP Audit (2026-07-11)

- **Measured**: deterministic note, bend, and modulation events process at 44.1, 48, and 96 kHz with 128- and 512-sample blocks. Buffers remain finite and stable.
- **Resolved**: pitch declares its full note/transpose/bend range; velocity and modulation declare 0..10 V.
- **Coverage**: focused tests cover sample offsets, expression mapping, held-note fallback, and reset.
- **Timing**: note events carry AudioContext timestamps and are applied at exact worklet-block sample offsets.

## Sources

- [MIDI 1.0 Core Specifications](https://midi.org/midi-1-0-core-specifications) - MIDI Association, 1996 revision, accessed 2026-07-11; canonical message layout.
- [Mutable Instruments Yarns documentation](https://pichenettes.github.io/mutable-instruments-documentation/modules/yarns/) - Mutable Instruments; converter behavior and musical precedent.

## Individual Contract Audit (2026-07-30, complete)

- Sample-offset note ordering, last-note fallback, five-millisecond retrigger
  gaps, and legato overlap are covered directly.
- Channel, transpose, bend range, bend data, notes, velocity, and modulation are
  bounded before conversion. Malformed MIDI/control data cannot produce
  non-finite CV, and all four outputs remain within their declarations.
- Reset clears the held-note stack, retrigger state, LED, and stable outputs.
- The strict matrix completes nine scenarios with finite output, zero voltage
  flags, stable buffers, and maximum Node diagnostic time below 0.062ms/block.

## Panel layout plan (2026-11-28)

Three knobs already form a single column. Two pairs put pitch beside gate and velocity beside modulation. The baseline is the 4 HP panel in the November 28 rack capture. Check the 3 HP layout at native scale in both skins for complete labels, clear socket separation, and unchanged control hit sizes. The [rack renderer](../../src/js/ui/renderer.js) supplies the existing controls and bindings. This change is confined to panel presentation and retains the saved patch and audio contracts.

Chromium rendered the revised panel at 54 px (3 HP) with 8 control and socket targets. All four light/dark and skin combinations passed the bounds, overlap, and pointer-center checks. The [catalogue audit](../topics/panel-layout-audit.md) records the original and revised widths.

## Industrial control spacing plan (2026-11-29)

Stack the four output jacks below the existing control column. In the native v6 reference, the closest knob pair (channel/transpose) had 12 px of clear space, and the closest jack pair had 0 px. Compare both Industrial appearances against the [module renderer](../../src/js/ui/renderer.js) at 18 px per HP. Measure closest painted-circle edges including diagonal and cross-row pairs, with 8 px as the dial spacing target. Check caption and socket visibility while retaining the existing rack width and patch bindings.

Native Chromium captures of the 3 HP panel in Industrial light and dark measured 12 px between knobs and 9 px between jacks at the closest pair. All 8 interactive targets stayed reachable and the panel contained every visible caption.
