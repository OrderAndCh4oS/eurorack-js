# Stereo analog filter

`analog-vcf` is a proposed 8 HP filter. The first comparison is an accented acid bass line whose resonance changes character as the input level rises. The second is a held stereo brass fifth whose low end survives a resonance sweep. Today's VCF already has four stages and saturating feedback. Use two instances as the stereo baseline. DJ FILTER supplies a second baseline for the state-variable response. [Current VCF](../../src/js/modules/vcf/index.js) · [DJ FILTER](../../src/js/modules/dj-filter/index.js)

## Circuit evidence

| Mode | Evidence and design consequence |
| --- | --- |
| Diode | Roland's TB-303 schematic and Stinchcombe's analysis show a four-pole diode ladder with unequal capacitors. Trace the small-signal response at several cutoff settings, then measure driven resonance and asymmetry. Use “Diode” on the panel. A single nominal slope cannot specify this response. [Roland TB-303 service notes, main board (1982)](https://www.synfo.nl/servicemanuals/Roland/ROLAND_TB-303_SERVICE_NOTES.pdf) · [Tim Stinchcombe, diode ladder analysis and plots](https://www.timstinchcombe.co.uk/index.php?pge=diode) |
| Ladder | D’Angelo and Välimäki derive a nonlinear four-stage transistor ladder including an explicit current-sample feedback solution. Compare that solution with a bounded iterative reference through a driven sweep. Track passband loss, resonance frequency and the amplitude where saturation sets in. Expose any extra bass compensation as an intentional voicing choice. [D’Angelo & Välimäki, nonlinear Moog ladder, equations and sound examples (2014)](https://research.spa.aalto.fi/publications/papers/ieee-taslp-2014-moog/) |
| SEM | The original SEM control continuously crosses LP, notch and HP, with BP available separately. Use a two-integrator state-variable model. Verify LP/HP polarity through the notch and BP behavior at resonance. Determine the drive placement from the response of this circuit. [Oberheim SEM-1A instruction manual, filter controls](https://anaphonic.com/wp-content/uploads/oberheim_sem_om.pdf) · [Tom Oberheim, instrument history](https://www.tomoberheim.com/historical-products) |

## Proposed panel and signal path

- Stereo `inL/inR → outL/outR`, ±5 V audio. An unplugged R takes L. A connected silent R stays silent. Both channels use identical controls and independent integrators, resampler histories and output DC blockers. No gate or clock. Use a shared activity indicator if the panel fit permits.
- `cutoff` runs exponentially from a proposed 20 Hz to 20 kHz with a sample-rate guard. `cutoffCV` at `cvAmt` +1 tracks 1 V/oct, at −1 inverts, and at 0 has zero influence. Proposed `resCV` and `driveCV` add their voltage divided by 5 to the associated 0–1 controls before clamping. All three inputs accept bipolar ±5 V with a 0 V normal. `mode` selects the topology. `response` selects the SEM morph and BP detent. Use the native LP on both ladder modes.
- Scale Eurorack volts to a documented internal drive reference. Place nonlinearities at the modeled stages, solve feedback within each oversample and decimate with an explicit anti-alias filter. Apply a 10 Hz blocker on each output with measured headroom at the last limiting stage. Compare 2× and 4× at equal cutoff and resonance against a converged higher-rate render. Smoothing panel changes must still permit audio-rate cutoff CV. [Kahles, Esqueda & Välimäki, oversampling filter comparison (2019)](https://aes.org/publications/elibrary/elibrary-page/?id=20485)

## Implementation Plan for 2026-11-28

1. Record the dry saw and cutoff-envelope stems for the acid phrase, and stereo ENSEMBLE for brass. Replay identical inputs for every topology and the current VCF with measured cutoffs aligned. At 0.1 V, 1 V and 5 V peaks trace response, bass level at 55 Hz, resonance peak, harmonics and onset of oscillation. Audition a matched bass phrase to decide how much compensation keeps the note audible without making the driven examples louder.
2. Test octave sweeps, a note held as resonance crosses onset, opposite-polarity stereo, patched silence on R, mode changes mid-tail and a full-range agent sweep. Check solver residuals under the worst cutoff/drive combination, post-rail DC, isolated aliased tones, per-channel delay and p99 cost for multiple stereo instances. Profile the brass and acid patches at 48 and 96 kHz. Record the convergence limit, fallback, DC result and CPU margin before selecting a solver.
3. Settle resonance scaling, stage drive calibration, mode-transition tail behavior and 8 HP patchability at normal rack zoom before marking this module spec-ready. The new ID is opt-in. Keep legacy VCF routing and sound available to all 22 published patches that use it. [Public exposure and measurement method](../topics/dsp-upgrade-review.md#exposure-in-public-patches) · [Module evaluation procedure](../topics/evaluating-module-sound.md)

For a reproducible audio-rate cutoff reference, the ladder authors publish the dry 440 Hz input, several digital designs and a circuit simulation at 96 kHz. Their two cutoff-modulation rates are approximately 146.67 Hz and 1,320 Hz. Use those settings to compare sidebands and resonance under fast modulation, then return to the matched acid and brass phrases to judge the proposed voice. [D’Angelo & Välimäki, listening examples and stimuli](https://research.spa.aalto.fi/publications/papers/ieee-taslp-2014-moog/)

### Implementable specification, 2026-11-28

Use separate independent stereo channels on an 8 HP panel. Controls are Cutoff (0–1, default 0.55, 20 × 1000^knob Hz, capped at 0.45 times the host rate), Res (0–1, 0.3), Drive (0–1, 0.2), CV Amt (−1 to +1, +1), Mode (0 Diode, 1 Ladder, 2 SEM), and SEM Response (0 LP, 0.375 notch, 0.75 HP, 1 BP, continuous between). Indicate output activity. Keep the panel's cutoff slew separate from the sample-rate CV. Use the stereo/CV port names and normal voltages above. A newly patched silent right input can carry the previous right tail until it decays.

Model Diode and Ladder as four trapezoidal one-poles. Diode uses an unequal first pole and unequal positive/negative transfer curves, whereas Ladder uses identical odd-symmetric stages. Scale audio by 1/5 before drive. Use a differentiable saturator at every stage, calibrated drive of 1–5× and current-sample global feedback. Take at most three Newton updates, using the exact derivative of the stage cascade, with a bounded bracket. Limit feedback to 4.4 for Ladder and 4.1 for Diode, with modest passband compensation (up to 2×). These are rack voicings. The resonant stages need an excitation to ring. The unequal-pole model approximates the diode circuit's response rather than simulating its individual components. SEM uses a driven trapezoidal state-variable core, with feedback saturation in the band integrator and LP/HP sharing polarity through the notch. Limit resonance to damping 0.12 and keep the topology change bounded by a 4 ms fade through silence and a state reset at the midpoint. Start with matched 2× FIR interpolation/decimation, compare the 4× candidate on full-spectrum aliases and keep a late 10 Hz DC blocker per side. The other two modes retain their native LP regardless of SEM Response.

On branch module/upgrade-analog-vcf in .worktrees/upgrade-analog-vcf, add the single built-in, category filter, its module guide and an automatically playable saw/clock-envelope factory demo. First test the individual controls, 1 V/oct access, identical normalled L/R, a connected silent right, independent tails, rails, reset and response modes. Compare 55 Hz, near-cutoff, and above-cutoff coherent tones in all topologies, and use a 60 s driven sweep followed by settled DC. Run the focused module and registration/patch contract suites, strict voltage matrix and npm test. The factory patch makes the dry source and filter cutoff movement available for replay. Instrumental preferences and hardware equivalence need a listener and hardware reference.

## DSP Audit (2026-11-28)

The first Diode stage runs at twice the nominal integrator rate, reflecting the TB-303's half-size bottom capacitor. A normalized, smoothly biased saturator at all four poles produces even harmonics. The hardware's coupling-capacitor feedback poles lie outside this model. The bounded Newton solver, at full resonance and drive with a ±5 V 7-sample square pattern and 1,320 Hz cutoff modulation, processed 256,000 oversamples per mode at 48 kHz. The maximum normalized residual was 0.000000998 in Diode and 0.000000999 in Ladder. [Stinchcombe's circuit analysis, accessed November 28, 2026](https://www.timstinchcombe.co.uk/index.php?pge=diode)

The initial fixed 2× candidate met a 13 kHz spur check while producing stronger aliases at other frequencies. Each input now has a 19 kHz RC pole before the nonlinear stages. Matched FIR halfbands place the nonlinear solver at 176.4/192 kHz on the standard 44.1/48/96 kHz rack rates, with 4× processing at 44.1/48 and 2× at 96. A 24 kHz Butterworth output pole pair at wide host rates suppresses the ultrasonic halfband transition. At 48 kHz, a 4 V peak, 7 kHz sine at 16 kHz cutoff, Res 0.35 and full Drive measured −120.9/−119.7/−94.8 dBc at the 13 kHz fold in Diode/Ladder/SEM HP. On 96/192 kHz hosts, the legal 21 kHz third harmonic differed by 0.22/0.22/0.62 dB between those rates.

A second fixture used a 3 V peak sine at 7 or 10 kHz, Cutoff 0.975, Res 0.35, Drive 1 and SEM Resp 0.75. After 0.7 s of warm-up, the coherent 100 ms output was projected onto every possible folding bin through host Nyquist. The grid spacing is 100 Hz at 44.1 kHz, and 1 kHz at 48 and 96 kHz. Each cell gives the strongest nonharmonic product in dBc for the 7/10 kHz inputs.

| Host rate and model | Diode | Ladder | SEM HP |
| --- | ---: | ---: | ---: |
| 48 kHz, initial 2× candidate | −52.3 / −37.6 | −48.7 / −33.0 | −34.2 / −38.0 |
| 44.1 kHz, released | −85.4 / −61.6 | −86.1 / −60.7 | −90.0 / −73.0 |
| 48 kHz, released | −70.8 / −67.5 | −93.4 / −65.7 | −97.5 / −80.4 |
| 96 kHz, released | −90.7 / −67.5 | −93.4 / −65.9 | −82.9 / −71.1 |

To reproduce the level and response comparison, select low-pass, 48 kHz, 1 kHz cutoff, Drive 0.7 and Res 0.85. Measure the fundamental after 0.8 s warm-up over 0.2 s of coherent sine. At cutoff the gain fell as the input increased, with clearly different harmonic spectra. For the 1 V input Diode’s second harmonic measured −21.7 dBc, alongside a third harmonic of −42.1 dBc. Ladder and SEM measured third harmonics of −53.3 and −29.3 dBc. At 55 Hz with a 0.1 V input, raising Res from 0 to 1 changed fundamental gain by −8.1 dB in Diode, −8.9 dB in Ladder and +0.04 dB in SEM.

| Input and peak | Diode gain | Ladder gain | SEM LP gain |
| --- | ---: | ---: | ---: |
| 1 kHz, 0.1 V | +10.4 dB | +13.3 dB | +14.0 dB |
| 1 kHz, 1 V | +1.2 dB | −1.2 dB | +7.9 dB |
| 1 kHz, 5 V | −11.4 dB | −13.9 dB | −3.4 dB |
| 4 kHz, 0.1 V | −33.1 dB | −38.4 dB | −18.0 dB |

Each mode processed 60 seconds of 4.7 V peak 55 Hz plus 0.3 V DC, opposite polarity on R, at full feedback and drive with ±5 V cutoff modulation at 1.125 Hz. No samples reached ±5 V. Peak levels were 2.876 V Diode, 2.274 V Ladder and 3.563 V SEM. Switching to constant +0.25 V for four seconds gave settled means within 0.056 mV over the final two seconds. Ladder maintained a 0.257 V RMS self-oscillation. The other two outputs settled to numerical silence. Unit regressions cover octave tracking, all response landmarks, stereo isolation and inserting/removing a right cable mid-tail. The 44.1/48/96 kHz × 128/512 audit passed finite, voltage and stable-buffer checks.

A mono-normalled filter evaluates identical left/right state once. Connecting R snapshots its entire filter history, including both FIR stages, before the channels diverge. On an Apple M2 Max, macOS 14.6.1, Chromium 149.0.7827.55, the production processor ran the factory phrase for 2.5 seconds after warm-up. The worklet timer resolved whole milliseconds. No module errors occurred. Browser layout checks placed every jack and control inside the 8 HP panel in both skins.

| 128-frame worklet graph | 48 kHz p50/p95/p99 | 96 kHz p50/p95/p99 |
| --- | ---: | ---: |
| One filter, mono-normalled | 0/1/1 ms | 0/1/1 ms |
| Six filters, mono-normalled | 1/1/1 ms | 0/1/1 ms |
| Six filters, separate saw and triangle per L/R | 1/2/2 ms | 1/1/1 ms |

Run `node research/experiments/analog-filter-comparison.mjs DIRECTORY` to export the dry takes, two legacy VCFs and three stereo topology renders. The four-second acid phrase required whole-pair RMS corrections of +6.74/+7.05/+3.27 dB relative to legacy for Diode/Ladder/SEM. On ENSEMBLE's held stereo brass fifth these were +0.73/+1.72/−4.17 dB. Each phrase uses common headroom after matching. Listener preference and hardware listening comparison are pending.

## Panel layout review

Use 6 HP. Give Cutoff a centered row above two pairs of 28 px knobs. Group the jacks into three horizontal rows for stereo input, cutoff/resonance/drive modulation and stereo output.

## 2026-11-30 stereo filter processing

### Implementation Plan

PYRRHIC drives a true-stereo low-pass SEM and mono-normalled Ladder at 48 kHz. The stereo solver repeats gain and damping preparation in both channels and substeps. Compare exact shared coefficients and stable numerical evaluation of the same nonlinear transfers against the released implementation. Retain four oversamples at 48 kHz, two at 96 kHz, both SEM Newton corrections, independent channel state and complete FIR histories on right-jack transitions. Lower oversampling previously raised the 10 kHz SEM folding product to −38.0 dBc and is unsuitable for this CPU work.

Capture released stereo output with independent 3 V input signals, audio-rate cutoff/drive/resonance changes and switched responses across all modes. Compare output to the reference across 44.1, 48 and 96 kHz, and exercise the retained folding, self-oscillation, normalization, reset and rail regressions. Time the full 48 kHz/128-frame callback with both inputs physically connected and repeat with the mono Ladder. Keep the saved patch contract and front panel intact. [Filter measurements](#dsp-audit-2026-11-28) · [Evaluation method](../topics/evaluating-module-sound.md)

### Results

The two sides now share the host-sample gain, feedback coefficient and SEM denominator. The SEM Newton step cancels its common rational denominator before division. It can finish after the first correction when another correction could change the high-pass output by less than 10⁻¹⁶ in exact arithmetic. The scalar residual has a slope of at least one and its second derivative has magnitude below twice the integrator coefficient. The original cutoff map, saturation functions, FIRs, ladder iteration and both independent stereo histories remain in use. An alternative cutoff exponential caused microvolt differences over long high-feedback Diode passages and was discarded. [Control coherence, response and alias regressions](../../tests/dsp/analog-vcf.test.js)

At each of 44.1, 48 and 96 kHz, the released and optimized implementations produced identical stereo float32 output for 1,400 × 128 frames per topology. The comparison included cutoff, resonance and drive CV, a changing SEM response, distinct left/right tones and excursions into silence. The strict voltage matrix passed all 84 scenarios. At 48 kHz on an M2 Max with Node 22, 18 alternating batches of 64 calls after 300 warm-up calls measured mean thread CPU of 352→309 µs for the stereo SEM at PYRRHIC settings. Both implementations used the same shared halfband. Mono Ladder means of 396→402 µs and medians of 320→314 µs varied in both directions under contention. The measured filter gain belongs to the stereo SEM.
