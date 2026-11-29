# Voltage Controlled Oscillator (vco)

## Hardware Reference
- **Based on**: [2hp VCO](https://www.twohp.com/modules/p/vco) / CEM3340 IC
- **Chip Datasheet**: [CEM3340 Designs - Electric Druid](https://electricdruid.net/cem3340-vco-voltage-controlled-oscillator-designs/)
- **ModularGrid**: [2hp VCO](https://www.modulargrid.net/e/2hp-vco)

## Specifications

### Features
- CEM3340-based analog oscillator architecture
- PolyBLEP anti-aliased waveforms
- Simultaneous triangle, sawtooth, and pulse outputs
- 1V/Oct tracking across 10+ octaves
- Hard sync input
- Linear FM input
- Pulse width modulation

### Power (Hardware)
- +12V: 27mA
- -12V: 24mA
- Depth: 42mm

### Controls
- **Coarse**: Base frequency (4.3Hz - 22kHz exponential)
- **Fine**: ±6 semitone detune
- **Glide**: Portamento time (0-100ms)

### Inputs
- **V/Oct**: Pitch CV (1V/octave standard)
- **FM**: Linear frequency modulation
- **PWM**: Pulse width modulation (0-5V maps to 5%-95% duty)
- **Sync**: Hard sync input (rising edge resets phase)

### Outputs
- **Triangle**: ±5V triangle wave
- **Ramp**: ±5V sawtooth wave (anti-aliased)
- **Pulse**: ±5V pulse/square wave (anti-aliased)

## CEM3340 IC Reference

### Original Output Levels
| Output | Level (±15V supply) | Level (±12V supply) |
|--------|--------------------|--------------------|
| Ramp | 0-10V (2/3 Vcc) | 0-8V |
| Triangle | 0-5V (1/3 Vcc) | 0-4V |
| Pulse | 0-13.7V (Vcc-1.3V) | 0-10.7V |

### Key Features
- On-chip temperature compensation (pins 1-2)
- High-frequency tracking compensation (pin 7)
- Hard and soft sync inputs (pins 6, 9)
- Linear FM input with bias network (pin 13)
- 1nF timing capacitor (low-leakage mica recommended)

## DSP Implementation

### Phase Accumulator
```javascript
// Core oscillator uses normalized phase [0, 1)
phase = (phase + freq / sampleRate) % 1;
```

### Frequency Calculation
```javascript
// V/Oct exponential conversion
const base = expMap(coarse, 4.3, 22000);  // Exponential knob
const freq = base * Math.pow(2, vOct) * Math.pow(2, fine / 12);
// Add linear FM
const finalFreq = Math.max(0, freq + fmValue * fmVoltsPerHz);
```

### PolyBLEP Anti-Aliasing

The PolyBLEP (Polynomial Band-Limited Step) algorithm reduces aliasing at waveform discontinuities:

```javascript
function polyBlep(t, dt) {
    // t = current phase [0, 1)
    // dt = phase increment per sample
    if (t < dt) {
        // Near start of period
        const x = t / dt;
        return x + x - x * x - 1;
    } else if (t > 1 - dt) {
        // Near end of period
        const x = (t - 1) / dt;
        return x * x + x + x + 1;
    }
    return 0;
}
```

### Waveform Generation

```javascript
// Naive waveforms (would alias)
let sawVal = 2 * phase - 1;           // -1 to +1
let sqrVal = phase < duty ? 1 : -1;   // ±1

// Apply PolyBLEP corrections
sawVal -= polyBlep(phase, inc);                    // One discontinuity per period
sqrVal += polyBlep(phase, inc);                    // Rising edge
sqrVal -= polyBlep((phase + 1 - duty) % 1, inc);   // Falling edge

// Triangle (no aliasing - continuous derivative)
const triVal = 4 * Math.abs(phase - 0.5) - 1;

// Scale to ±5V Eurorack standard
out = waveVal * 5;
```

### Hard Sync
```javascript
// Reset phase on rising edge of sync input
if (lastSync <= 0 && syncVal > 0) {
    phase = 0;
}
lastSync = syncVal;
```

### PWM Implementation
```javascript
// PWM CV (0-5V) maps to 5%-95% duty cycle
const duty = 0.05 + clamp(pwmVal, 0, 5) / 5 * 0.90;
const sqrVal = phase < duty ? 1 : -1;
```

## Anti-Aliasing Theory

### Why Aliasing Occurs
- Digital sampling creates mirror frequencies at Nyquist
- Sharp waveform discontinuities contain infinite harmonics
- Harmonics above Nyquist fold back as audible artifacts

### PolyBLEP Advantages
- Computationally efficient (simple polynomial)
- No pre-calculation required (unlike minBLEP)
- Better than wavetables for real-time modulation
- Slightly duller than minBLEP but acceptable quality

### Alternative Methods
| Method | Quality | CPU | Complexity |
|--------|---------|-----|------------|
| Naive | Poor | Low | Simple |
| PolyBLEP | Good | Low | Moderate |
| DPW | Good | Low | Moderate |
| minBLEP | Excellent | Medium | High |
| Wavetable | Variable | Low | Moderate |
| Oversampling | Excellent | High | Simple |

## DSP References
- [PolyBLEP Oscillator - Martin Finke](https://www.martin-finke.de/articles/audio-plugins-018-polyblep-oscillator/) - Tutorial with code
- [Antialiasing Oscillators - IEEE](https://ieeexplore.ieee.org/document/4117934/) - Academic paper
- [KVR Forum: PolyBLEP](https://www.kvraudio.com/forum/viewtopic.php?t=375517) - Discussion and variants
- [DAFX 2017: Efficient Anti-aliasing](http://www.dafx17.eca.ed.ac.uk/papers/DAFx17_paper_100.pdf) - Complex waveforms

## Hardware References
- [CEM3340 VCO Designs - Electric Druid](https://electricdruid.net/cem3340-vco-voltage-controlled-oscillator-designs/)
- [CEM3340 - Synth DIY Wiki](https://sdiy.info/wiki/CEM3340)
- [AS3340 Reissue - Alfa](https://www.alfarzpp.lv/eng/sc/AS3340.php)

## Potential Improvements
- Add soft sync mode
- Implement sub-oscillator output
- Add waveform mixing/morphing
- Through-zero FM for cleaner modulation
- Implement wavetable mode option

## Sources
- [2hp VCO Product Page](https://www.twohp.com/modules/p/vco)
- [ModularGrid - 2hp VCO](https://www.modulargrid.net/e/2hp-vco)
- [Electric Druid CEM3340](https://electricdruid.net/cem3340-vco-voltage-controlled-oscillator-designs/)

## DSP Audit (2026-07-11)

- **Runtime matrix**: deterministic stimulus completed at 44.1, 48, and 96 kHz with 128- and 512-sample blocks; outputs were finite and input/output buffer identities remained stable.
- **Before remediation**: `ramp` (audio) measured -4.60..8.64 V against -5..5 V
- **After remediation**: Frequency is capped at 45% of sample rate before PolyBLEP and outputs use ±5 V soft rails; strict matrix peak is 4.93 V.
- **Coverage**: Focused DSP coverage exists in `tests/dsp/vco.test.js`; the audit harness supplements rather than replaces its behavioral assertions.
- **Interpretation**: this baseline detects runtime, range, reset, and broad spectral regressions. It does not establish hardware fidelity or replace listening tests and module-specific assertions.
- **Status**: confirmed contract and range findings are resolved; broader listening and characterization work remains tracked centrally.

## Individual Contract Audit (2026-07-30, complete)

- V/Oct, linear FM, PWM, and Sync now explicitly declare their implemented
  voltage ranges and normals. V/Oct is safely bounded to -8..+8 octaves; Sync
  follows the app's >=1 V rising-edge standard instead of responding to any
  positive noise.
- PWM slew now initializes and resets at its 2.5 V / 50% normal. Reset clears
  all stable inputs in place, restores that normal, clears output/phase/sync
  history, and resets both slew states.
- The hard-sync and glide regressions now drive the stable typed buffers; the
  previous tests replaced inputs with scalar numbers and therefore did not
  exercise production DSP.
- A coherent 3.072 kHz / 16.384 kHz saw render measures reflected products at
  1.024, 4.096, and 7.168 kHz. PolyBLEP leaves 4.26% of the equivalent naive
  oscillator's combined alias power (-13.71 dB).
- Hard sync is tested at comparator boundaries and for deterministic phase
  restart. Its deliberately discontinuous reset remains a stronger
  high-frequency case than the free-running PolyBLEP waveform; a future
  arbitrary-phase minBLEP comparison could further refine that characteristic
  without changing the current hard-sync contract.
- The strict 44.1/48/96 kHz by 128/512 matrix completes all seven scenarios
  with finite output, zero voltage flags, stable buffers, and a maximum
  observed 4.926 V peak.

## Panel layout plan (2026-11-28)

The three performance knobs remain in one column. Waveform outputs and modulation inputs can sit in pairs. The baseline is the 4 HP panel in the November 28 rack capture. Check the 3 HP layout at native scale in both skins for complete labels, clear socket separation, and unchanged control hit sizes. The [rack renderer](../../src/js/ui/renderer.js) supplies the existing controls and bindings. This change is confined to panel presentation and retains the saved patch and audio contracts.

Chromium rendered the revised panel at 54 px (3 HP) with 10 control and socket targets. All four light/dark and skin combinations passed the bounds, overlap, and pointer-center checks. The [catalogue audit](../topics/panel-layout-audit.md) records the original and revised widths.

## Industrial control spacing plan (2026-11-29)

Keep all three pitch controls in one column. Offset the modulation inputs and wave outputs in two columns. In the native v6 reference, the closest knob pair (coarse/fine) had 12 px of clear space, and the closest jack pair had 0 px. Compare both Industrial appearances against the [module renderer](../../src/js/ui/renderer.js) at 18 px per HP. Measure closest painted-circle edges including diagonal and cross-row pairs, with 8 px as the dial spacing target. Check caption and socket visibility while retaining the existing rack width and patch bindings.

Native Chromium captures of the 3 HP panel in Industrial light and dark measured 12 px between knobs and 8.06 px between jacks at the closest pair. All 10 interactive targets stayed reachable and the panel contained every visible caption.
