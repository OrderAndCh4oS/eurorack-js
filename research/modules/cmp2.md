# Compare 2 - Dual Window Comparator

Based on Joranalogue Audio Design Compare 2.

## Overview

A dual window comparator that checks if an input voltage falls between two threshold levels (the "window"). Unlike a simple comparator that triggers above a single threshold, a window comparator activates when the input is within a defined range. Includes a logic section combining both comparators' outputs.

## Sources

- [Joranalogue Official Product Page](https://joranalogue.com/products/compare-2)
- [ModularGrid](https://modulargrid.net/e/joranalogue-audio-design-compare-2)
- [Waveform Magazine Review](https://waveformmagazine.com/waveform-reviews/joranalogue-compare-2/)
- [Elevator Sound](https://www.elevatorsound.com/product/joranalogue-compare-2-eurorack-dual-comparator-module/)
- [Manua.ls Manual](https://www.manua.ls/joranalogue/compare-2/manual)

## Specifications

- **Width**: 8HP
- **Depth**: 30mm
- **Power**: +12V: 20mA, -12V: 15mA

## How Window Comparator Works

A window comparator has two thresholds: a lower and an upper. The output activates when the input voltage is between these thresholds (inside the "window").

```
Upper threshold ----+----
                    |    | Window (output HIGH when input is here)
Lower threshold ----+----
```

### Shift and Size Parameters

The window is defined by two parameters:
- **Shift**: Moves the entire window up or down (sets the center point)
- **Size**: Sets the distance between upper and lower thresholds (window width)

```
Upper threshold = Shift + (Size / 2)
Lower threshold = Shift - (Size / 2)
```

Example with Shift=0V, Size=2V:
- Upper threshold = +1V
- Lower threshold = -1V
- Output HIGH when input is between -1V and +1V

## Controls

### Per Comparator (x2)

| Control | Function | Range |
|---------|----------|-------|
| Shift knob | Center of detection window | -5V to +5V (0V at center) |
| Size knob | Width of detection window | 0V to 10V |
| Shift CV | Modulates shift | Added to knob |
| Size CV | Modulates size | Added to knob |

### Inputs

| Input | Function |
|-------|----------|
| In (left) | Signal input for comparator 1 |
| In (right) | Signal input for comparator 2 (normalled from left) |
| Shift CV (left) | CV for shift 1 (normalled to right) |
| Size CV (left) | CV for size 1 (normalled to right) |
| Shift CV (right) | CV for shift 2 |
| Size CV (right) | CV for size 2 |

### Outputs

| Output | Function |
|--------|----------|
| Out (per comparator) | Gate when input is INSIDE window (10V in our implementation) |
| Not (per comparator) | Gate when input is OUTSIDE window (inverted) |
| AND | Gate when BOTH comparators' Out are HIGH |
| OR | Gate when EITHER comparator's Out is HIGH |
| XOR | Gate when exactly ONE comparator's Out is HIGH |
| FF (Flip-Flop) | Toggles on rising edge of XOR output |

**Note**: Real Joranalogue outputs +5V gates; our implementation uses 10V to match system standard (0/10V gates).

## LED Behavior

Three-color LEDs per comparator:
- **Blue** (state=0): Input voltage is BELOW the window
- **Red** (state=1): Input voltage is ABOVE the window
- **White** (state=0.5): Input voltage is INSIDE the window
- **Off** (state=-1): Window size is negative AND signal is within this "negative window"

Logic section has LEDs for AND, OR, XOR, FF outputs (on/off only).

## Algorithm

### Window Comparator Logic

```javascript
function windowCompare(input, shift, size) {
    const halfSize = size / 2;
    const lower = shift - halfSize;
    const upper = shift + halfSize;

    // Inside window = output HIGH
    // Zero size means window is closed - never triggers
    const inside = size > 0 && input >= lower && input <= upper;

    return {
        out: inside ? 10 : 0,     // 10V gate when inside (system standard)
        not: inside ? 0 : 10,     // 10V gate when outside
        state: input < lower ? 'below' : (input > upper ? 'above' : 'inside')
    };
}
```

### Logic Section

```javascript
function logic(out1, out2, lastFF) {
    const a = out1 > 0;
    const b = out2 > 0;

    return {
        and: (a && b) ? 10 : 0,
        or: (a || b) ? 10 : 0,
        xor: (a !== b) ? 10 : 0,
        ff: lastFF  // Toggle on rising edge of out1
    };
}
```

### Flip-Flop Behavior

The FF output toggles state on each rising edge of the **XOR** signal (per manual):
- When XOR goes from LOW to HIGH, FF toggles
- FF stays at its current state otherwise
- This means FF toggles when one comparator changes state while the other stays the same

## Implementation Notes

### Normalization

- Left input is normalled to right input (same signal to both comparators if right not patched)
- Left Shift CV is normalled to right Shift CV
- Left Size CV is normalled to right Size CV

This allows modulating both comparators with single CV sources.

### Negative Size

When Size is negative (or CV pushes it negative), the window is "inverted" - the upper threshold is below the lower threshold. In this case, no input can be "inside" the window, so Out stays LOW and Not stays HIGH.

### Edge Cases

- Size = 0: Window is infinitely thin, practically never triggers
- Very large Size: Window encompasses full input range, always triggers
- Shift at extremes with large Size: Window clips at voltage rails

## Suggested Module Spec

```javascript
{
    id: 'cmp2',
    name: 'CMP2',
    hp: 8,
    category: 'utility',

    params: {
        shift1: 0,    // -5 to +5
        size1: 5,     // 0 to 10
        shift2: 0,
        size2: 5
    },

    inputs: {
        in1: 'cv',
        in2: 'cv',      // normalled from in1
        shiftCV1: 'cv',
        sizeCV1: 'cv',
        shiftCV2: 'cv', // normalled from shiftCV1
        sizeCV2: 'cv'   // normalled from sizeCV1
    },

    outputs: {
        out1: 'gate',
        not1: 'gate',
        out2: 'gate',
        not2: 'gate',
        and: 'gate',
        or: 'gate',
        xor: 'gate',
        ff: 'gate'
    },

    leds: ['state1', 'state2', 'and', 'or', 'xor', 'ff']
}
```

## Patch Ideas

1. **Rhythm from LFO**: Feed øchd into Compare 2, adjust window to extract gates at specific parts of the waveform
2. **Pulse width modulation**: Feed audio into input, adjust Size to change duty cycle of output pulses
3. **Frequency doubler**: Small window at zero crossing doubles trigger rate
4. **Complex gates**: Use logic outputs to combine two rhythm patterns
5. **Voltage-controlled swing**: Modulate Shift with slow LFO to vary when gates fire
6. **Audio-rate digital ring mod**: Feed two audio signals, use XOR output

## Factory Patch

`Test - CMP2` uses OCHD outputs 1 and 3 as independent bipolar inputs for the
two windows, then sends CMP2 OR to an ADSR controlling a filtered triangle
voice. The audition settings use OCHD Rate 0.45 with unity Rate CV amount and a
longer 0.587 decay / 0.727 release envelope so the comparator's changing gate
durations remain audible rather than producing isolated clicks. CMP2 windows
remain centered at approximately -0.333 V and -1.267 V with widths 2.73 V and
3.27 V respectively. The VCA fans out legally to both OUT channels.

## DSP Audit (2026-07-11)

- **Runtime matrix**: deterministic stimulus completed at 44.1, 48, and 96 kHz with 128- and 512-sample blocks; outputs were finite and input/output buffer identities remained stable.
- **Matrix sweep**: No voltage-contract violation was observed across the full matrix control sweep.
- **Coverage**: Focused DSP coverage exists in `tests/dsp/cmp2.test.js`; the audit harness supplements rather than replaces its behavioral assertions.
- **Interpretation**: this baseline detects runtime, range, reset, and broad spectral regressions. It does not establish hardware fidelity or replace listening tests and module-specific assertions.
- **Next action**: follow the priority and acceptance criteria in [the central sound engineering audit](../sound-engineering-review.md).

## Individual Contract Audit (2026-07-30)

- **Defect found**: the right signal input inferred its connection state from
  sample amplitude, while the right Shift and Size CVs used JavaScript
  truthiness. A legitimately patched 0 V signal or a bipolar CV at its zero
  crossing therefore activated the left-to-right normal instead of preserving
  the cable.
- **Remediation**: `in2`, `shiftCV2`, and `sizeCV2` now select their normals
  exclusively from AudioWorklet connection lifecycle state. Sample values never
  determine whether a cable exists, and disconnecting each port restores its
  documented left-to-right normal.
- **Focused coverage**: `tests/dsp/cmp2.test.js` now distinguishes patched 0 V
  from unpatched state for the signal and both CV normals, exercises
  disconnection, both comparators, all four logic outputs, the flip-flop,
  positive/negative/zero windows, LEDs, reset, finite buffers, and gate rails.
- **Runtime/voltage result**: the strict 44.1/48/96 kHz by 128/512-sample matrix
  completed all nine scenarios with finite samples, stable buffer identities,
  0 voltage flags, and a 10 V peak.
- **Status**: complete for the app utility-adaptation contract. The intentional
  0/10 V output adaptation remains different from the hardware's documented
  +5 V logic level.

## 2026-11-28 panel-width review

### Implementation Plan

The 8 HP rack capture and a Chromium trial at 6 HP established the layout baseline. Pair Shift and Size once per comparator, then give comparator outputs and the four logic outputs their own four-jack rows. The input rows keep one comparator per row. The existing controls, port IDs, voltage behavior and real-time processing remain the reference contract. Compare both skins at native size, including every knob and jack diameter, caption bounds and the complete patch field, then run the module and rack-contract tests. [Panel schema](../../docs/creating-modules.md#ui-schema)

Chromium measured 108 CSS px at 6 HP. Both Factory and plain skins kept all 18 controls and jack targets accessible, with 28 px knob faces and 20 px jacks as before. Text and controls fit within the panel without collisions. The focused module and contract run passed all 597 checks.

## 2026-11-29 panel spacing

### Implementation Plan

The v6 Chromium panel capture measured knob-body edges 4 px apart and jack bodies 4 px apart. The Factory skin adds a 1 px outer rim to knobs and output jacks. Keep Shift paired with Size on each comparator. Allow input and logic output rows to reflow where the added clear space needs another row. Compare circular edge distances, including diagonal neighbors, in the Industrial light and dark themes. Check surrounding controls and captions, detect clipped or blocked targets, and retain the existing port and parameter IDs. [Panel styles](../../src/index.html)

Both Industrial captures retained 18 targets at 6 HP. The closest painted knob edges measured 8 px apart, and the closest jack edges measured 8 px apart. Both colors passed the panel-boundary, collision and target-center checks.
