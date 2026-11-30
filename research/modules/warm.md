# WARM — stereo warming processor

## 2026-11-28 research and implementation plan

A drum bus needs parallel weight, an external kick can duck both sides, and the roughest color should sustain a recognizable square-edged note. The current SAT has three colors and COMP supplies a dedicated dynamics processor. Neither owns this compressor-before-distortion signal path or an independently keyed stereo detector. WARM is a 6 HP effect.

OTO's manual describes a gentle soft amplifier, a MOSFET circuit with an asymmetric transfer, a symmetrical clipper and a comparator. It also shows a mono-normalled audio input, linked dynamics, an external key, a one-control compressor and 12 dB/oct high cut. Listen to the manufacturer's 808 Square and lightly compressed 808 examples for the difference between flattening a transient and changing its waveform. We use these as behavior references. OTO lists Flat/75/150/300 Hz low cuts, selectable timing and reverse ratios. This instrument places Off/40/80/150/300 Hz before the detector and uses fixed musical timing and positive ratios. Comparator transitions are rounded to control digital foldback. The manual gives a 20 Hz lower high-cut limit and the current product page gives 10 Hz. Our useful range starts at 70 Hz. [OTO Machines, BOUM User Manual, 2017, pp. 2–4, 8–15](https://www.otomachines.com/wp-content/uploads/2017/04/BOUM_USER_MANUAL.pdf) · [OTO Machines, BOUM product description and four audio examples, accessed 2026-11-28](https://www.otomachines.com/product/boum/)

Use squared, exponentially averaged voltage for true RMS sensing on a steady sine. One linked gain controls both channels and a soft knee introduces gain reduction gradually. An external silent key must disable internal detection. RMS sensing and a logarithmic knee follow the design alternatives discussed by Giannoulis et al. A peak-only detector was rejected because it would suppress short percussion differently. [Giannoulis, Massberg and Reiss, Digital Dynamic Range Compressor Design, JAES, 2012](https://eecs.qmul.ac.uk/~josh/documents/2012/GiannoulisMassbergReiss-dynamicrangecompression-JAES2012.pdf)

### Panel and voltage contract

The compact panel places Drive, Comp and Hi Cut above Gate, Mix and Level. Three labeled jack rows keep the stereo inputs and Key together, the three CV inputs together, and the stereo outputs together. Check both skins at the standard knob and jack sizes, with all color options visible at the rack's 9 px menu size. Saved patches address each port by ID.

| Stored control | Range and default | Effect |
| --- | --- | --- |
| drive | 0–1, .25 | Excitation ahead of the selected color. |
| distType | Boost, Tube, Fuzz, Square, default Boost | In order, soft symmetric saturation, biased even harmonics, tighter symmetrical clipping and high-gain comparator-like limiting. |
| comp | 0–1, 0 | Linked RMS soft-knee compression, increasing ratio and decreasing threshold with restrained automatic makeup. |
| hiCut | 0–1, 1 | Clockwise opens the 12 dB/oct Butterworth low-pass from 70 Hz to 20 kHz, limited below Nyquist. |
| loCut | Off, 40, 80, 150, 300 Hz, default Off | First-order high-pass before internal detection and drive. |
| gate | 0–1, 0 | Off at zero. Higher settings raise the linked closing threshold. Smoothed release suppresses quiet tails. |
| mix, outLvl | 0–1 each, 1 and .8 | Linear dry/wet then level. .8 is unity. Zero output mutes. |
| jacks and LED | inL/inR, sidechain, driveCV/hiCutCV/mixCV, outL/outR, gr | ±5 V stereo audio, L normalled to unpatched R. External ±5 V audio keys only the compressor. CV ±5 V adds ±1 to each normalized control. GR indicates gain reduction. |

### Implementation Plan

Isolated flagship desk workspace. Implement a self-contained effect, reuse the rack's halfband resampler only around nonlinear color. Match dry delay to the FIR group delay, retain the same delay for all colors, use independent stereo filter state and a shared detector. All panel controls and changes of color slew over 5–15 ms. Keep audio/CV buffers fixed and processing free of allocations. Calibrate levels statically against 2 V peak, 1 kHz sine RMS so mode switches do not act as arbitrary gain controls. DC-block the wet path around 10 Hz, bound ±5 V after mixing, correct asymmetric output-rail offset. Phase from the purposeful low/high cuts remains audible at mid mix. Dry-only passes bounded unprocessed audio at unity.

Write tests first for mono normal versus cabled silence, stereo isolation, linked RMS and external key, four distinct harmonic signatures, low/high cut and gate behavior, trim/CVs and reset. Compare dry pulse latency and open-path mid mix to the linear combination. Check high-drive 7–10 kHz alias bins and intentional low-tone harmonics, a 50 Hz full-scale asymmetric sine with extreme trim for absolute mean below 2 mV, rail bounds and 60-second modulation/feedback stress. Run focused DSP/contract/catalog/patch tests, strict DSP matrix, full suite and browser Worklet profile during integration. Factory demo **Test - Stereo Warming Unit**. No old patch data needs changes.

## DSP Audit (2026-11-28)

Only the four waveshapers run at 4×. The two FIR stages add 36 host samples. At 48 kHz both the unity dry impulse and a low-level open Boost impulse peaked at sample 36. The internal 50% blend agreed sample-for-sample within 20 µV with the sum of independently rendered endpoints at 50 Hz, 1 kHz and 8 kHz. The shared 8 ms RMS integrator feeds a 6 dB knee with attack/release of 7/115 ms. At full Comp the threshold is −27 dB relative to 5 V RMS, ratio is 10:1 and makeup is +6 dB. Gate uses a separate detector and 3/55 ms opening/closing times. The asymmetric Tube stage and output rails each receive DC correction.

At 48 kHz, full drive, full wet, open filters, compression/gate off and unity Level, coherent 1 kHz/2 V peak tones produced the following. Spur measurements use the largest unintended bin in the host passband, relative to the fundamental. A 10 kHz tone's 20 kHz second harmonic is legitimate.

| Color | Nominal RMS change | H2 / H3 / H5 in dBc | 7 kHz / 10 kHz worst spur, 5 V peak |
| --- | ---: | ---: | ---: |
| Boost | −0.007 dB | below −140 / −24.2 / −46.6 | −106.2 / −86.1 dBc |
| Tube | −0.112 dB | −11.7 / −23.2 / −47.6 | −61.1 / −65.2 dBc |
| Fuzz | −0.199 dB | below −140 / −14.7 / −29.0 | −84.3 / −81.8 dBc |
| Square | −0.083 dB | below −140 / −10.7 / −17.4 | −88.7 / −83.2 dBc |

The harder colors gently reduce treble excitation ahead of shaping. A topology-preserving first-order split gave nearer agreement with the high-rate two-tone reference than a matched-pole split; both run at host rate. Tests drive 7 and 9 kHz simultaneously at 2.5 V peak per tone and project the 5 and 11 kHz intermodulation lines from 1×, 8× and 16× host-rate renders of the same full model. Magnitude projection selects the reconstructed in-band components and removes transport-phase dependence. For these two lines the 8× and 16× references agree within 0.08 dB and the production renderer stays within 0.6 dB of 16× across all four colors. These are stimulus-specific measurements.

Six 60-second captures at 44.1/48/96 kHz and 128/512 frames combine opposing stereo 50 Hz excitation, 35% external block feedback, drive/filter CV and repeated color switching for 30 seconds. The final 30 seconds hold Tube at Drive .15, wet Level 1. The left output spent 23.3–23.5% of its last second on a rail; the worst absolute mean on either channel was 3.15 nV. Both channels stayed inside ±5 V. The strict matrix also passed all 132 scenarios.

**Test - Stereo Warming Unit** sends unequal snare and hi-hat levels to the two sides, with the kick patched separately to Key. An eight-second deterministic factory render at 48 kHz/128 compared the same stereo input delayed 36 samples with its processed output. Original dry/wet levels were −24.34/−26.11 LUFS, with sample peaks of .450/.492 full scale. A single gain per stereo take matched both to −21.89 LUFS for audition. Listening preference and measured hardware matching require separate listening sessions. [Focused tests](../../tests/dsp/warm.test.js) · [Repeatable measurement helpers](../../tests/measurements/channel-tone.js) · [Factory patch](../../src/js/config/patches/test-warm.js)

### Partial wet rail recovery plan, 2026-11-28

The 10 Hz rail-offset servo originally integrated the difference between delivered voltage and the unlimited dry/wet target. At 10% Mix and maximum Level, a sustained ±5 V input can put the dry contribution alone beyond an output rail. Correcting that unattainable target stores a voltage that outlasts the input. Exercise both polarities for two seconds at 48 kHz, release to silence, observe the left output after 150 ms, and keep a separately cabled silent right isolated. Repeat full-wet/dry automation after the sustained input. Preserve the full-wet asymmetric drum-bus DC test, dry-only transport and nominal mid-mix response. Compare a physically bounded, wet-only correction to adding a global AC coupling stage that would erase legitimate DC from the dry signal.

A ten-second +5 V input at maximum Level and Mix .1 left +3.69 V on an otherwise silent output 100 ms after release, and +2.10 V after one second. Negative polarity produced the mirror image. The correction now subtracts the rail error attributable to dry audio alone, bounds its memory to the wet fraction's available voltage, and follows the 10 Hz recovery time in output-voltage units. On the same release at 48 kHz, the maximum in the 140–150 ms window was 0.006 mV with Mix held at .1, 0.769 mV when moved to full wet, and below 0.001 mV when moved to dry. A separately cabled silent right channel stayed at zero. The fully wet 60 s DC stress, 36-sample dry delay, centered parallel mixes and all four harmonic fingerprints still pass. [Polarity, mix and silence regressions](../../tests/dsp/warm.test.js)

An isolated 1 V impulse previously produced 12,708 subnormal Float32 output samples, with the final nonzero sample at 1.55 s. Clearing inaudibly small filter and detector state at block boundaries gave zero subnormals, exact silence and a working second impulse. Dry samples that fall in the normal Float32 range retain their original values at unity.

## 2026-11-30 PYRRHIC drum-bus CPU plan

The stereo drum room feeds Tube with both audio inputs connected and BD9 on Key. The linked RMS knee maps level to dB at each sample and the two color channels each evaluate four transfer samples through matched halfband FIRs. Keep all four nonlinear samples, the 36-sample dry alignment, stereo link, the asymmetric tube bias, the output servo and each panel/CV transition. Compare an algebraically factored compressor knee and high-precision transfer mapping to native Math.tanh. Evaluate a compiled color kernel only if the complete callback including buffer handling justifies its integration and loading cost. Do not change the serialized patch, panel, color or knee tuning.

Use the released WARM output for an independent, level-matched numerical comparison with a stereo 48 kHz key-driven passage and silence, then sweep each color, drive, gain, cutoff and mix, switch keys and reset with multiple block sizes. Check the prior overload recovery, spectral and voltage tests. Measure actual 128-frame stereo callback time after warm-up. [WARM calibration and controls](#panel-and-voltage-contract) · [Processor timing and evaluation](../topics/evaluating-module-sound.md)

### Initial native transfer trial (superseded)

The prototype shared TAPE's compiled Rust halfband FIRs and double-precision tanh evaluator. Each WARM owned its FIR histories and private linear memory. JS wrote the four slopes, four gains and current mode directly into that memory when the smoothed drive/color changed. Both channels retained the 4× path and 36-sample dry alignment. Hosts without WebAssembly used the existing JS color stage. The linked compressor reused unchanged knee limits and makeup gain, and compared RMS power in linear units before calculating dB demand. [Native/fallback, switching, key and reset tests](../../tests/dsp/warm.test.js)

Across 44.1, 48 and 96 kHz, the native processor matched 1,075,200 released float32 samples exactly under stereo input, an independent percussive key, all four colors, drive/mix/cutoff CV, changing compression, gate and silent tails. The strict voltage matrix passed 132 scenarios, and the focused suite passed 22 cases including a forced JS fallback during rapid switches. At 48 kHz/128 frames with PYRRHIC settings, 300 warm-up blocks and 18 alternating 64-call batches on an M2 Max running Node 22 measured 85.3→46.5 µs mean elapsed time and 84.6→46.1 µs mean thread CPU per stereo block. The released source in this comparison also used the new shared JS halfband, so this measures the additional WARM improvement.

## 2026-11-30 exact color and quiet-tail plan

The released Tube transfer subtracts `Math.tanh(0.72)` from `Math.tanh(x + 0.72)`. Its near-silence result is the difference of two close numbers. Rounding the two nonlinear values differently in the compiled approximation changes some float32 tail samples in Test – Stereo Warming Unit. Keep the exact host transfer for all four colors and retain the compiled, double-precision 4× FIR histories. Compare this division of work with running the entire released JS path. Use the original compressor gain exponent when reduction is active. Check individual output bits on very small bipolar signals, fades, reset and a 24-second render of the factory patch, then measure the complete callback with PYRRHIC settings. Both paths must keep the existing dry alignment, switch fades, normals and stereo compression.

The near-silence regression failed on the original native transfer and passes with the host transfer between the two native FIR stages. The combined TAPE/WARM program is 9,744 bytes. Native and fallback WARM now agree exactly through all four modes, interrupted fades, sidechain changes and reset. A separate comparison against `7fc027d` matched all 1,075,200 output samples across 44.1, 48 and 96 kHz. All 132 strict voltage scenarios and all 67 WARM, TAPE and shared-kernel tests passed. [Native FIRs](../../wasm/dsp-kernels/warm.rs) · [Tube quiet-tail regression](../../tests/dsp/warm.test.js)

At 48 kHz with 128-frame blocks on an M2 Max, a warmed three-way comparison used PYRRHIC WARM settings, synthetic stereo and key inputs, 500 warm-up blocks per implementation and 24 interleaved batches of 96 measured blocks. Median elapsed time for the whole callback was 86.44 µs for revision `7fc027d`, 76.67 µs for the current JS fallback and 53.66 µs for the compiled FIR with exact host transfer. Median thread CPU was 85.74, 75.99 and 53.23 µs respectively. Independent, fixed-seed, 24-second renders of Test – Stereo Warming Unit and the complete PYRRHIC rack matched every released module port and every stereo output byte, including all WARM tails.
