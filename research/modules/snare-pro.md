# Snare Pro

## Circuit and listening reference

The TR-909 service notes describe two VCOs with different capacitor values in the drum path and separate high- and low-passed noise in its snappy path. Accent changes the high-frequency contribution. The original front panel exposes Tune, Tone and Snappy. Tiptop's SD909 extends the section with noise and dedicated controls. This model's 1.55 frequency ratio, air branch, independently triggered rim resonances, velocity response and decay ranges are calibrated software choices. [Roland, TR-909 service notes, analog voice generators (1984)](https://www.polynominal.com/site/studio/gear/drum/roland-tr909/roland-tr909-service-manual.pdf) · [Roland, TR-909 owner's manual, individual sound controls (1983)](https://cdn.roland.com/assets/media/pdf/TR-909_OM.pdf) · [Tiptop Audio, SD909 and RS909 modules/demos (accessed 2026-11-28)](https://tiptopaudio.com/909-2/)

The existing SNARE Shell already combines shell, wires, stick and velocity. Use the same alternating snare accents as a baseline. Snare Pro should let the wires outlast a short head, or leave a pitched head behind a clipped wire burst. An independent high-Q rim pair should cut through the ghost notes without taking over the shell. A one-shot recording or additive noise sample cannot independently articulate those gestures.

## Implementation Plan (2026-11-28)

New built-in `snare-pro`, category voice, 6 HP, isolated flagship drum workspace. Six 0–1 controls with defaults Tune .45, Body .50, Snappy .54, Wire Decay .40, Tone .50, Drive .27. Public keys `tune body snappy wireDecay tone drive`. Normal `trig` and `rimTrig` inputs fire independently at ≥1 V from below. Simultaneous edges excite both. Held gates fire once. Each strike latches `vel` (0–10 V, 10 V normal), changing its amplitude and high frequency energy. Zero velocity adds no strike. `tuneCV` ±5 V uses 1 V/octave. `snappyCV` and `wireDecayCV` add ±5 V to the knob range, all normals 0 V. One ±5 V mono `out` and an activity LED. The last phase/velocity of the rim is independent of the shell. Retrigger restarts the addressed oscillator and envelope with a short de-click; agents and patches use the declared public contract.

The 6 HP panel has two rows of three knobs. Head, Rim and Vel occupy the first jack row, with modulation below them and a centered output.

Use two fast-pitch-fall shell oscillators and a short stick. Body sets shell decay and weight, Wire Decay sets independent filtered-noise length. Put the wire resonance between 1.8 and 4.5 kHz with a separate high-passed air branch. The rim is an independently ringing pair of high-Q damped modes. Use 8 ms smoothing, normalized first-order ADAA soft drive and 10 Hz post-drive DC removal. Bound all state and eliminate subnormal tails without audio-thread allocation. Test shell tuning and modal ratio, rim isolation and simultaneous strike, independent tails, normalized 2/10 V timbre difference, rapid trigger timing, zero-velocity behavior, complete reset, rails, final DC and nonfinite input. Stress each articulation for 60 s and run the six strict-voltage configurations. Unit tests precede DSP, an audible `Test - Snare Pro` and individual guide. Full project tests at integration.

For the output curve x/√(1+x²), the first antiderivative is √(1+x²). Rationalizing its divided difference avoids a small denominator at repeated inputs. Compare its reflected harmonics with naive point sampling at equal input gain. [Bilbao, Esqueda, Parker & Välimäki, Antiderivative Antialiasing for Memoryless Nonlinearities (2017)](https://www.pure.ed.ac.uk/ws/portalfiles/portal/34115216/bilbao_pdf.pdf)

## DSP Audit (2026-11-28)

At 48 kHz and 128 frames the 2 V and 10 V head strikes peaked at 1.244/3.346 V and measured 0.162/0.668 V RMS over 250 ms. First-difference energy relative to signal energy increased by 2.82 dB over their first 20 ms. A 50–150 ms Hann window found shell modes at Tune and 1.55 × Tune, both more than 21 dB above adjacent comparison bins 40 Hz away. With Snappy at zero, Wire D endpoints rendered identically. At full Snappy and minimum Body, the long wire setting delivered over three times the short setting's 125–229 ms RMS. A simultaneous head and rim produces both excitations. In the factory pattern, track C emits 8 V on each rim, including the first one. [Focused tests](../../tests/dsp/snare-pro.test.js) · [Renders and stress fixture](../experiments/flagship-drum-measurements.mjs)

The 60-second driven ±5 V CV and rapid 2/10 V retrigger fixture ran separately on head, rim and simultaneous head/rim. A 4.65 V output calibration gave up to 6.02 V before emergency limiting on the combined articulation. At 3.8 V calibration, head/rim/combined peaked at 4.664/3.832/4.918 V, RMS 2.024/1.195/2.052 V, zero rail samples and absolute means within 0.017 mV. All three reached exact silence by the final second of an eight-second release. Node 22 p99 was 137/110/145 µs per 128 frames. Six strict-voltage configurations passed. The shared oversampled ADAA and three-voice browser test are documented in the [BD9 audit](bd9.md#dsp-audit-2026-11-28). The Snare Pro and compact Shell four-second head takes required −0.62 and −0.07 dB respectively for the level match and common headroom. Hardware listening comparison remains open.

## Control spacing review, 2026-11-29

Place the six shell and wire knobs in three pairs at 6 HP. Compare Industrial light and dark against release `1b3c5e7` at native size.

At 6 HP the closest gap between knob rims went from 4.33 to 14.00 CSS pixels. [Rack comparison](../topics/panel-layout-audit.md#industrial-knob-spacing)
