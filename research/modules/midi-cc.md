# MIDI CC To CV (`midi-cc`)

## Reference And Scope

This utility maps four MIDI control-change values to slewed control voltages. Shared protocol research is in [the MIDI module topic](../topics/midi-modules.md).

## Contract

- Four configurable controller numbers on one MIDI channel.
- MIDI values 0-127 map to 0-10 V.
- A fixed 5 ms one-pole slew suppresses abrupt steps.

## DSP Audit (2026-07-11)

- **Measured**: deterministic CC values produce finite, monotonic slewed outputs across the full matrix.
- **Resolved**: all four outputs explicitly declare 0..10 V and focused tests cover mapping, slew direction, bounds, and reset.
- **Future quality option**: expose slew time only if controller stepping is audibly objectionable; the fixed short slew is a defensible minimal interface.

## Sources

- [Summary of MIDI 1.0 Messages](https://midi.org/summary-of-midi-1-0-messages) - MIDI Association, accessed 2026-07-11; control-change number/value fields.
- [Expert Sleepers FH-2](https://www.expert-sleepers.co.uk/fh2.html) - Expert Sleepers; configurable MIDI-to-CV precedent.

## Individual Contract Audit (2026-07-30, complete)

- Channel, controller assignments, and incoming controller values are bounded
  to the MIDI 0-15/0-127 contracts. Invalid values recover to defaults or 0V.
- The existing five-millisecond one-pole slew remains sample-rate based and all
  four outputs stay finite, monotonic, and within 0-10V.
- Reset now clears the activity LED as well as slew state and stable outputs.
- The strict matrix completes eleven scenarios with finite output, zero voltage
  flags, stable buffers, and maximum Node diagnostic time below 0.127ms/block.

## Panel layout plan (2026-11-28)

The existing five-knob column needs only one knob width. Two adjacent pairs keep the four CV outlets together. The baseline is the 4 HP panel in the November 28 rack capture. Check the 3 HP layout at native scale in both skins for complete labels, clear socket separation, and unchanged control hit sizes. The [rack renderer](../../src/js/ui/renderer.js) supplies the existing controls and bindings. This change is confined to panel presentation and retains the saved patch and audio contracts.

Chromium rendered the revised panel at 54 px (3 HP) with 9 control and socket targets. All four light/dark and skin combinations passed the bounds, overlap, and pointer-center checks. The [catalogue audit](../topics/panel-layout-audit.md) records the original and revised widths.

## Industrial control spacing plan (2026-11-29)

Keep the five CC controls in one column and offset alternate output jacks vertically. In the native v6 reference, the closest knob pair (cc1/cc2) had 12 px of clear space, and the closest jack pair had 0 px. Compare both Industrial appearances against the [module renderer](../../src/js/ui/renderer.js) at 18 px per HP. Measure closest painted-circle edges including diagonal and cross-row pairs, with 8 px as the dial spacing target. Check caption and socket visibility while retaining the existing rack width and patch bindings.

Native Chromium captures of the 3 HP panel in Industrial light and dark measured 13 px between knobs and 8.06 px between jacks at the closest pair. All 9 interactive targets stayed reachable and the panel contained every visible caption.
