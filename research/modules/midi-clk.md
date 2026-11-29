# MIDI Clock (`midi-clk`)

## Reference And Scope

This utility converts MIDI timing and transport events into Eurorack triggers and gates. Shared protocol research is in [the MIDI module topic](../topics/midi-modules.md).

## Contract

- MIDI timing clock is treated as 24 pulses per quarter note.
- Clock division selects which incoming pulses create output triggers.
- Start produces reset; start/continue and stop control the run gate.

## DSP Audit (2026-07-11)

- **Measured**: a deterministic start plus 24 clock messages produces finite 0/10 V outputs across the full matrix.
- **Resolved**: focused tests cover division, transport, multiple events in one block, and sample-offset output timing.
- **Timing**: clock and transport events carry AudioContext timestamps; late events use offset zero and future events remain queued.

## Sources

- [Expanded MIDI 1.0 Messages List](https://midi.org/expanded-midi-1-0-messages-list) - MIDI Association, accessed 2026-07-11; timing clock and transport status bytes.
- [Mutable Instruments Yarns documentation](https://pichenettes.github.io/mutable-instruments-documentation/modules/yarns/) - Mutable Instruments; modular clock-output precedent.

## Individual Contract Audit (2026-07-30, complete)

- Start, Continue, Stop, and all clock ticks retain arrival ordering and exact
  sample offsets. Start emits Clock and Reset and opens Run.
- Stop now closes an in-flight Clock pulse immediately with Run. Previously the
  stale five-millisecond Clock trigger continued after transport stopped.
- Division selection has a finite default; triggers remain exact 0/10V and reset
  clears transport, pulse counters, stable outputs, and both LEDs.
- The strict matrix completes three scenarios with finite output, zero voltage
  flags, stable buffers, and maximum Node diagnostic time below 0.049ms/block.

## Panel layout plan (2026-11-28)

The single knob and three stacked sockets already fill the narrowest standard rail. The M‑CLK heading needs tighter tracking in the plain skin. The baseline is the 2 HP panel in the November 28 rack capture. Check the 2 HP layout at native scale in both skins for complete labels, clear socket separation, and unchanged control hit sizes. The [rack renderer](../../src/js/ui/renderer.js) supplies the existing controls and bindings. This change is confined to panel presentation and retains the saved patch and audio contracts.

Chromium rendered the revised panel at 36 px (2 HP) with 4 control and socket targets. All four light/dark and skin combinations passed the bounds, overlap, and pointer-center checks. The [catalogue audit](../topics/panel-layout-audit.md) records the original and revised widths.

## Industrial control spacing plan (2026-11-29)

Check the common 2 HP dial face against the neighboring panel edge while preserving its existing drag target. In the native v6 reference, the closest jack pair had 11 px. Compare both Industrial appearances against the [module renderer](../../src/js/ui/renderer.js) at 18 px per HP. Measure closest painted-circle edges including diagonal and cross-row pairs, with 8 px as the dial spacing target. Check caption and socket visibility while retaining the existing rack width and patch bindings.

Native Chromium captures of the 2 HP panel in Industrial light and dark measured 11 px between jacks at the closest pair. All 4 interactive targets stayed reachable and the panel contained every visible caption.
