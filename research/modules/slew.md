# Slew Limiter (slew)

## Hardware Reference
- **Based on**: [Doepfer A-170](https://doepfer.de/a170.htm) (simplified)
- **Also referenced**: [ph modular Glide](https://phmodular.com/en/glide-2/), Mutable Instruments Stages
- **ModularGrid**: [Doepfer A-170](https://www.modulargrid.net/e/doepfer-a-170)

## Specifications

### Features
- 2 independent channels
- Adjustable slew rate per channel (0ms to ~2 seconds)
- CV control of slew rate
- LED shows output level
- Simple one-pole RC filter (same as our existing slew utility)

### Hardware Reference (Doepfer A-170)
- Width: 8HP
- +12V: 20mA, -12V: 20mA
- Slew time range: 0-10 seconds
- Upper unit: shared rise/fall control
- Lower unit: separate rise/fall controls

### Our Implementation (Simplified)
- Width: 4HP
- 2 channels with shared rise/fall per channel
- Slew range: 0ms to 2000ms (musical range)
- CV input to modulate slew time

### Controls
- **Rate 1**: Slew time channel 1 (0ms to 2000ms)
- **Rate 2**: Slew time channel 2 (0ms to 2000ms)

### Inputs
- **In 1**: Signal input channel 1
- **In 2**: Signal input channel 2
- **CV 1**: Rate CV channel 1 (adds to knob value)
- **CV 2**: Rate CV channel 2 (adds to knob value)

### Outputs
- **Out 1**: Slewed signal channel 1
- **Out 2**: Slewed signal channel 2

### Indicators
- **Ch1 LED**: Shows output level
- **Ch2 LED**: Shows output level

## DSP Implementation

### Algorithm Overview
One-pole RC lowpass filter (already implemented in `src/js/utils/slew.js`):

```javascript
// RC coefficient based on time constant
coeff = 1 - Math.exp(-1000 / (sampleRate * timeMs));

// Process each sample
state += coeff * (input - state);
output = state;
```

### Rate CV Scaling
CV adds to knob value, scaled appropriately:
```javascript
// Knob: 0-1 maps to 0-2000ms
// CV: ±5V maps to ±1000ms
const baseRate = knob * 2000;
const cvRate = cv * 200;  // 5V = +1000ms
const totalRate = clamp(baseRate + cvRate, 0, 3000);
```

The implemented 0ms endpoint is an exact bypass. Positive time values use the
one-pole coefficient above; -5V to +5V CV extends the knob-selected 0-2000ms
range to an effective 0-3000ms range.

### Key Concepts
- **Slew limiting**: Limits the rate of change of a signal
- **One-pole filter**: Simple RC circuit, smooth exponential response
- **Portamento**: When applied to pitch CV, creates glide between notes
- **Envelope smoothing**: Softens sharp transients from gates/triggers

## Common Uses

### Portamento/Glide
- Input: Pitch CV from sequencer
- Output: Smoothed pitch CV to VCO
- Result: Notes slide into each other

### Gate to Envelope
- Input: Gate signal (0/10V)
- Output: Smoothed ramp
- Result: Simple attack-release envelope

### Smoothing Stepped CV
- Input: S+H or quantizer output
- Output: Smoothed transitions
- Result: Less abrupt modulation

### Taming Random CV
- Input: Noise through S+H
- Output: Wandering smooth CV
- Result: Organic, slowly-evolving modulation

## Design Decisions

### Why Shared Rise/Fall (not Separate)?
- Keeps module simple and small (4HP)
- Most use cases don't need separate rise/fall
- ADSR already provides attack/release control
- Can add separate rise/fall version later if needed

### Why CV Control?
- Allows dynamic portamento (faster for large intervals)
- Can modulate slew time rhythmically
- Matches hardware modules like A-170

### Why 2 Seconds Max (not 10)?
- 2 seconds covers most musical use cases
- Longer times are rarely needed for portamento
- Keeps knob resolution useful across range

## DSP References
- [One-pole filter - Wikipedia](https://en.wikipedia.org/wiki/Low-pass_filter#RC_filter)
- [Slew limiter - Wikipedia](https://en.wikipedia.org/wiki/Slew_rate)
- Our existing implementation: `src/js/utils/slew.js`

## Sources
- [Doepfer A-170](https://doepfer.de/a170.htm)
- [ModularGrid - A-170](https://www.modulargrid.net/e/doepfer-a-170)
- [ph modular Glide](https://phmodular.com/en/glide-2/)
- [Mutable Instruments Stages](https://pichenettes.github.io/mutable-instruments-documentation/modules/stages/)

## DSP Audit (2026-07-11)

- **Runtime matrix**: deterministic stimulus completed at 44.1, 48, and 96 kHz with 128- and 512-sample blocks; outputs were finite and input/output buffer identities remained stable.
- **Matrix sweep**: No voltage-contract violation was observed across the full matrix control sweep.
- **Coverage**: Focused DSP coverage exists in `tests/dsp/slew.test.js`; the audit harness supplements rather than replaces its behavioral assertions.
- **Interpretation**: this baseline detects runtime, range, reset, and broad spectral regressions. It does not establish hardware fidelity or replace listening tests and module-specific assertions.
- **Next action**: follow the priority and acceptance criteria in [the central sound engineering audit](../sound-engineering-review.md).

## Individual Contract Audit (2026-07-30, complete)

- The advertised 0ms endpoint is now a sample-exact bypass rather than a hidden
  0.1ms low-pass. All positive settings retain exponential RC behavior.
- A one-time-constant fixture verifies that 200ms reaches
  `1 - exp(-1)` of a 5V step at 44.1, 48, and 96 kHz.
- Both signal paths explicitly accept and emit -10V to +10V; rate CV is bipolar
  -5V to +5V with a 0V normal. CV is evaluated per sample, and the effective
  time is bounded to 0-3000ms.
- Reset clears all four stable input buffers and both outputs in place, restores
  zero state, and returns bipolar LEDs to their 0V midpoint. Non-finite
  controls and samples recover safely.
- Focused tests exercise both channels, knob/CV endpoints, bipolar transitions,
  portamento, LEDs, continuity, rate invariance, finite recovery, and reset.
- The strict 44.1/48/96 kHz by 128/512 matrix completes five scenarios with
  finite output, zero voltage flags, stable buffers, exact 5.000V stimulus
  peaks, and a maximum diagnostic time below 0.153ms per block.

## 2026-11-29 panel spacing

### Implementation Plan

The v6 Chromium panel capture measured knob-body edges 14 px apart and jack bodies 4 px apart. The Factory skin adds a 1 px outer rim to knobs and output jacks. Try the shared row spacing first, preserving the control order and panel width. Check the bottom socket captions after the row reflows. Compare circular edge distances, including diagonal neighbors, in the Industrial light and dark themes. Check surrounding controls and captions, detect clipped or blocked targets, and retain the existing port and parameter IDs. [Panel styles](../../src/index.html)

Both Industrial captures retained 8 targets at 4 HP. The closest painted knob edges measured 12 px apart, and the closest jack edges measured 8 px apart. Both colors passed the panel-boundary, collision and target-center checks.
