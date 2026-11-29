# Spectrogram (`spectrogram`)

## Reference And Scope

Scrolling frequency-over-time analyzer with audio passthrough and bounded history telemetry.

## Contract

- 1024-sample windowed FFT with 512 displayed bins.
- Frequency snapshots are collected at a bounded interval and history is capped at 300 entries.
- Freeze affects analysis only; passthrough remains active.

The Time control selects a real 2–30 second horizontal window for the live
display and export. Keep 300 uniformly spaced snapshots at ten per second
so the full window fits at every supported sample rate. Capture the first
FFT within 2048 samples for prompt startup. At the two-second setting 20
columns fill the display. Freeze preserves their positions while zooming.

## DSP Audit (2026-07-11)

- **Measured**: passthrough remains finite, within ±5 V, and buffer-stable over the full matrix.
- **Coverage**: focused tests exist for history bounds and passthrough.
- **Resolved**: coherent-tone calibration and -100 dBFS flooring are tested through the shared preallocated Hann-window FFT; history cadence, bounds, freeze, and passthrough tests remain module-specific.

## Sources

- [Web Audio API FFT windowing and smoothing](https://www.w3.org/TR/webaudio-1.0/#fft-windowing-and-smoothing-over-time) - W3C Recommendation, accessed 2026-07-11; normative browser analyzer reference.

## Individual Contract Audit (2026-07-30, complete)

- Valid audio remains sample-identical while invalid samples recover to 0V
  before passthrough and FFT accumulation. Time and Floor recover to bounded
  defaults in telemetry/export data.
- The calibrated shared FFT, 2048-sample snapshot cadence, 300-entry history
  cap, Freeze ownership, export metadata, LED bounds, and reset are covered.
- Reset clears the FFT accumulator/output, history, counters, stable buffers,
  and telemetry LED.
- The strict matrix completes seven scenarios with zero voltage flags, stable
  buffers, and maximum Node diagnostic time below 0.203ms/block.

## Control spacing review, 2026-11-29

Give Time and Floor a full control gap beneath the history display. Compare Industrial light and dark against release `1b3c5e7` at native size.

At 14 HP the closest gap between knob rims went from 2.00 to 8.00 CSS pixels. [Rack comparison](../topics/panel-layout-audit.md#industrial-knob-spacing)
