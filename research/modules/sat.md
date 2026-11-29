# Stereo saturation

`sat` is a proposed 6 HP stereo effect for a drum bus, brass stem or final mix. The musical question is whether a ghost snare stays audible under a more solid backbeat at matched loudness. Compare with a unity-gain dry bus and with TAPE's color at a fixed setting. A recorded stereo input can feed all three versions.

## What distinguishes the modes

| Mode | Model to compare and behavior to measure |
| --- | --- |
| Tube | Start with an asymmetric transfer around a movable bias point. Subtract the transfer at the operating point so silence stays silent, then reject residual DC from driven material. Measure H2 and H3 over input level and both bias directions. The Culture Vulture manual documents bias and valve modes. Its sound depends on the operating point as well as harmonic balance. [Thermionic Culture, operating manual, §2.3](https://www.fullcompass.com/common/files/14252-Manual.pdf) |
| Tape | Compare a magnetic model with memory to a static soft clip followed by gentle HF loss and a broad head bump. Drive each with ascending and descending flux at the same instantaneous input, including two-tone bass and treble. Measure the history-dependent difference before the EQ. Fit the audible size and frequency of the bump at constant level so a bass boost cannot win on loudness. [Chowdhury, real-time analog tape model, DAFx (2019)](https://dafx.de/paper-archive/2019/DAFx2019_paper_3.pdf) |
| Overdrive | Compare pre-clipping bass shaping and post-clipping tone with the same nominal transfer applied flat. Test 60 Hz plus 1 kHz, then a centered kick under a stereo pad. Listen for intermodulation obscuring the pad. Pre-emphasis is a design choice for this console-inspired mode. [Yeh, Abel & Smith, distortion and overdrive models, DAFx (2007)](https://dafx.de/paper-archive/details/mIq7vlQKu6pUlF467vvhgw) |

## Proposed panel and signal path

- `inL/inR → outL/outR`, ±5 V audio. L normalizes to unplugged R. A cable carrying silence keeps R independent. Stereo-linked `drive`, `bias`, `tone`, `mix`, `output` and a three-position `mode`. Use 0–1 Drive/Mix, signed Bias/Tone with a neutral center, and a final Output trim with a unity mark. A peak indicator should reflect the post-trim signal. No external CV required by the initial brief. [DJ FILTER cable-presence handling](../../src/js/modules/dj-filter/index.js)
- Reserve headroom for the final trim and asymmetric peaks. Audition at least 2× and 4× oversampling with measured anti-imaging and decimation. Give the channels independent histories. Put the DC blocker after asymmetric processing on the wet path. Align dry and wet group delay where they mix and specify the latency at the dry endpoint. For correlated signals compare a linear mix against an equal-power mix at 50%. [Kahles, Esqueda & Välimäki, oversampling filters (2019)](https://aes.org/publications/elibrary/elibrary-page/?id=20485)

## Implementation Plan for 2026-11-28

1. Calibrate drive compensation per mode on a declared input, initially a 1 kHz sine at 2 V peak. Use a fixed compensation curve for each drive setting and leave Output as manual trim. Check extrapolation on 0.25 and 5 V peaks, then measure raw peaks, loudness, crest and rail time on the same stereo drum stem. Listen for preserved ghost-note contrast and center bass in mono.
2. Capture a left-only impulse, anti-phase bass, dense brass, positive/negative steady bias and silence after full drive. At neutral settings test dry gain, latency and longest phase cancellation at partial mix. Measure final DC per channel, stereo leakage, harmonic/intermodulation products and spurious tones against a converged high-rate reference. Time three simultaneous stereo instances in a busy browser rack.
3. Choose the least costly tape model that produces the intended audible memory under a blinded comparison. Specify calibration, mix latency, bias range, trim headroom and whether six HP fits the controls before moving to spec-ready. An existing public patch can supply a comparison stem. Adding this effect to that patch would be an explicit artistic change. [Evaluation procedure](../topics/evaluating-module-sound.md)

For the stereo drum-bus comparison, Universal Audio documents parallel Mix and linked controls as additions in its software adaptation of the Culture Vulture. Sweep the wet percentage on a centered snare with a wide room tail and check the center level and image at halfway. The hardware manual supplies the reference for bias behavior. Sources checked 2026-11-28. [Universal Audio, Culture Vulture manual, expanded features](https://help.uaudio.com/hc/en-us/articles/33542576197908-Thermionic-Culture-Vulture-Manual)

### Specification for implementation, 2026-11-28

On branch `module/upgrade-sat` in `.worktrees/upgrade-sat`, implement `sat` as a declarative 6 HP effect. Five small knobs occupy paired rows and the mode switch occupies its own row. Stereo audio jacks use the physical cable normal above, nominal ±5 V, with a post-output peak LED (`peak`, 5 V = full). All parameters are stereo linked. The chosen ranges and starting values are Drive 0–1 (0.35), Bias and Tone −1…1 (0), linear Mix 0–1 (1), Output −12…+6 dB (0), and Mode Tube/Tape/Overdrive (0/1/2, default 0). No existing patch references the new ID.

Use a biased soft transfer for Tube, a short first-order magnetization lag feeding the Tape transfer with treble loss and a mild bass lift, and bass attenuation before symmetric Overdrive. The magnetic approximation has bounded state and independent channel memory, unlike the more expensive physical hysteresis solver. It captures level history without implying a particular deck or valve calibration. Bias controls the operating point in Tube and the other models' clipping stage. Subtract the zero-input transfer for every bias setting. Calibrate nominal gain with a 2 V peak 1 kHz sine, aimed within 1.5 dB at centered bias/tone. Tone tilts around 1 kHz; Output is the manual final trim. Use filtered oversampling around the transfer, a 10 Hz DC blocker, and a delayed dry path aligned to resampler latency at **all** Mix settings. Mark dry latency in the guide. Preallocate audio, filter and delay state. At ±5 V, full dry and unity trim should reproduce the delayed input exactly. Reserve the final rail for exceptional peaks.

The SAT module demo puts a clocked drum stem through the stereo normal, allowing mode/mix comparisons at the same source level. Focused tests cover delay, gain calibration, biased even harmonics, folded partials, mixed polarity/anti-phase image, stereo isolation after patching R, full-scale bounds, deterministic reset and finite buffers. Validate with `npm test -- tests/dsp/sat.test.js tests/rack/module-contracts.test.js tests/research/module-queue.test.js`, patch format/catalog tests, `npm run audit:dsp -- --module sat --matrix --strict-voltage` and the full suite. Use the linked comparison procedure for listening and a separate worklet test for realtime cost.

## DSP Audit (2026-11-28)

The implemented path uses two cascaded 2× halfband stages and an aligned 36-sample dry delay (0.75 ms at 48 kHz). Drive compensation comes from a table of 2 V peak sine RMS values. Tape feeds a bounded, low-passed magnetization state back into its nonlinear transfer and rolls off treble after it. Overdrive cuts the bass before saturation. Mode weights and panel controls slew over 5 ms.

At 48 kHz, full Drive, neutral Bias/Tone and 0 dB Output, a 1 kHz, 2 V peak sine measured −0.006, −0.032 and −0.023 dB relative to nominal RMS for Tube, Tape and Overdrive. On a 10 kHz sine of the same amplitude, the largest off-harmonic bins were −64.3, −78.9 and −64.0 dBc. The focused Tube test checks total residual against the gain- and phase-aligned fundamental of a 16× reference. A connected silent R stayed silent, and 60 Hz anti-phase bass retained its polarity at 50% Mix. The 84 strict-voltage control scenarios passed. Three sample rates and two block sizes each completed 60 seconds of driven stereo audio, silence and reset. [Spectral, latency and routing tests](../../tests/dsp/sat.test.js) · [Long-duration stress fixture](../experiments/effect-bus-stress.mjs)

Using the same 2 V peak 10 kHz Tube fixture at maximum Drive, a single 2× stage gave −33.05 dBc total residual against the aligned reference. Cascading both stages gave −63.38 dBc. A production AudioWorklet profile in Chromium 149.0.7827.55 on an Apple M2 Max measured 1 ms p99 across 1,406 blocks at 48 kHz/128 frames, with a 2.667 ms deadline and 1 ms timer resolution. The graph ran VCO → three stereo SAT instances (one per mode) → TAPE → VERB → SHIMMER → COMP → OUT. All five panels kept their interactive controls inside their original widths in both the plain and factory skins.

### Hot bass output-servo plan, 2026-11-28

A 5 V peak, 50 Hz sine at full Drive and +6 dB Output, Tone −1 and Bias ±1 exposed about 0.116 V settled mean in Tape mode. The asymmetric excursion can require more than the existing 1 V of rail correction. Measure both signs across all modes after widening the servo's bounded correction range while retaining exact dry gain. [Output headroom criteria](../topics/dsp-upgrade-review.md#acceptance-criteria-for-implementation)

The final servo can correct up to 5 V. On this fixture all three modes pass the 2 mV limit at both polarities. With positive bias their means were below 0.000000002 V, including Tape with 66.7% of samples on a rail. The fully dry endpoint remains exact.

## Bias-step measurement

At 48 kHz with 128-frame blocks, a 4 V peak sine, full drive and wet mix, flat tone and +6 dB trim, switch Bias from +0.8 to −0.9 after two seconds. Measure whole cycles in each window. Across the three modes at 50 Hz and 1 kHz, the first 100 ms averaged +0.461 to +0.605 V. The following 100 ms averaged +0.00125 to +0.00165 V, and the last second of a two-second tail had less than 0.000001 V absolute mean. The bias step can produce a substantial low-frequency transient at these extreme settings. Measure sustained DC after the transition, and report the transient separately.

## Control spacing review, 2026-11-29

Use the shared knob-row spacing so five controls wrap naturally at 6 HP. Compare Industrial light and dark against release `1b3c5e7` at native size.

At 6 HP the closest gap between knob rims went from 2.00 to 8.00 CSS pixels. [Rack comparison](../topics/panel-layout-audit.md#industrial-knob-spacing)
