# Voltage Controlled Amplifier (vca)

## Hardware Reference
- **Based on**: [2hp VCA](http://www.twohp.com/modules/p/vca)
- **Manual**: [VCA Manual PDF](https://www.twohp.com/modules/p/vca) (download from product page)
- **ModularGrid**: [2hp VCA](https://www.modulargrid.net/e/2hp-vca-black)
- **Chip**: SSM2164 / SSI2164 quad VCA architecture

## Specifications

### Features
- Dual linear VCA based on 2164 architecture
- Extremely low distortion
- DC-coupled for audio or CV
- CV input with attenuator on channel 2
- Depth: 45mm

### Controls
- **Ch1 Gain**: Channel 1 level (0-100%)
- **Ch2 Gain**: Channel 2 level (0-100%)

### Inputs
- **In 1**: Channel 1 audio/CV input
- **In 2**: Channel 2 audio/CV input
- **CV**: Channel 2 CV control (0-5V = silence to unity)

### Outputs
- **Out 1**: Channel 1 output
- **Out 2**: Channel 2 output (CV controlled)

### Indicators
- **Ch1 LED**: Channel 1 output level
- **Ch2 LED**: Channel 2 output level

## DSP Implementation

Both channels share a gain check. With +4 V signal and +5 V gain CV, the
manual settings 0, 0.5 and 1 must produce 0 V, +2 V and +4 V respectively.
Hold the other channel at quarter gain and verify its output stays at +1 V.

### Algorithm Overview
Linear VCA with CV control:
```
output = input × gain × cvResponse(cv)
```

Where `cvResponse` maps 0-5V to 0-1 (linear).

### CV Response Modes

#### Linear Response (Our Implementation)
```javascript
gain = clamp(cv, 0, 5) / 5
```
- 0V = silence
- 5V = unity gain
- Linear relationship between CV and amplitude

#### Exponential Response (Native SSM2164)
The hardware SSM2164 has exponential response (-33mV/dB):
```javascript
// For true 2164 emulation:
gain = 10^(min(20, -cv * 5000 / 0.033) / 20)
```

### CV Smoothing
Uses slew limiting (3ms time constant) on CV input to prevent clicks:
```javascript
const cvSlew = createSlew({ sampleRate, timeMs: 3 });
smoothedCV = cvSlew.process(rawCV);
```

### Key Concepts
- **Linear vs Exponential**: We use linear for simplicity; hardware 2164 is exponential
- **Slew limiting**: Capacitor-smoothed CV prevents audible stepping
- **LED decay**: Smooth visual feedback (~100ms decay)
- **DC-coupled routing**: Signal inputs and outputs declare `any`, matching the documented ability to control modulation depth as well as audio level

## DSP References
- [SSI2164 Datasheet](https://www.soundsemiconductor.com/downloads/ssi2164datasheet.pdf) - Official specs
- [SSM2164 in CircuitJS](https://blog.30350n.de/ssm2164_in_circuitjs/) - Simulation
- [electro-music.com - SSM2164 VCAs](https://electro-music.com/wiki/pmwiki.php?n=Schematics.SSM2164BasedVCAs) - Schematics
- [Synthrotek MST Dual 2164](https://www.synthrotek.com/products/mst-eurorack-modules/mst-dual-2164-vca/) - Build docs
- [Mike Irwin Linearization](http://clsound.com/quadvca.html) - Linear VCA technique

## Implementation Notes

### Differences from Hardware
1. **Response curve**: We use linear; hardware is exponential
2. **Gain staging**: Simplified to 0-1 range
3. **Noise floor**: Perfect digital (no analog noise)
4. **Panel contract**: this is a symmetric two-channel utility adaptation;
   unlike the cited 2hp panel, both channels expose a level control and a
   0-5V CV input

### Potential Improvements
- Add exponential response mode switch
- Implement soft clipping at high gains
- Add CV attenuverter knob

## Sources
- [2hp VCA Product Page](http://www.twohp.com/modules/p/vca)
- [ModularGrid - 2hp VCA](https://www.modulargrid.net/e/2hp-vca-black)
- [SSM2164 Overview](https://www.allelcoelec.com/blog/Exploring-the-SSM2164-VCA-Feature,Schematic,and-Alternatives.html)

## DSP Audit (2026-07-11)

- **Runtime matrix**: deterministic stimulus completed at 44.1, 48, and 96 kHz with 128- and 512-sample blocks; outputs were finite and input/output buffer identities remained stable.
- **Matrix sweep**: No voltage-contract violation was observed across the full matrix control sweep.
- **Coverage**: Focused DSP coverage exists in `tests/dsp/vca.test.js`; the audit harness supplements rather than replaces its behavioral assertions.
- **Interpretation**: this baseline detects runtime, range, reset, and broad spectral regressions. It does not establish hardware fidelity or replace listening tests and module-specific assertions.
- **Next action**: follow the priority and acceptance criteria in [the central sound engineering audit](../sound-engineering-review.md).

## Individual Contract Audit (2026-07-30, complete)

- The worklet defaults now match the declarative panel defaults (0.8 on both
  channels); previously a direct DSP instance started at 1.0 while a rack
  instance started at 0.8.
- Signal ports explicitly accept and emit -10V to +10V DC-coupled signals.
  Both CV inputs retain their documented 5V normal, 0V-closed, 5V-unity
  linear response.
- CV slew state now initializes and resets to the 5V normal. This removes the
  unintended startup fade on an unpatched channel while retaining the 3ms
  smoothing after a real CV transition.
- Reset clears every stable buffer in place, restores CV normals, resets both
  slew filters, and clears the peak meters. Non-finite controls and samples
  fall back to safe neutral values rather than contaminating downstream DSP.
- Focused coverage now includes default consistency, voltage contracts,
  first-sample normalization, both channel/control paths, smoothing, LED
  decay, finite recovery, and complete reset.
- The strict 44.1/48/96 kHz by 128/512 matrix completes five scenarios with
  finite output, zero voltage flags, stable buffers, and a maximum diagnostic
  time below 0.139ms per block.

## 2026-11-29 panel spacing

### Implementation Plan

The v6 Chromium panel capture measured knob-body edges 14 px apart and jack bodies 4 px apart. The Factory skin adds a 1 px outer rim to knobs and output jacks. Try the shared row spacing first, preserving the control order and panel width. Check the bottom socket captions after the row reflows. Compare circular edge distances, including diagonal neighbors, in the Industrial light and dark themes. Check surrounding controls and captions, detect clipped or blocked targets, and retain the existing port and parameter IDs. [Panel styles](../../src/index.html)

Both Industrial captures retained 8 targets at 4 HP. The closest painted knob edges measured 12 px apart, and the closest jack edges measured 8 px apart. Both colors passed the panel-boundary, collision and target-center checks.
