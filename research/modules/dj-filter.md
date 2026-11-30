# Stereo DJ Filter

Sketch #1 needs a master-bus gesture that takes out the bass for a build and restores the original stereo mix on the drop. The reference is WMD's 8 HP, 40 mm Overseer. On its main control, counterclockwise removes treble, noon opens the signal and clockwise removes bass. WMD's master-insert demonstration uses bypass to bring a swept mix straight back in. [WMD, Overseer panel guide](https://wmdevices.com/pages/overseer) · [WMDevices, MSCL and Overseer performance tutorial, 2019](https://www.youtube.com/watch?v=SfVmgNVhLC0) · [Clockface Modular, dimensions and panel description](https://en.clockfacemodular.com/products/wmd-overseer-black-panel)

## Panel and voltage contract

| Rack control or jack | Operation |
| --- | --- |
| Sweep | Bipolar −1…+1, default 0. Master CV adds one full side of travel per 5 V. Center with neutral offsets passes samples through ±4.5 V unchanged, with a smooth output shoulder above that level. |
| Resonance | 0…1, default 0. Maps from Q = 0.707 to 3.5. Res CV adds one full range per 5 V. |
| Tilt, Tilt route | −1…+1, default 0. Shift the engaged cutoffs oppositely by up to one octave per side. Route to LP, both (default) or HP. Tilt CV adds to the knob. |
| LP CV amount, HP CV amount | Bipolar attenuverters. Positive modulation raises the respective cutoff. Default 0. Both filters can engage at once. The +5 V position supplies the attenuverters with a manual offset when the respective jack is empty. A patched 0 V overrides its normal. |
| Limit | Limited (default) keeps endpoint cutoffs at 220 Hz (LP) and 2 kHz (HP). Full reaches 20 Hz and 18 kHz, subject to the sample-rate cap. |
| Bypass, active LED | Latching bypass with a short stereo crossfade. Active is lit while filtering is enabled, including at noon. Over holds for 150 ms when either input exceeds ±5 V. |
| L/R in, L/R out | ±10 V input headroom, ±5 V protected stereo output, 0 V input normal. The rack normals open R to L. A patched silent right input remains silent. Each side has independent filter memory. |
| Master, LP, HP, Tilt, Res in | Five bipolar ±5 V CV jacks, all buffers normal to 0 V. LP and HP have the switchable internal voltage described above. |

## Model and assumptions

Use separate two-pole trapezoidal state-variable LP and HP sections in series on each channel. Exponential cutoff travel is useful across both bass and percussion. A short blend at the center detent brings each filter into circuit continuously. Smooth panel edits and bypass transitions, retain sample-wise cutoff CV, and constrain cutoff below Nyquist. Protect the delivered stereo signal with a smooth ±5 V shoulder after the bypass blend. Neutral and bypass preserve samples exactly through ±4.5 V. Reset clears all four filter memories, outputs and input buffers. The original resonance stays stable without self-oscillation. WMD publishes the master CV range and switch functions, and leaves the pole count, cutoff law, maximum Q and tilt offset unspecified. The numerical choices above and mono-to-stereo normal are rack adaptations. [WMD panel guide](https://wmdevices.com/pages/overseer) · [Andrew Simper, Cytomic, trapezoidal SVF, 2014–16](https://cytomic.com/files/dsp/SvfLinearTrapezoidalSin.pdf)

Erica's alternative uses 24 dB/octave filters and can self-oscillate above roughly one o'clock on Resonance. That topology would add a pitched tone to the quiet part of a drop. This module follows the Overseer's bounded resonance. Contemporary coverage identifies both stereo tilt and the performance bypass as distinct features. [Ģirts Ozoliņš, Erica Synths, DJ VCF Stereo manual](https://www.ericasynths.lv/media/DJVCFS_Manual.pdf) · [Chris Meyer, NAMM 2017 booth report](https://www.linkedin.com/pulse/modular-namm-20176-wmd-4ms-make-noise-chris-meyer)

## Implementation Plan

- Put `dj-filter` in `filter` on branch `module/dj-filter` in `.worktrees/dj-filter`. Use the shared panel and port contract with stable worklet buffers.
- Persist `sweep`, `resonance`, `tilt`, `lpAmount`, `hpAmount`, `limit`, `tiltRoute`, `offset` and `bypass`. Expose `inL`, `inR`, `masterCV`, `lpCV`, `hpCV`, `tiltCV`, `resCV`, `outL`, `outR` and the `active` LED.
- **Test - Stereo DJ Filter** puts different harmonically rich voices on each side. It opens at center and lets a performer sweep, tilt and return to dry while both voices play.
- Write `tests/dsp/dj-filter.test.js` first. Compare low/high tone gains for both sweep directions and both limit settings. Test CV against the equivalent knob move, resonance at cutoff, stereo tilt and routing, simultaneous HP/LP, silence, unplug/replug, bypass, reset and stable finite buffers.
- Validate the focused tests, module and patch contracts, Bend rack laws, six strict-voltage configurations and full `npm test`. Check the actual demo at stereo OUT in Chromium.

Sources consulted 2026-11-25.

## DSP Audit (2026-11-25)

All 19 scenarios passed at 44.1, 48 and 96 kHz with 128- and 512-frame blocks. Both outputs stayed within ±5 V and retained their buffer identities. In the limited range, the LP endpoint passed more than 90% of an 80 Hz tone and less than 2% of a 4 kHz tone. The HP endpoint passed more than 90% at 8 kHz and less than 2% at 80 Hz. A patch saved in Bypass returned its exact dry samples from frame one. [Filter response and switching tests](../../tests/dsp/dj-filter.test.js)

At 48 kHz, Chromium captured independent left and right audio on the demo and switched bypass from the panel while the patch ran. [Browser test](../../tests/e2e/composition-modules.spec.js)

## Panel layout review

Use 8 HP. Center the full-size Sweep above the four trim knobs. Put L/R inputs and outputs on the sides of a three-column modulation group. Keep the bypass and range controls clear of the patch field.

## Control spacing review, 2026-11-29

Keep the left and right audio lanes around the modulation jacks and use two CV columns for cable clearance. Compare Industrial light and dark against release `1b3c5e7` at native size.

At 8 HP the closest gap between jack rims went from 2.00 to 9.25 CSS pixels. [Rack comparison](../topics/panel-layout-audit.md#industrial-knob-spacing)

## 2026-11-30 · Mixer headroom and overload indication

At revision `8a8a42d`, the input hard-clips at ±5 V before either filter. Neutral and bypass return those clipped samples. In the first 24 seconds of frozen PYRRHIC at 48 kHz, 128-frame quanta and seed 124781, the master MIX channels reached 5.692 and 5.679 V, below their 9.6 V knees. Centered DJ-FILTER flattened 147 left and 99 right samples. A nominal 2 V source remained transparent. WMD describes a centered through path and performance bypass, without prescribing a digital output protection curve. The rack’s own MIX specifies legal ±10 V output. [WMD, Overseer panel guide, accessed 2026-11-30](https://wmdevices.com/pages/overseer) · [MIX voltage contract](mix.md)

### Implementation plan

- Work in the detached `eurorack-fix-dj-20261130` checkout. Declare stereo audio input headroom up to ±10 V. Protect the filter state from nonfinite and out-of-contract input. Pass the recovered voltage through both existing filter stages and blend dry and wet *before* final stereo output protection.
- Compare the current hard boundary and existing 4.8 V exponential knee against an odd C² shoulder starting at 4.5 V. The proposed curve maps excess in half-volt units as `u / sqrt(1 + u²)`. It joins with unity slope and zero curvature, retaining distinct Float32 values up to 10 V. Preserve direct, sample-exact clean output below the knee. Compare nonlinear-only antialiasing if steady hot tones expose objectionable folding. First-order antiderivative antialiasing over the entire sample averages the linear signal too. The rack's 2× FIR adds 24 host samples. Check high-frequency folded components before choosing a method. [Parker, Zavalishin and Le Bivic, DAFx 2016](https://www.dafx.de/paper-archive/details/vem_XXF5qBbfiWOH2RVVAA) · [Rack resampler](../../src/js/utils/oversampling.js)
- Keep every saved control, filter cutoff, stereo lane, bypass gesture, jack and the 8 HP layout. Add a visible Over indicator for either raw program input above ±5 V, with approximately 150 ms hold. It should report an overloaded filter input even when a low-pass removes that peak. The existing Active LED keeps its bypass meaning.
- Write regressions for same-frame clean output, odd monotonic hot curves through ±10 V, filter passband response to unclipped hot input, independent stereo, hot bypass crossfades, nonfinite recovery, and one-sample overload indications including expiry and reset. Inspect an overdriven coherent high-frequency tone and a low-frequency transient. Run the focused DSP and module contracts plus all six strict DSP configurations. The intended sound change is confined to peak handling and its immediate recovery. Historic values at the nominal rails will round in order to join smoothly. Keep ordinary signals and CV timing unchanged.


### Measurements and choice

At 48 kHz, a one-second, 1,002 Hz sine at 6 V peak produced folded energy of −54.6 dBc through the previous centered input clamp and −65.0 dBc through the new centered module. At 8 V the values were −49.2 and −56.1 dBc. The measurement divides output power outside the fundamental and legal odd-harmonic bins by fundamental power. At 10,014 Hz and 8 V it measured −15.2 and −15.3 dBc. The smoother transfer reduces low/mid overload aliasing, while sustained severe treble overload still folds. We selected the memoryless shoulder to preserve exact clean passband, zero added latency and the existing 3 ms bypass crossfade. An oversampled path would add alignment delay. A peak-following limiter would also change dynamics below the knee after a transient. The static transfer maps 5, 6 and 10 V to 4.8536, 4.9743 and 4.9979 V. Hot peaks of either polarity remain distinguishable. [Shared transfer](../../src/js/utils/voltage.js)

A 1.5 kHz tone through the limited-range 220 Hz LPF used 9 V on the left and 3 V on the right. The original input clip produced 65.65 mV peak error from the expected three-to-one ratio. With full mixer headroom reaching the filter, error stayed below 1 µV. Five new regressions first failed against the old revision. The focused suite and module contracts passed 28 tests. The strict matrix passed 114 scenarios at 44.1, 48 and 96 kHz with 128- and 512-frame blocks, with finite stable buffers and no voltage violations. An isolated >5 V input lit Over in bypass for 150 ms. Reset cleared it, and a steady ±5 V input left it dark. In live Chrome WebMCP checks, Over lit and cleared during a two-input mixer gain gesture. Its labels occupied a 66 px row in both Industrial display modes. [Regression tests](../../tests/dsp/dj-filter.test.js)
