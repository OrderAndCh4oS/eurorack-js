# KAPUTT

## Research and Implementation Plan · 2026-12-02

A 16 HP stereo glitch effect, ID `kaputt`, category `effect`. Everything patched into it is written into a twelve-second stereo ring, and twelve pads read that ring back wrongly. Eight **time** effects (Stutter, Ratchet, Reverse, Tape stop, Scramble, Freeze, Skip, Slow) replace what is heard, one at a time: the last one pressed sounds. Four **colour** effects (Comb, Ring, Crush, Gate) stack on whatever the time effect gives. Each pad has a momentary button, a gate jack and an amount knob. A Chaos control grabs random pads once per sixteenth note, so a drum bus can break by itself while a hand or a gate sequencer rides over it.

KAPUTT is an original instrument, not a hardware emulation. The reference is Nader Cserny's browser sound machine of the same name, whose audio thread this module ports. The rack has no module with this behavior. LOOP records and replays a whole loop under manual transport. GRANULITA scatters grains across a held buffer into a chord. CRUSH and RING are single continuous processors. None keeps a rolling history that can be re-read by a clocked, held, last-pressed-wins set of read-head behaviors with stacking colour stages. [LOOP](loop.md) · [GRANULITA](granulita.md) · [CRUSH](crush.md) · [RING](ring.md)

### Sources

| Source | What it supports |
|---|---|
| Nader Cserny, [Kaputt: the glitch sound machine](https://nader.io/projects/kaputt/), project page, © 2026, accessed 2026-12-02. | Primary. Twelve-second buffer, the eight time effects (last pressed wins) and four stacking colour effects, pad amount set by where the pad is pressed, default amounts (Stutter 1/16, Ratchet ×0.71, Reverse 1×, Tape stop 1/4, Scramble 1/16, Freeze 81 ms, Skip 43 ms, Slow ½×, Comb E3, Ring 442 Hz, Crush 7 bit, Gate 1/8), Latch, sixteen-step grid with Write and Dice, Chaos 0–100 % (default 33 %), Tempo (default 100). |
| Nader Cserny, [Kaputt, breaking sound on purpose](https://nader.io/posts/kaputt-breaking-sound-on-purpose/), blog post, 2026-11-26, accessed 2026-12-02. | Primary. Design intent: the glitch music of Aphex Twin, Boards of Canada, Squarepusher, Venetian Snares, Funkstörung and Autechre in a browser instrument; chaos from "only you" to fully automatic; tempo sync with the author's Squelch. |
| Kaputt web audio thread (`worklet.js`) and effect table (`fx.js`), the deployed source behind the project page, supplied by the author for this port, revision of 2026-12-01. | Primary DSP reference. Every read-head algorithm, amount mapping, chaos probability and weights, holder mask, declick and soft clip below are taken from it. |
| W3C, [Web Audio API 1.0, AudioWorklet](https://www.w3.org/TR/webaudio-1.0/#AudioWorklet). | Render quantum and real-time constraints the web engine and this rack share. |
| Tommy Ettinger, [mulberry32](https://gist.github.com/tommyettinger/46a874533244883189143505d203312c), 32-bit small-state PRNG, 2017. | Seeded, allocation-free random source used by Scramble, Freeze, Skip and Chaos; deterministic after reset. |
| Udo Zölzer (ed.), *DAFX: Digital Audio Effects*, 2nd ed., Wiley 2011, chapters on delays and time-segment processing. | Background for the ring-buffer read heads: comb filtering, brassage/granulation (Scramble, Freeze), variable-speed playback (Tape stop, Slow, Reverse). |
| Curtis Roads, *Microsound*, MIT Press 2001. | Background for the windowed two-grain Freeze and for the glitch idiom of short, re-read sound fragments. |
| Kim Cascone, ["The Aesthetics of Failure: 'Post-digital' Tendencies in Contemporary Computer Music"](https://doi.org/10.1162/014892600559489), *Computer Music Journal* 24:4, pp. 12–18, 2000. | Historical context: glitch as deliberate use of digital failure (skipping CDs, buffer errors), which Skip and Scramble imitate. |

There are no third-party reviews yet; the instrument was published a week before this plan. The author's own demo video is linked from the post. Independent listening is part of the acceptance below.

### Panel contract

| Panel | Contract |
|---|---|
| Tempo knob `tempo` | 40–240 BPM, step 1, default 120. Runs an internal sixteenth-note clock while CLK is unpatched; ignored while CLK is patched. |
| Chaos knob `chaos` | 0–1, default 0. Added to Chaos CV. |
| Twelve pad buttons `stutter` … `gate` | Momentary actions, default 0. Held = effect on (holder bit *pad*). |
| Twelve amount knobs `amtStutter` … `amtGate` | Small knobs, 0–1, defaults 0.3, 0.5, 0.5, 0.5, 0.3, 0.4, 0.45, 0.5, 0.4, 0.55, 0.6, 0.4 (the web page defaults). |
| Inputs | `inL`, `inR` audio ±5 V, normal 0. Right follows left until a cable is connected to `inR`, tracked by connection hooks so a patched silent right channel stays silent. `clk` trigger, one pulse per sixteenth. `chaosCv` cv ±5 V, normal 0. Twelve gates `gStutter` … `gGate`, 0–10 V, normal 0 (holder bit *jack*). |
| Outputs | `outL`, `outR` audio, ±5 V. |
| LEDs | `clock` flashes on every sixteenth and decays over about 30 ms. `ledStutter` … `ledGate` are 1 while any holder holds the effect. |

The web instrument's Latch, sixteen-step grid, Dice, Write, sources, Share and Rec are host features, not part of its audio thread. In the rack, Latch is a gate held high, the grid is GATE SEQ or any sequencer into the pad jacks, sources are any patched audio, and recording is REC. The web Chaos default of 33 % becomes 0 so that a freshly inserted module passes audio unchanged; the web Tempo default of 100 becomes 120, the rack CLK convention.

### Voltage contract

- Audio in is divided by 5 into the web engine's ±1 world and multiplied by 5 out. Non-finite input samples are treated as 0.
- The web soft clip (`x − 4/27·x³` up to |x| = 1.5, ±1 beyond) is continuous and reaches exactly ±1 at its knee, so outputs never exceed ±5 V. A 4 V input passes at 3.70 V (−0.7 dB); quiet material is nearly linear.
- Pad gates: rise at ≥ 1 V, fall below 0.5 V (rack default gate threshold plus hysteresis), sample-accurate.
- CLK: rises above 2.5 V and re-arms below 1 V, the rack's default clock threshold (AGENTS.md); the browser-local prototype used 1 V and is superseded. The step length is the interval between rising edges, accepted when it lies between 20 ms and 2 s; the previous step is kept otherwise and before the second edge. Plugging CLK forgets the previous edge time; unplugging restarts the internal clock phase.
- Chaos CV adds volts/5 to the knob, so 0 to +5 V sweeps the full range; the sum is clamped to 0–1.
- Reset clears the ring, every effect state, holders, LEDs, outputs and the PRNG seed, so chaos after reset repeats exactly.

### DSP plan

Port the web engine sample for sample; the decision is "original design ported from the web engine", not an approximation. A frame counter `n` addresses the ring at `n mod N`, `N = ceil(12 s × rate)`. Reads interpolate linearly between ring frames.

- **Holders and order.** Each effect has a mask of three holder bits (pad, jack, chaos), as on the web (pads, sequencer, chaos). An effect is on while its mask is non-zero. Time effects that are down form an ordered list; the newest sounds, and releasing it falls back to the one below. Starting a time effect records the press frame and resets that effect's state.
- **Time effects.** Stutter loops the slice that has just played (1/8 … 1/128 note). Ratchet re-reads one sixteenth from the press, multiplying its length by 0.92 … 0.50 every pass down to 1/380 s. Reverse reads backwards from the press at ½, 1 or 2× until 70 % of the ring is used, then restarts. Tape stop decelerates linearly to zero over 1 bar … 1/16 and fades the last 15 %. Scramble plays slices of 1/8 … 1/64 picked from the last fifteen slices, a quarter of them backwards. Freeze runs two Hann-windowed, half-overlapped grains of 260 … 14 ms taken from just before the press, sometimes an octave up or down. Skip loops 140 … 10 ms fragments, repeats them one to five times and jumps forward like a scratched disc. Slow reads from the press at ¾, ½ or ¼ speed.
- **Declick.** Every jump of the read head leaves a step; that step is added back and faded linearly over 64 samples (1.3 ms at 48 kHz).
- **Colour.** Comb: a 4096-sample stereo feedback comb tuned to an A-minor-pentatonic note from A1 (55 Hz) to G5, lowpassed in the loop, fed only while held and left to ring out after release. Ring: quadrature sine ring modulator 30 Hz … 4 kHz (sine on the left, cosine on the right). Crush: sample-and-hold of 1 … 45 samples (scaled to the rate) and quantisation from 12 to 2.5 bits. Gate: square chopper of 1/4 … 1/32 note, phase-locked to the bar (sixteen clocks), smoothed by a one-pole.
- **Chaos.** On each sixteenth, chaos releases what it held when its count runs out; if it holds nothing it fires with probability `chaos^1.4 × 0.75`, chooses an effect with weights 3, 2, 2, 1, 2, 1, 2, 1, 1, 1, 2, 2 and a random amount, and holds it for 1 (55 %), 2 (30 %) or 4 (15 %) sixteenths. A chaos-only hold uses chaos's amount; when a pad or jack also holds the effect, the knob amount wins.
- **Real-time rules.** All buffers and grain objects are created in `createDSP()`. The prototype's `FX.findIndex(callback)` in the chaos tick and `order.splice()` allocated on the audio thread; both become plain loops over preallocated arrays. Gate arrays are read from the stable input buffers captured at creation, not by string key per sample. `clamp` comes from `utils/math.js`.

**Memory and CPU.** Two Float32 rings: 4.2 MB per instance at 44.1 kHz, 4.6 MB at 48 kHz, 9.2 MB at 96 kHz. This is the largest fixed allocation of any core module; it is the cost of the web instrument's twelve seconds of history (Reverse and Slow use up to 70 % of it). The prototype measured about 25 ms of CPU per second of audio in Node with three effects active.

### Baseline, alternative and listening plan

- **Reference.** The web engine itself. Fixture: run the web `Kaputt` processor class (with a minimal AudioWorklet shim) and this module on the same 48 kHz stereo input and the same scripted sequence of presses, releases and amounts for all twelve effects, with the clock step matched. Criterion: maximum absolute difference below 1e-6 in the ±1 domain (Float32 rounding), checked at 128-frame blocks.
- **Alternative considered.** A shorter ring (4 s, 1.5 MB at 48 kHz) would cut memory by two thirds. It would shorten Reverse and Slow runs to under 3 s before they restart, and Scramble at 1/8 note below 60 BPM would reach past the ring. Rejected unless browser profiling shows the 12 s allocation causes load-time or memory problems in large racks; the decision criterion is a measurable worklet start delay or memory pressure in a rack with four instances.
- **Interpolation.** Linear interpolation, as on the web, softens the top octave at Slow ¼× and Tape stop. Cubic Hermite would cost about four times the reads. Kept linear for parity; a listening comparison at Slow ¼× on hats decides any later change.
- **Listening.** Test patch **Test - KAPUTT**: a 120 BPM break (kick, snare, hats from GATE SEQ) through KAPUTT, with a second GATE SEQ holding Stutter, Reverse, Scramble and Crush at bar ends. Listen at defaults, then each pad by hand at amount 0 and 1, then Chaos at 0.5 and 1. Listen for clicks at every jump (declick), level jumps between dry and effect, Comb ringing after release, Ring and Crush at extremes, and whether Tape stop and Gate land on the beat. A player should hear the break stay intact until a pad is held and fall apart in time with the bar.
- **Failure modes.** Clicks at read-head jumps, chaos holding effects past their count, a stuck effect after unplugging a held gate, the clock running away when CLK is unplugged, NaN from hostile input, output beyond ±5 V when Comb and a time effect stack, and a different chaos sequence after reset.

### Public-patch and real-time implications

New module; no published patch uses it, and no existing module or patch changes. Adding a built-in changes the static worklet graph, so the core graph revision is bumped. The per-sample loop does twelve gate comparisons, at most two interpolated ring reads per active grain, and four colour stages; it must stay well within the 2.67 ms render budget at 48 kHz/128 frames in the browser profiler.

### Test targets

1. Definition: id, 16 HP, `effect`, colour token, UI defaults equal DSP params, every port and LED declared.
2. Buffers: stable identities, correct lengths, normals 0, every output sample written and finite.
3. Defaults pass audio: with no pad held the output equals the soft-clipped input; quiet input is within 0.1 % of itself.
4. Output range within ±5 V at every amount extreme, with all colours stacked on each time effect, and for ±10 V and non-finite input.
5. Each of the twelve pads changes the signal at amount 0, default and 1; each amount knob changes the result.
6. Last-pressed wins among time effects; releasing the newest falls back to the one held before it; colours stack.
7. Holders: a gate held while the pad is released keeps the effect on; unplugging a high gate releases it.
8. Gate thresholds: 0.99 V does not fire, 1 V does; falls only below 0.5 V; edges are sample-accurate within a block.
9. Clock: 2.5 V does not tick, 2.6 V does; step measured from edges; out-of-range intervals ignored; internal clock follows Tempo at 40 and 240 BPM; Clock LED flashes per tick.
10. Chaos: 0 never fires; 1 fires and lights pad LEDs; Chaos CV +5 V with knob 0 behaves like knob 1; −5 V cancels the knob.
11. Right input follows left until `inR` is connected.
12. Reset: outputs, LEDs, holders and ring cleared; chaos produces the identical sequence after reset.
13. Comb rings out after release instead of cutting.
14. Parity with the web engine (fixture above), recorded in this note.

## Implementation Plan

- Module ID: `kaputt`
- Category: `effect`
- Branch/worktree: `module/kaputt` in the main checkout of the contributor's fork
- DSP model: original design, sample-accurate port of the Kaputt web engine (2026-12-01)
- Current baseline, reference and alternative: web engine as reference; 4 s ring and cubic interpolation as rejected alternatives (above)
- Listening or interaction fixture and decision criterion: web-engine parity below 1e-6; **Test - KAPUTT** listening passes above; worklet profiler p99 within budget
- Public-patch and real-time implications: none for existing patches; graph revision bump; 4.6 MB per instance at 48 kHz
- Params: `tempo`, `chaos`, twelve momentary pad actions, twelve `amt*` knobs
- Inputs: `inL`, `inR`, `clk`, `chaosCv`, `gStutter` … `gGate`
- Outputs: `outL`, `outR`
- LEDs: `clock`, `ledStutter` … `ledGate`
- Factory patch: `src/js/config/patches/test-kaputt.js` (**Test - KAPUTT**), module demo entry and guide `docs/modules/kaputt.md`
- Focused tests: `tests/dsp/kaputt.test.js`
- Full validation command: `npm test`, `npm run audit:dsp -- --module kaputt --matrix --strict-voltage`, `npm run build`
- Known assumptions: clock threshold and gate hysteresis follow rack defaults (the web engine had no voltages); the Chaos and Tempo defaults differ from the web page for the reasons above; Latch and the step grid are left to the rack's own gates and sequencers.

## DSP Audit (2026-12-02)

**Web-engine parity.** The fixture ran the web `Kaputt` processor and this module side by side at 48 kHz, 128-frame blocks, on a stereo tone with an irregular level sequence. Each of the twelve effects was held for 750 blocks at amounts 0, 0.5 and 1. An overlapping script added colours to a time effect, replaced the sounding effect with a newer press and then released it. All 39 runs matched within 1.2e-7 in the ±1 domain, Float32 rounding of the 5 V scaling. The overlapping run at amount 0 had a single exception: one sample differed by 2.4e-4, exactly one 12-bit Crush step, where the scaled input sat on a rounding boundary. The internal 120 BPM clock first ticks on frame 5999, so the fixture sets the web bar origin to that frame. With the origin at 6000 instead, Gate differed by up to 0.026 while the other eleven effects still matched. [Parity fixture](../experiments/kaputt-web-parity.mjs)

**Contracts.** 40 focused tests pass. They cover defaults, buffers, dry pass-through equal to the soft clip, every pad at amount 0, default and 1, and every amount knob. They check last-pressed-wins and fallback against fresh instances pressed on the same frame, colour stacking, the three independent holders and release of a held gate on unplug. They also check the 1 V / 0.5 V gate hysteresis and a mid-block gate edge acting on its exact sample. The internal clock is tested at 40, 120 and 240 BPM, and CLK at 2.5 V (no tick) and 2.6 V (tick), including step measurement and rejected 10 ms intervals. Chaos is tested at 0 and 1, and Chaos CV against the knob, which gives a sample-identical output. The remaining tests cover In R normalling, the Comb ring-out and ±5 V output with all colours stacked on each time effect under ±10 V input with NaN and ∞. Reset is deterministic: output after reset is sample-identical to a fresh instance with Chaos at 0.8. All twelve pads run at 44.1 and 96 kHz. `npm run audit:dsp -- --module kaputt --matrix --strict-voltage` passed 41 scenarios at each of the six rate/block configurations, with zero voltage flags and stable buffers; the largest peak was 4.93 V. [DSP tests](../../tests/dsp/kaputt.test.js)

**Cost.** The Node 22 fixture on an Apple M2 Pro measured 10,000 warmed 128-frame blocks per scenario. At 48 kHz, p50/p95/p99 was 13.8/26.5/54.0 µs dry, 31.7/73.0/145.3 µs with Freeze and all four colours, and 17.2/116.4/179.7 µs with Chaos at 1. The worst p99 at any rate was 249.6 µs (Chaos 1, 44.1 kHz), 8.6 % of the 2.9 ms block. The audit's cold eight-block timings varied between runs (largest single scenario 1.2–3.4 ms) and are advisory. In Chrome 156 (the Claude desktop browser pane) the worklet profiler, over 20 s of **Test - KAPUTT** playing, reported p99 utilisation of 37.5 % for the whole graph against the 2.667 ms deadline. Its 1 ms integer clock put KAPUTT, KICK, SNARE and HAT all at p99 1 ms and every other module at 0, so it cannot attribute sub-millisecond module cost. [Cost fixture](../experiments/kaputt-cost.mjs)

**Memory.** Measured allocation is as planned: 2 × 576,000 Float32 frames (4.6 MB) at 48 kHz.

**Browser (2026-12-02, Chrome 156 in the Claude desktop browser pane, macOS, Apple M2 Pro, local `npm run dev:previews` server).** **Test - KAPUTT** loaded and played with no worklet or module errors. The only console errors were the absent account and patch-library APIs and analytics scripts of local development. Over a nine-second cycle the Clock LED and the Stutter, Reverse, Scramble and Crush LEDs followed the pad-gate sequencer. Holding the Freeze button through the panel lit its LED, and releasing it cleared it. Right-clicking the Stutter gate jack removed that cable and left Stutter dark for a full cycle; dragging a new cable from the lower GATE SEQ restored it. Setting Chaos to 1 through the host lit pads that no gate drives (Ratchet, Tape, Skip, Comb, Ring, Gate); returning it to 0 released them all within 1.5 s. Stop/Start and a page reload both resumed the patch with all 16 cables. After Stop every module's LEDs, KAPUTT's included, keep their last state; this is rack-wide behaviour, not KAPUTT's. **Not checked: listening.** No one has yet heard the module at defaults, at the extremes, or in the test patch. The plan's listening passes (declick at jumps, level matching, Comb ring-out, Ring and Crush extremes, Tape stop and Gate on the beat) remain open for the contributor before review.

**Panel.** The first submission used a declarative 16 HP panel: an unlabelled row of thirteen LEDs, Tempo and Chaos knobs, twelve small amount knobs, twelve pad buttons in two rows and three socket columns. It was replaced the same day by the custom panel described below.

**Deviations from the browser-local prototype.** CLK now uses the rack's clock threshold (>2.5 V, re-arm below 1 V) instead of 1 V. The Clock LED decays over 30 ms of audio, where the prototype decayed per block. The chaos pick and the time-effect order no longer allocate on the audio thread.

## 2026-12-02 themed panel — plan and result

**Plan.** Give KAPUTT the look of the web instrument it ports, so the rack module is recognisable as Kaputt: the twelve-colour stripe, a 4×3 grid of colour-coded pads that show their amount as a tinted fill and as the web page's readout (1/16, 81 ms, E3, 442 Hz, 7 bit), and a pad that lights while any holder holds it. Use a custom `render()` built only from the shared toolkit's knobs, momentary action buttons, jacks and LEDs, so every declared parameter, MIDI Learn target and port stays exactly as in the declarative schema, and declare empty telemetry with `params: []` because the DSP never edits its own parameters. The DSP is unchanged. Alternative: keep the declarative panel and only recolour it through CSS; rejected because the declarative layout cannot place each amount knob and readout on its own pad. Failure modes to check: a control that no longer reaches the worklet, text that is unreadable in one rack theme, and a panel that overflows the 16 HP × 360 px face.

**Result.** The panel follows the rack theme. In dark mode it has the web page's black face with the original pad colours. In light mode it has a paper face; pad text, readouts and edges use each pad colour mixed 58 % with ink, so yellow (Tape), lime (Scramble) and their readouts stay legible on cream, and the web page's white Gate pad becomes ink. Held pads fill with their colour; held Gate in light mode switches to paper-coloured text. The KAPUTT header keeps the web wordmark's red/cyan offset. Each amount knob sits in its pad's corner; gate jacks are labelled in their pad colours across two rows of nine. `tests/rack/control-wiring.test.js` operates every KAPUTT control through the custom renderer to the worklet DSP and MIDI Learn and passes. In the browser, dragging the Freeze amount knob moved its readout from 81 ms to 20 ms and its fill to 87 %, and holding the Freeze pad lit it through the worklet LED and engaged the effect. KAPUTT joins **Test - Custom Modules**, which must contain every custom-rendered module; it is fed by that patch's clock and VCA with its outputs unpatched, so the patch's audio is unchanged. The thumbnails of both test patches were regenerated; all other thumbnails are untouched.

## 2026-12-02 info layer — plan and result

**Plan.** Let a player find out what KAPUTT is and where it comes from without leaving the rack. Show a small (i) beside the panel name only while the pointer is over the module, as the rack's remove button does, and open an about layer on click with a short description, a link to the module guide and credits to the original instrument. Constraints from the rack: the header is the rack's own keyboard select-module button (`rack-dom.js`), so the (i) must sit on the panel beside it, not inside it; the header's right corner belongs to the remove button; buttons and links are `PANEL_CONTROLS`, so they never start a module drag, but presses on the layer's text must not select or drag the module. The layer opens on click rather than hover because the pointer crosses panels constantly while patching. The Spacer is the precedent for a module adding its own button to the panel through `instance.element`. Alternative: put the credits only in the guide; kept as the fallback if the maintainers prefer no author links on a panel.

**Result.** The (i) is invisible until the module is hovered or the button is focused. A click, Enter or Space opens the layer; the ×, a second click, Escape or a press outside closes it, and Escape returns focus to the button. The layer links the guide, the original instrument at nader.io/projects/kaputt, nader.io and x.com/nadcsr, each in a new tab with `noopener noreferrer`. In Chromium, neither pressing the icon nor dragging across the layer selected or moved the module, and Enter on the icon did not trigger header selection. The rack draws all cables in one layer above every panel, so in a densely patched rack cables cross the open layer; **Cables: Full** dims them. Thumbnails are unchanged because the icon is hidden by default.

## 2026-12-03 Chaos mid-block amount synchronization — plan and result

**Plan.** Refresh the active effect value `v[i]` whenever a holder bit or `chaosFx` changes mid-block rather than only once at the start of `process()`. Currently, when Chaos fires on a mid-block sixteenth tick, `begin(next)` (including `SKIP` choosing its loop length) and the rest of the block use the knob value until the next render quantum; similarly, a mid-block gate taking over or releasing a Chaos-held pad waits until the next block to switch between `chaosV` and the knob amount. This makes Chaos output vary with `bufferSize` (reproduced at 48 kHz: 128 vs. 512 blocks diverge from frame 6016 across 981 samples, max 2.84 V). Alternative: leave block-rate `v[i]` updates for minimal diff; rejected because block-size dependence violates sample-accurate DSP invariants and leaves `SKIP` using the wrong amount for its whole initial segment. Public-patch and real-time implications: zero change whenever Chaos is off (`Test - KAPUTT`, manual pads, gate sequencers, and dry pass-through remain sample-identical); one preallocated `Float64Array(12)` (`knobV`) and O(1) assignment inside `hold()`, zero audio-thread allocations. Failure modes to check: Chaos divergence across block sizes (128 vs. 512), a gate rising mid-block failing to override `chaosV` immediately, or any drift in non-Chaos tests or strict DSP audit.

**Result.** Preallocated `knobV` in `createDSP()`, added `syncValue(i)` inside `hold()` (before `begin(next)`), and cleared `chaosFx` before releasing `CHAOS` in `tick()`. Both new regression tests in `tests/dsp/kaputt.test.js` failed before the change and pass after: 96,256 samples of `chaos = 1` at 48 kHz are now sample-identical across 128- and 512-sample blocks, and a mid-block gate edge overrides `chaosV` identically across block sizes. All 42 KAPUTT tests, `module-contracts.test.js`, `control-wiring.test.js`, `module-queue.test.js`, and `npm run audit:dsp -- --module kaputt --matrix --strict-voltage` (41 scenarios × 6 configs, 0 voltage flags, peak 4.929 V) pass.

## 2026-12-03 event-driven pad readouts and panel cleanup — plan and result

**Plan.** Replace KAPUTT's always-on 60 fps `toolkit.animate(update)` polling loop with event-driven updates via knob `onChange` (forwarding to `onParamChange`) and `toolkit.registerParamControl(AMT[i], null, showAmount)`. Because the DSP never mutates amount params (`telemetry.params: []`), every amount change originates from a knob gesture, patch load, MIDI CC, or WebMCP `perform_controls`, all of which invoke either `onChange` or `syncParamToModuleUI`. Also use `container.ownerDocument` inside `render()`, drop the unused `.kp-out` class, and update the stale `94 core definitions` count in `research/sound-engineering-review.md` to `95`. Alternative: keep `toolkit.animate(update)`; rejected because it runs an unnecessary 60 fps loop per idle KAPUTT instance. Public-patch and real-time implications: zero DSP/audio changes, zero visual changes, and reduced idle main-thread animation work. Failure modes to check: pad fill or readout failing to update on knob drag, keyboard step, MIDI/patch sync (`syncParamToModuleUI`), or static preview render; breaking `control-wiring.test.js` or MIDI-learn targeting.

**Result.** Removed `toolkit.animate(update)` in favour of per-pad `showAmount()` wired to knob `onChange` (forwarding `onParamChange`) and `toolkit.registerParamControl(AMT[i], null, showAmount)`. Switched `render()` element creation to `container.ownerDocument`, removed the unused `.kp-out` class, and updated `research/sound-engineering-review.md` to 95 core definitions. The new panel test in `tests/dsp/kaputt.test.js` failed before the change (`requestAnimationFrame` was called on render) and passes after: 0 `requestAnimationFrame` calls on render, immediate fill/readout updates on both `syncParamToModuleUI` and knob keyboard gestures, and all 264 focused tests across `kaputt.test.js`, `module-contracts.test.js`, `control-wiring.test.js`, `patch-preview-frame.test.js`, `test-patch-previews.test.js`, and `module-guides.test.js` pass.

## 2026-12-03 inset focus and MIDI-learn indicators on pads — plan and result

**Plan.** Draw keyboard focus (`:focus-visible`) and MIDI-learn states (`.midi-mapped`, `.midi-learning`) inset inside `.module-type-kaputt .kp-pad .kp-btn.action-btn`. Currently `.kp-btn` spans `inset: 0` inside `.kp-pad { overflow: hidden }`, which clips the rack's outward `outline-offset` (2 px / 1 px) and outer `box-shadow` completely. Alternative: remove `overflow: hidden` from `.kp-pad`; rejected because `.kp-fill` and pad borders rely on clipping to the pad box. Public-patch and real-time implications: panel-only CSS scoped strictly under `.module-type-kaputt`, zero DSP or audio changes, zero idle visual change, and thumbnails stay identical. Failure modes to check: clipped focus or MIDI rings in either rack theme, unintended style changes on idle pads or other modules, or selector scope leakage.

**Result.** Added three `.module-type-kaputt`-scoped rules for `:focus-visible`, `.midi-mapped`, and `.midi-learning` using `outline-offset: -2px` and inset `#c9a227` box-shadow. Verified in Chromium across both light and dark themes: keyboard focus on `STUT`, `.midi-mapped` on `RTCH`, and `.midi-learning` on `REV` all render clearly inside `.kp-pad`, idle pads are untouched, all 45 CSS rules remain scoped under `.module-type-kaputt` (0 unscoped), and focused contract, control-wiring, guide, preview, and DSP tests pass (257 tests).
