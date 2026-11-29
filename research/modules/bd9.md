# BD9

## Circuit and listening reference

Roland's TR-909 combines a pitched bass-drum generator with separately controlled attack and decay. Tiptop's adaptation adds oscillator tuning CV, separate pitch-envelope timing and a final waveshaper. Its accent input is normalled to the gate when unpatched. BD9 maps the strength of that accent to this rack's sampled 0–10 V velocity convention. The 350 Hz scoop, frequency ranges, exact relative envelope depths and gain staging are authored voicing decisions. [Roland, TR-909 service notes, voice block diagram (1984)](https://www.synfo.nl/servicemanuals/Roland/ROLAND_TR-909_SERVICE_NOTES.pdf) · [Tiptop Audio, BD909 manual, controls, accent and shaping (accessed 2026-11-28)](https://www.tiptopaudio.com/manuals/Tiptop_Audio_BD909_ns.pdf) · [Roland, quarter-note 909 recording procedure and Low Tuned preset](https://articles.roland.com/designing-custom-drums-for-roland-clouds-tr-909-and-tr-808/)

The existing KICK Beater combines a sine sweep and short attack with one click knob. Compare a centered 55 Hz sequence at 2/10 V using the same gate recording. BD9 should let a player lengthen the pitch fall without extending the body, remove the click, then carve low mids and restore weight with Drive. This is an original model inspired by the 909. A component simulation would demand additional solver cost, and a recording would couple tuning, sweep and attack.

## Implementation Plan (2026-11-28)

New built-in `bd9`, category voice, 6 HP, isolated flagship drum workspace. Seven normalized 0–1 controls with defaults Pitch .50 (25–120 Hz exponentially), Decay .43, Sweep .52, Sweep Decay .37, Click .45, Scoop .35, Drive .32. Public keys `pitch decay sweepAmt sweepDecay click scoop drive`. Audio Out `out` ±5 V. Trig `trig` fires at ≥1 V after a sample below threshold; sustained high fires once. Velocity `vel` samples 0–10 V at that edge, defaults to 10 V, and scales output, pitch excitation and click brightness. V/Oct `vOct` ±5 V, 0 normal, one octave per volt. Decay CV `decayCV` and Drive CV `driveCV` add ±5 V over the full knob span. One activity LED. Patch and agent recall use the declared controls. Each new hit restarts phase with a short de-click transition. Zero velocity adds no excitation.

The 6 HP panel stacks the seven knobs in rows of three, three and one. Drive sits in the center above two rows of three jacks.

Use a sine plus band-limited triangle-like body, two exponential pitch stages including a 5–40 ms beater component, a short impulse plus high-passed noise and an independent amplitude envelope. A 350 Hz peaking cut reaches −9 dB. Smooth controls over 8 ms, retain sample-accurate triggers and pitch CV, then apply first-order antiderivative antialiasing and a final 10 Hz DC blocker. Keep all state bounded with no process allocation. Fixed gate loop at 48 kHz/128 measures late pitch, independent rise/decay, 2/10 V peak/RMS and gain-normalized attack, release to exact silence, post-drive DC within 0.002 V once settled, output ≤5 V, forward progress after malformed inputs and 60 s of rapid high-drive retriggers. Compare nonlinear alias against naive shaping. Unit tests before DSP, create `Test - BD9` and module guide, run strict 44.1/48/96 kHz × 128/512 matrix and full project tests at integration.

For the output curve x/√(1+x²), the first antiderivative is √(1+x²). Rationalizing its divided difference avoids a small denominator at repeated inputs. Compare its reflected harmonics with naive point sampling at equal input gain. [Bilbao, Esqueda, Parker & Välimäki, Antiderivative Antialiasing for Memoryless Nonlinearities (2017)](https://www.pure.ed.ac.uk/ws/portalfiles/portal/34115216/bilbao_pdf.pdf)

## DSP Audit (2026-11-28)

At 48 kHz/128 frames, the 2 V and 10 V hits reached 1.130 and 3.156 V peak, and 0.291 and 1.069 V RMS over the first 250 ms. The first 20 ms gained 9.63 dB in the ratio of first-difference energy to signal energy, a level-independent measure of the brighter beater. At zero sweep, +1 V doubled the settled pitch. A low-level 350 Hz body measured between −8.8 and −9.1 dB with Scoop fully up. The compact Beater comparison needed −2.01 dB gain to match the four-second BD9 phrase. [Reproducible fixture and WAV export](../experiments/flagship-drum-measurements.mjs) · [Pitch and scoop regression](../../tests/dsp/bd9.test.js)

A normalized 3 V peak sine at full drive measured −24.1/−14.1 dBc for naive shaping at 7/10 kHz, −36.2/−22.8 for base-rate ADAA and −63.6/−61.2 for 2× ADAA. The selected 4× stage at 48 kHz lowered the strongest nonharmonic bins through Nyquist to −107.1/−87.5 dBc. At 88.2 kHz and above, the drive stage runs at 2×. The 44.1/48/96 kHz regression checks all possible coherent folding bins through 20 kHz against −70 dBc. At 96 kHz the FIR transition is ultrasonic, and a wider sweep including 46–47 kHz showed products near −31 dBc. The 4×/2× paths introduce about 36/24 host samples of fixed audio delay. [Drive regression](../../tests/dsp/flagship-drum-output.test.js)

The 60 s extreme fixture sets all knobs to 1, alternates 2/10 V hits every 2,399 samples and modulates all other CV at 4.3 Hz and ±5 V. With the original 4.65 V trim, DC-blocker overshoot reached 5.81 V before the emergency rail. Reducing nominal trim to 3.8 V gave 4.746 V peak, 1.826 V RMS, 0.005 mV mean and zero rail samples. The final second after seven preceding seconds of release was exactly silent. Node 22 measured 72/91/146 µs p50/p95/p99 per block. Across all three instruments playing together in Chrome 158.0.8127.88 on an M2 Max, the real 128-frame worklet reported 0/1/1 ms at 48 and 96 kHz; the p99 consumed 37.5% and 75% of the respective deadlines. Hardware listening comparison remains open.

## Control spacing review, 2026-11-29

Pair controls across four rows so the full-size pitch and transient knobs have room at 6 HP. Compare Industrial light and dark against release `1b3c5e7` at native size.

At 6 HP the closest gap between knob rims went from 4.33 to 14.00 CSS pixels. [Rack comparison](../topics/panel-layout-audit.md#industrial-knob-spacing)
