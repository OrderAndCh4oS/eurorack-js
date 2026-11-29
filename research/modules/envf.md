# Envelope Follower Module Research

## Overview
Envelope follower that tracks audio amplitude and outputs CV. Converts audio dynamics into control voltage for modulating VCAs, VCFs, and other parameters.

## Sources
- [Plankton Electronics ENVF](https://planktonelectronics.com/store/envf/)
- [ModularGrid - ENVF](https://modulargrid.net/e/plankton-electronics-envf)
- [MusicDSP - Envelope Follower Algorithm](https://www.musicdsp.org/en/latest/Analysis/136-envelope-follower-with-different-attack-and-release.html)
- [BeepBoop Electronics 2hp Envelope Follower](https://modulargrid.net/e/beepboop-electronics-2hp-envelope-follower)

## Specifications (based on Plankton ENVF)
- Width: 2hp
- Depth: 35mm
- Power: 14mA +12V, 13mA -12V

## Panel Layout
- THRESH knob - Threshold level for detection (with LED indicator)
- GAIN knob - Output amplitude
- SLOPE switch - Fast/Slow response
- IN input - Audio input
- OUT output - Envelope CV (0-10V)
- INV output - Inverted envelope CV

## Functionality

### Core Behavior
- Takes audio input and outputs DC voltage following amplitude
- Output rises when input amplitude increases
- Output falls when input amplitude decreases
- Useful for sidechain effects, ducking, dynamics control

### Controls

**Threshold**: Sets minimum amplitude for envelope to respond. Below threshold = no output. LED indicates when signal crosses threshold.

**Gain**: Scales the output envelope. Allows matching output level to target CV input range.

**Slope (Fast/Slow)**:
- FAST: Tracks minor amplitude changes (e.g., filter resonance blips)
- SLOW: Only follows major changes (e.g., kick drum shape)

### Outputs
- Normal: 0V when quiet, rises with amplitude
- Inverted: Opposite - high when quiet, drops with amplitude (for ducking)

## DSP Implementation

### Algorithm (from MusicDSP)
```javascript
// Coefficient calculation
attack_coef = Math.exp(Math.log(0.01) / (attack_ms * sampleRate * 0.001));
release_coef = Math.exp(Math.log(0.01) / (release_ms * sampleRate * 0.001));

// Per-sample processing
const tmp = Math.abs(input);
if (tmp > envelope) {
    envelope = attack_coef * (envelope - tmp) + tmp;
} else {
    envelope = release_coef * (envelope - tmp) + tmp;
}
```

### Simplified coefficient
```javascript
coef = Math.pow(0.01, 1.0 / (time_ms * sampleRate * 0.001));
```

### Time Definition
Attack/release = time for envelope to go from 100% to 1% (about 4.6 time constants).

### Threshold Implementation
```javascript
const rectified = Math.abs(input);
if (rectified < threshold) {
    // Don't update envelope, or decay towards zero
}
```

## Implementation Notes

### Slope Switch Timing
- FAST: Attack ~1ms, Release ~10ms
- SLOW: Attack ~10ms, Release ~100ms

### Output Voltage Range
- Normal output: 0V to 10V
- Inverted output: 10V to 0V (or -5V to +5V bipolar)

### LED Indicators
- Threshold LED: On when input exceeds threshold
- Output LEDs: Brightness follows envelope level

## Use Cases
1. **Sidechain compression** - Kick triggers ducking of bass/pad
2. **Auto-wah** - Envelope → filter cutoff for dynamic filtering
3. **Dynamics control** - Envelope → VCA for compression/expansion
4. **Trigger extraction** - Use threshold to generate gates from audio
5. **Reactive effects** - Modulate delay/reverb based on input level

## Design Decisions

For our implementation:
- **Threshold knob**: 0-1 maps to 0-5V threshold
- **Gain knob**: 0-1 maps to 0-2x output scaling
- **Slope switch**: 2-position (Fast/Slow)
- **Outputs**: env (0-10V), inv (inverted)
- **LED**: Shows when threshold is crossed

## DSP Audit (2026-07-11)

- **Runtime matrix**: deterministic stimulus completed at 44.1, 48, and 96 kHz with 128- and 512-sample blocks; outputs were finite and input/output buffer identities remained stable.
- **Before remediation**: `inv` (cv) measured 0.35..10.00 V against -5..5 V; `env` (cv) measured 0.00..9.65 V against -5..5 V
- **After remediation**: Envelope and inverted outputs now declare 0..10 V; strict matrix passes.
- **Coverage**: Focused DSP coverage exists in `tests/dsp/envf.test.js`; the audit harness supplements rather than replaces its behavioral assertions.
- **Interpretation**: this baseline detects runtime, range, reset, and broad spectral regressions. It does not establish hardware fidelity or replace listening tests and module-specific assertions.
- **Status**: confirmed contract and range findings are resolved; broader listening and characterization work remains tracked centrally.

## Individual Contract Audit (2026-07-30, complete)

- Fast mode retains the documented 1ms attack and 10ms release measured as
  99% transitions. Objective fixtures produce 4.95V after a 1ms rise toward 5V
  and 0.05V after a 10ms release, identically at 1kHz and 2kHz.
- Threshold is inclusive at the exact rectified boundary, including negative
  input polarity, and the LED reports any crossing within the processed block.
- Threshold, Gain, Slope, and audio samples now use finite fallbacks. Invalid
  input can no longer poison the envelope state; Env/Inv remain complementary
  and bounded to 0-10V.
- Audio explicitly declares the app-standard +/-5V range with a 0V normal.
  Reset clears that stable input plus envelope state and outputs in place,
  restoring Env=0V and Inv=10V.
- Focused and module-contract validation passes 41 assertions across both timing
  modes, exact threshold, Gain endpoints, polarity rectification, complement,
  LED, finite recovery, rails, and stable reset.
- The strict 44.1/48/96kHz by 128/512 matrix completes seven scenarios with
  finite output, zero voltage flags, stable buffers, exact 10.000V peaks, and a
  maximum Node diagnostic time below 0.070ms per block.

## 2026-11-28 panel-width review

### Implementation Plan

The 4 HP rack capture and a Chromium trial at 3 HP established the layout baseline. Threshold, gain and slope already share a vertical axis. The envelope and inverted-envelope outputs fit in a vertical pair. The existing controls, port IDs, voltage behavior and real-time processing remain the reference contract. Compare both skins at native size, including every knob and jack diameter, caption bounds and the complete patch field, then run the module and rack-contract tests. [Panel schema](../../docs/creating-modules.md#ui-schema)

Chromium measured 54 CSS px at 3 HP. Both Factory and plain skins kept all 6 controls and jack targets accessible, with 32 px knob faces and 24 px jacks as before. Text and controls fit within the panel without collisions. The focused module and contract run passed all 597 checks.
