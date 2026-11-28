# STRIP — console channel strip

## 2026-11-28 research and implementation plan

A single mono channel should move a voice forward, clear rumble and cut a 350 Hz buildup without managing multiple patch cables. SAT supplies dedicated coloration and DJ FILTER provides a bipolar low/high pass. Both differ from a fixed-order preamp and three-band console EQ. STRIP is a 4 HP effect.

The 4 HP panel places the preamp, filter and EQ controls in three rows of two knobs. The audio input and output sit together above the two modulation inputs.

The SSL E-Series hardware is a four-band desk EQ with shelf/bell outer bands and fully parametric mids. SSL also documents gain-dependent mid Q on the G-series EQ. Adapt these two control ideas to a smaller panel with one swept bell, two fixed shelves and no extra Q knob. The high-pass and EQ curves are independently specified digital responses, with no claim to reproduce a particular console circuit or measured transformer. A fixed-Q mid would be simpler, but a narrow deep notch and a broad gentle lift are both useful with one gain knob. [Solid State Logic, E-Series EQ module and hardware user guide, accessed 2026-11-28](https://www.solidstatelogic.com/products/e-series-eq-module) · [Solid State Logic, Super 9000 FAQs, EQ types and proportional Q, accessed 2026-11-28](https://support.solidstatelogic.com/hc/en-gb/articles/31174799666717-Super-9000-FAQs)

Implement unity-skirt shelves and a peaking EQ with reciprocal boost/cut in dB. The reference is Robert Bristow-Johnson's bilinear-transform digital EQ equations for shelf slope 1 and peaking Q. Use true center-frequency checks alongside points away from the peak. [Robert Bristow-Johnson and W3C Audio Working Group, Audio EQ Cookbook, 2021](https://www.w3.org/TR/audio-eq-cookbook/)

### Panel and voltage contract

| Stored control | Range and default | Effect |
| --- | --- | --- |
| gain | 0–1, .45 | Linear clean trim up to unity at .45, then progressively stronger rounded mic-pre saturation with nominal level compensation. |
| hpf | 20–300 Hz, 20 Hz | 12 dB/oct high-pass before EQ. |
| low | −12 to +12 dB, 0 | 80 Hz low shelf. |
| midFreq | 0–1, about .258 | Logarithmic 150–4000 Hz sweep. Default 350 Hz. |
| midGain | −12 to +12 dB, 0 | Broad near zero, narrower toward either extreme. |
| high | −12 to +12 dB, 0 | 8 kHz high shelf. |
| jacks and LED | in, gainCV, midFreqCV, out, peak | Mono ±5 V audio. Gain CV adds ±1 at ±5 V. Mid CV is 1 V/oct, bounded to 150–4000 Hz. Peak LED follows output. |

### Implementation Plan

Isolated flagship desk workspace. Oversample only the preamp transfer at least 2× and retain its fixed group delay at every gain position. HPF, low shelf, swept bell, high shelf, 10 Hz DC removal and ±5 V rails run at host rate. Use a finite-input guard, 5–15 ms knob smoothing, stable frequency interpolation during CV motion and static gain compensation. Retain enough output headroom to apply overlapping EQ boosts, then enforce rails without permitting rectified DC to accumulate. Write tests before DSP, plus a musician guide and **Test - Console Strip** factory patch. Its new ID has no saved-data migration.

Measure 20/80/350/1000/8000 Hz and band edges with quiet sinusoids. Verify center gain, opposite-band isolation and proportional bandwidth; target within 0.5 dB of the intended curve where the HPF and DC blocker are accounted for. Compare clean with high drive using normalized low harmonics, high-drive folded products with a coherent 7–10 kHz tone, clean/saturated group delay and 50 Hz rail-stress DC below 2 mV. Exercise CV endpoints, disconnect, sweeps, reset, nonfinite inputs, buffer boundaries and one minute at extreme gain/EQ/feedback. Run focused DSP, contract/catalog/patch tests, strict matrix, full suite and a real browser Worklet profile during integration.

## DSP Audit (2026-11-28)

The 2× preamp uses a fifth-order soft knee and a small operating-point offset. At 45% Gain its transfer is linear and unity. A 2.3 kHz split reduces high-frequency excitation into the nonlinear stage while returning a time-aligned treble component. The clean and fully driven low-level impulses both peaked at sample 24. The Butterworth high-pass and all three RBJ EQ sections run at host rate. The mid Q runs from .65 to 2.35 as absolute gain increases. All six knobs slew over 8 ms. DC removal follows the EQ and a separate correction loop removes asymmetric output-rail offset.

At 48 kHz a quiet sine sweep relative to the flat strip measured +6.000 dB at 80 Hz with Low +12, +6.000 dB at 8 kHz with High +12 and −12.000 dB at 350 Hz with Mid −12. A 350 Hz bell produced +0.84 dB at 700 Hz with Mid +3 and +1.12 dB with Mid +12, retaining a wider normalized bandwidth for the smaller boost. The 300 Hz high-pass attenuated 50 Hz by 31.02 dB and 100 Hz by 19.13 dB relative to the 20 Hz setting. A +1 V center CV moved a 350 Hz notch to 700 Hz.

A full-drive, 1 kHz/2 V peak sine measured +0.003 dB nominal RMS change, H2 −21.3 dBc, H3 −19.9 dBc and H5 −43.5 dBc. At 5 V peak the worst unintended in-band spur was −83.7 dBc for a 7 kHz input and −98.8 dBc for 10 kHz. These measurements use neutral EQ and unity calibration. Extreme shelf boosts can deliberately drive the final output against its rails. With simultaneous 7 and 9 kHz tones at 2.5 V peak each, the wanted 5 and 11 kHz intermodulation products were −28.12 and −29.45 dBc relative to 7 kHz. The same model at 8× and 16× host rate agreed within 0.04 dB on those lines. The production strip differed from 16× by 0.88 and 1.02 dB. The test selects only coherent components below host Nyquist and compares magnitudes independently of transport delay.

Six 60-second runs at 44.1/48/96 kHz and 128/512 frames combine full gain and boosts, a 50 Hz full-scale input, swept CV and 35% external block feedback for the first 30 seconds. The last 30 seconds use the centered sine alone. The final rail fraction was 40.5–40.6%, and the worst absolute mean over the final second was 3.60 pV. Every sample remained within ±5 V. The strict matrix passed all 78 scenarios.

**Test - Console Strip** plays a sequenced plucked string with a 350 Hz cut. On the same eight-second deterministic take at 48 kHz/128, 24-sample aligned dry and processed streams measured −28.59/−28.72 LUFS before matching. Sample peaks were .198/.207 full scale. A single gain per stereo take matched both to −20.00 LUFS for audition. Hardware nulls and listener preference were outside these measurements. [Focused tests](../../tests/dsp/strip.test.js) · [Repeatable measurement helpers](../../tests/measurements/channel-tone.js) · [Factory patch](../../src/js/config/patches/test-strip.js)

### 2026-11-28 audio-rate center CV repair — implementation plan

A 1 V impulse and subsequent silence at 48 kHz/128, Mid +12 dB, Mid F .5 and center CV alternating between −5 and +5 V at 700, 900, 1200 or 2400 Hz can drive the original transposed-direct-form bell into NaN. Previously stored delay samples are reused with rapidly changing coefficients. Clamping the output cannot repair a nonfinite filter state. The public center CV is an audio-rate 1 V/oct input; low-passing its voltage would change that contract.

Keep the HPF, shelves and preamp. Replace the bell's representation with the two capacitor-equivalent integrator states of a trapezoidal state-variable filter. Prewarp the same center frequency. With A = 10^(gain/40), choose damping 1/(A·Q) and add (A²−1)·damping times the band response to the direct signal to retain the cookbook's boost/cut response. Leave center CV sample-accurate and smooth the physical controls for 8 ms. Reproduce the four failing rates independently, check bounded decay to silence and recovery of subsequent audio. Compare static sine and impulse responses with the original implementation, repeat the strict matrix, 60-second extremes and the CPU measurements at rest and under CV. The new module has no deployed patches. [Andrew Simper, Cytomic, trapezoidal state-variable filter derivations](https://cytomic.com/technical-papers/) · [RBJ Audio EQ Cookbook, peaking transfer](https://www.w3.org/TR/audio-eq-cookbook/)

The trapezoidal bell passed all four previous crash fixtures at 44.1, 48 and 96 kHz. After an isolated 1 V impulse, the largest peak was 1.113 V; samples from 1–2 seconds were digital zero in every configuration. The next impulse was audible. Flushing the two filter states together below 10⁻²⁴ also prevents subnormal output during decay. Comparing 16 combinations of center position and gain against the original static bell at each rate, the largest sample difference on a 1 V impulse response was below 2.92 × 10⁻¹¹ V. The existing shelf, center frequency, boost/cut and proportional bandwidth measurements remain valid.

At 48 kHz/128 on an Apple M2 Max in Node 22, 4,000 warmed blocks with a 2 V peak, 387 Hz input and +12 dB mid boost cost 28.0/32.9/83.9 µs for p50/p95/p99 at fixed center. A 900 Hz ±5 V square CV cost 28.6/33.3/81.4 µs; a 900 Hz ±5 V sine updating the frequency on nearly every sample cost 32.7/37.8/76.2 µs. All 78 strict matrix cases and the six 60-second feedback/CV/rail captures passed again with ±5 V peak, 40.5–40.6% of final samples on the rail and a worst settled absolute mean of 2.8 pV. [Regression fixtures](../../tests/dsp/strip.test.js)
