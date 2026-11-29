# Ring Modulator Module Research

## Overview
Ring modulator that multiplies two signals together, producing sum and difference frequencies. Creates metallic, bell-like, and inharmonic tones.

## Sources
- [Wikipedia - Ring Modulation](https://en.wikipedia.org/wiki/Ring_modulation)
- [Synthesizer Academy - Ring Modulator](https://synthesizeracademy.com/ring-modulator/)
- [All About Circuits - Ring Modulators](https://www.allaboutcircuits.com/technical-articles/understanding-how-ring-modulators-produce-am-signals/)
- [Pittsburgh Modular Dual Ring](https://modulargrid.net/e/pittsburgh-modular-dual-ring)

## Specifications (our design)
- Width: 4hp
- Two signal inputs (X and Y / Carrier and Modulator)
- Mix control to blend dry and wet
- Output

## Panel Layout
- X input - Carrier signal
- Y input - Modulator signal
- MIX knob - Blend dry carrier with ring modulated output
- OUT - Ring modulated output

## How Ring Modulation Works

### Basic Algorithm
```javascript
output = inputX * inputY;
```
Simply multiply the two signals sample-by-sample.

### Frequency Domain
- Produces sum and difference frequencies
- Input A at 440Hz, Input B at 100Hz → Output has 540Hz and 340Hz
- Original frequencies are suppressed (unlike AM)
- Creates inharmonic spectra from harmonic inputs

### Relationship to AM
- AM (Amplitude Modulation): modulator is shifted positive before multiply
- Ring Mod: unshifted modulator (bipolar) multiplied with carrier
- Ring mod = "suppressed carrier AM"
- Also called "balanced modulator" or "4-quadrant multiplier"

## Implementation Notes

### DSP Approach
```javascript
// Pure ring mod
out = x * y;

// With mix control (0 = dry, 1 = full ring mod)
out = x * (1 - mix) + (x * y) * mix;
```

### Scaling
- Both inputs are ±5V audio
- Multiply produces ±25V, need to scale back
- Divide by 5 to keep output in ±5V range

### Bandwidth

Ring multiplication creates sum and difference components but no nonlinear
harmonic series. A sum component above Nyquist can still alias; callers should
use band-limited oscillators and leave bandwidth for the chosen carrier and
modulator. Oversampling is not included in this compact utility.

## Use Cases
1. **Bell tones** - Two slightly detuned oscillators
2. **Metallic textures** - Audio-rate modulation
3. **Tremolo** - LFO-rate modulation (when mixed with dry)
4. **Vocal effects** - Classic Dalek voice sound
5. **Inharmonic drones** - Non-integer frequency ratios

## DSP Audit (2026-07-11)

- **Runtime matrix**: deterministic stimulus completed at 44.1, 48, and 96 kHz with 128- and 512-sample blocks; outputs were finite and input/output buffer identities remained stable.
- **Matrix sweep**: No voltage-contract violation was observed across the full matrix control sweep.
- **Coverage**: Focused DSP coverage exists in `tests/dsp/ring.test.js`; the audit harness supplements rather than replaces its behavioral assertions.
- **Interpretation**: this baseline detects runtime, range, reset, and broad spectral regressions. It does not establish hardware fidelity or replace listening tests and module-specific assertions.
- **Next action**: follow the priority and acceptance criteria in [the central sound engineering audit](../sound-engineering-review.md).

## Individual Contract Audit (2026-07-30)

- Both +/-5 V inputs multiply with the documented 1/5 voltage scaling and the
  Mix control is sample-exact across dry, half, and wet endpoints.
- The output now uses the shared continuous +/-5 V rail for over-range inputs;
  ordinary in-range multiplication remains unchanged. Reset clears both stable
  input buffers and output without replacing buffer identities.
- Focused tests cover four-quadrant DC multiplication, bipolar waveforms,
  sum/difference behavior, dry/wet endpoints, rails, reset, and finite
  full-buffer output.
- The strict 44.1/48/96 kHz by 128/512 matrix completed all three scenarios
  with no errors or voltage flags, stable buffers, and a 4.926 V peak.
- **Status**: complete for the compact four-quadrant multiplier contract.

## 2026-11-28 panel-width review

### Implementation Plan

The 4 HP rack capture and a Chromium trial at 2 HP established the layout baseline. Mix is the only knob. Place X and Y in the available vertical space beneath the output. The existing controls, port IDs, voltage behavior and real-time processing remain the reference contract. Compare both skins at native size, including every knob and jack diameter, caption bounds and the complete patch field, then run the module and rack-contract tests. [Panel schema](../../docs/creating-modules.md#ui-schema)

Chromium measured 36 CSS px at 2 HP. Both Factory and plain skins kept all 4 controls and jack targets accessible, with 32 px knob faces and 24 px jacks as before. Text and controls fit within the panel without collisions. The focused module and contract run passed all 597 checks.

## 2026-11-29 panel spacing

### Implementation Plan

The v6 Chromium panel capture measured jack bodies 13 px apart. The Factory skin adds a 1 px outer rim to knobs and output jacks. Measure the single knob against a neighboring 2 HP module. Preserve the rack footprint and pointer target while checking the shared compact-panel paint treatment. Compare circular edge distances, including diagonal neighbors, in the Industrial light and dark themes. Check surrounding controls and captions, detect clipped or blocked targets, and retain the existing port and parameter IDs. [Panel styles](../../src/index.html)

Both Industrial captures retained 4 targets at 2 HP. The single Mix knob retained its 24 px pointer target, and the closest jack edges measured 13 px apart. Both colors passed the panel-boundary, collision and target-center checks.
