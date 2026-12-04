# Selective Global and Per-Module Oversampling

Decision date: 2026-12-03.

## Context and current baseline

The AudioWorklet graph in `src/js/audio/worklet/processor.js` processes every module at the host sample rate (`1×`, 128-frame render quanta at 44.1/48/96 kHz). Seventeen built-in modules already oversample their own nonlinear stages internally (`2×`, `4×`, or `8×` via `src/js/utils/oversampling.js` or the Rust/WASM halfband kernel in `wasm/dsp-kernels/`), while ~8–10 classic Eurorack modules still alias audibly when pushed into heavy wavefolding, ring modulation, hard sync, audio-rate FM/AM, or driven resonance (`ring`, `fold`, `vcf`, `vco`, `complex-vco`, `wavetable`, `lpg`, `dj-filter`, `vca`).

Meanwhile, ~65+ built-in modules (clocks, sequencers, MIDI, modulation, utilities, analyzers, linear/delay-buffer effects, `crush`, `nse`) gain nothing from higher sample rates—and buffer-heavy modules such as `kaputt` (4.6 MB at 48 kHz → 18.4 MB at 192 kHz), `loop`, `granulita`, `verb`, and `shimmer` would multiply RAM and CPU usage for no audible benefit.

### Alternatives compared

| Alternative | Trade-off | Decision |
| --- | --- | --- |
| Inline `In → Out` oversampler module | Every cable is 128 samples at host rate; upsampling and immediately downsampling an already-1× signal cannot undo upstream aliasing and adds 36 samples of latency. | Rejected. |
| Scoped Send/Return oversampling loop module | Solves CPU scoping, but adds HP/panel chrome and awkward UX around external CV/gate cables crossing into the loop. | Rejected as primary UX. |
| Unconditional rack-wide `2×`/`4×` | Simple graph, but wastes 2×–4× CPU on clocks/mixers/reverbs, quadruples looper/delay RAM, and double-oversamples fixed-4× modules (`sat`, `warm`, `tape` Studio) up to `16×`. | Rejected. |
| **Capability-driven selective oversampling** (patch-saved global default + per-module overrides + local device cap) | Runs only capable modules at `2×`/`4×`, keeps matching-rate chains direct with zero intermediate FIRs, prevents internal-oversampled modules from downgrading or double-oversampling, and stays within browser worklet CPU budgets. | **Selected.** |

---

## 1. Module capability contract

Every module definition may declare an optional `oversampling` metadata object, validated at registration time in `src/js/rack/module-contract.js`:

```javascript
oversampling: {
    mode: 'external' | 'internal' | 'fixed', // default when omitted: 'fixed'
    minFactor: 1 | 2 | 4 | 8,                // floor guaranteed internally (1 for external/fixed)
    maxFactor: 1 | 2 | 4                     // max external graph factor supported
}
```

### Module classification across the 94 core definitions

- **`external` (`minFactor: 1, maxFactor: 4`)** — inherit global `1×`/`2×`/`4×` and accept per-module overrides:
  - `ring`, `fold`, `vcf`, `vco`, `complex-vco`, `wavetable`, `lpg`, `dj-filter`, `vca`.
- **`internal` (`minFactor: 2 | 4 | 8, maxFactor: 4`)** — already oversample internally; inherit global graph rate (and accept per-module overrides up to `maxFactor`) so a `4×` chain never downsamples to `1×` only to re-upsample, while adapting internal FIR stages so total oversampling is always `max(minFactor, graphFactor)` (never downgraded, never double-oversampled):
  - `minFactor: 8`: `tgate` (8× at 44.1/48 kHz, 4× at 96 kHz, 2× at 192 kHz).
  - `minFactor: 4`: `sat`, `warm`, `analog-vcf`, `tape` (Studio mode), `bd9`, `clap`, `snare-pro`.
  - `minFactor: 2`: `strip`, `comp` (Vari-Mu mode), `formant` (Studio mode), `kick`, `snare`, `pluck`, `ensemble-vco`, `drone-voice`, `fold-perc`, `anvil`.
  - *RAM note for `tape`:* `tape` allocates a 4-second stereo delay buffer + 2-second capture ring per instance; evaluate capping `tape` at `maxFactor: 2` (or keeping `maxFactor: 4` with documented ~12 MB RAM at 192 kHz) before implementation.
- **`fixed` (`minFactor: 1, maxFactor: 1`, default)** — always `1×`, ignore global default, reject `> 1` overrides:
  - All MIDI, clock, sequencer, quantizer, modulation, utility (except `vca`), analyzer, output (`out`), spacer, `nse`, `crush`, `slice-sampler`, `vocoder`, `resbank`, `dly`, `verb`, `shimmer`, `chorus`, `phaser`, `flanger`, `loop`, `granulita`, `kaputt`.

### Internal stage adaptation rule

Modules in the `internal` class select their internal FIR stages from `sampleRate` (matching the pattern already used by `analog-vcf` and `tgate` at `>= 88200` Hz):

| Module `minFactor` | `sampleRate < 88200` (44.1/48k · `1×`) | `88200 <= sampleRate < 176400` (`2×` or 96k host) | `sampleRate >= 176400` (`4×` at 44.1/48k or `2×` at 96k) |
| --- | --- | --- | --- |
| `2×` (`strip`, `comp`, `formant`, `kick`, `snare`, `pluck`, `ensemble-vco`, `drone-voice`, `fold-perc`, `anvil`) | 1 internal `2×` FIR (24-sample dry align) | Bypass internal FIR (0-sample dry align) | Bypass internal FIR (0-sample dry align) |
| `4×` (`sat`, `warm`, `analog-vcf`, `tape` Studio, `drum-synthesis.js`) | 2 cascaded `2×` FIRs / Wasm 4× (36-sample dry align) | 1 internal `2×` FIR (24-sample dry align) | Bypass internal FIR (0-sample dry align) |
| `8×` (`tgate`) | 3 cascaded `2×` FIRs (42-sample align) | 2 cascaded `2×` FIRs (36-sample align) | 1 internal `2×` FIR (24-sample align) |

*Native Wasm parity note:* `warm` and `tape` Studio use the compiled Rust/WASM 4× kernel (`wasm/dsp-kernels/`) when `sampleRate < 88200` (keeping existing 44.1/48 kHz renders bit-identical), fall back to a single JS `createOversampler2x()` at 88.2–96 kHz, and bypass the FIRs completely at `>= 176400` Hz.

---

## 2. AudioWorklet and graph compilation

### Per-module rate resolution (`src/js/audio/worklet/processor.js`)

For each module specification in a topology:

1. Resolve desired graph factor `G`:
   - `fixed` → `1`
   - Local `deviceCap === 1` → `1`
   - Otherwise → `override ?? global` (clamped to `[1, capability.maxFactor]`, valid values `1 | 2 | 4`).
2. Instantiate DSP with `{ sampleRate: hostRate * G, bufferSize: this.blockSize * G, blockSize: this.blockSize * G }` (128, 256, or 512 frames per 128-frame worklet quantum).
3. Preallocate three immutable `processContext` objects for `G ∈ {1, 2, 4}` to keep `process()` allocation-free.
4. During `activateTopology()`, retain an existing DSP instance only when `type`, `pluginId`, **and effective `G`** are unchanged. When `G` changes for a module, rebuild only that module (capturing/restoring `runtimeState` when supported) so unchanged modules continue glitch-free.
5. `MIDI` remains at host `sampleRate` / `blockSize` because all MIDI modules are `fixed` `1×`.

### Signal-aware boundary routing (`src/js/audio/graph.js`, `src/js/audio/octo-routing.js`)

Every route connects a producer at `G_src` (`sourceBuffer.length === blockSize * G_src`) to a consumer at `G_dst` (`destinationBuffer.length === blockSize * G_dst`):

- **Matching rates (`G_src === G_dst`):** Direct copy (`destinationBuffer.set(source)`). Zero FIR, zero added latency, zero extra allocations. `VCO (4×) → FOLD (4×) → SAT (4×) → ANALOG VCF (4×)` stays natively `4×` end-to-end.
- **Rate boundaries (`G_src !== G_dst`):** Preallocate a stateless or FIR converter object on the route during `compileGraph()` (never inside `process()`), selected by destination/source port `signal`:
  - **`audio` / `any`:** Cascaded 49-tap halfband FIR (`createOversampler2x()` from `src/js/utils/oversampling.js`): 1 stage for `1↔2` or `2↔4`, 2 stages for `1↔4`. Retain prior converter filter histories across unrelated live cable edits when the same `(sourceBuffer, destinationBuffer, G_src, G_dst)` route persists.
  - **`gate` / `trigger`:** Zero-order hold when upsampling (repeat each sample `G_dst / G_src` times; zero latency, zero Gibbs ringing); peak/edge-preserving decimation when downsampling (emit the sample with maximum value per sub-window so short 5–10 ms triggers and 1-sample pulses never drop between decimation points).
  - **`cv`:** Linear interpolation when upsampling (`lastSample → currentSample` across `ratio` steps) with ZOH option for pitch-stepped `vOct` ports (or ZOH/linear without FIR ringing so `V/Oct` note steps stay aligned with gates); decimation/averaging when downsampling.
- **Feedback loops:** Allocate `delayedBuffer` at `sourceBuffer.length` (the producer's rate), commit at block end at `G_src`, and run the route's boundary converter when reading into a consumer at `G_dst !== G_src`.
- **OCTO snakes (`src/js/audio/octo-routing.js`):** `octo-send` and `octo-receive` remain `fixed` `1×`, while `resolveOctoRoutes()` already rewires downstream routes directly to the real producer's `sourceBuffer`. Update `resolveOctoRoutes()` so it does not require `sourceBuffer.length === blockSize` on resolved upstream buffers and skips or decimates the diagnostic copy into `octo-receive`'s `1×` `out1..out8` arrays when `sourceBuffer.length !== blockSize`. That allows `VCO (4×) → OCTO SEND → OCTO RECEIVE → FOLD (4×)` to stay `4×` end-to-end.
- **`OUT` (`role: 'audio-output'`):** Stays `fixed` `1×`. Any `2×`/`4×` cable routed to `OUT.L`/`OUT.R` automatically decimates through a boundary halfband FIR into `OUT`'s 128-frame buffers before volume scaling, ±1 clipping, and `captureOutputBlock()` (`measure_audio`).

*Parallel-branch latency note:* Splitting a source across a `1×` branch and a `2×`/`4×` branch and summing them in a `1×` `MIX` introduces 24 samples (2×) or 36 samples (4×) of FIR delay on the oversampled branch. Automatic plugin delay compensation (PDC) is explicitly out of scope for v1; document setting parallel branches to the same factor (or using `mix` inside `SAT`/`WARM`, which is already aligned).

---

## 3. Patch persistence, DB validation, URL codec, and Patch Script

### Canonical v3 patch state (`src/js/app/patch-format.js`)

Add `'oversampling'` to `PATCH_STATE_FIELDS` as an **optional** top-level field:

```json
{
  "version": 3,
  "plugins": { "core": 1 },
  "modules": [...],
  "params": {...},
  "cables": [...],
  "midiMappings": {},
  "oversampling": {
    "global": 2,
    "modules": {
      "vco_1": 4,
      "fold_1": 4
    }
  }
}
```

**Canonical normalization invariants:**

1. **Omit when default:** When `global === 1` and `modules` has no entries, `normalizePatch()` and `RackState.serializePatch()` **omit** `state.oversampling` entirely. Every existing DB patch, factory patch, and share link keeps its exact existing `stateHash`, preventing `preview_mismatch` errors in `server/services/patch-service.js` and requiring **zero SQL schema migrations** (`server/storage/postgres-store.js` stores `patch.state` in JSONB).
2. **Canonical key shape:** When present, `oversampling` contains `global` (`1 | 2 | 4`) and, only when non-empty (or always present as `{}`—choose one canonical form; omitting empty `modules` vs `{}` must be consistent everywhere—prefer `{ global, modules }` always present when `oversampling` is present so consumers never guard `oversampling.modules?.[...]`).
3. **Strict validation (shared by client and `server/services/validation.js`):**
   - Reject unknown keys on `oversampling` and unsafe keys (`__proto__`, `constructor`, `prototype`) in `oversampling.modules`.
   - `global` must be `1`, `2`, or `4`.
   - Every key in `oversampling.modules` must match an existing module ID in `state.modules`, and its value must be `1`, `2`, or `4`.
   - When `registry` is supplied (always true on client load and server save): reject any override `> 1` for `fixed` modules or `> capability.maxFactor`.
   - Reject redundant entries? No—allow explicit `1` in `oversampling.modules` because a user may override a module down to `1×` inside a `global: 4` rack! (Only strip `undefined` / `"auto"` at UI/tool write time.)
4. **Rack lifecycle (`src/js/app/rack-state.js`, `src/js/app/rack-host.js`):**
   - `removeModule()` and `removeRow()` delete removed module IDs from `state.oversampling.modules`.
   - `clear()` resets `state.oversampling` to `{ global: 1, modules: {} }`.
   - `copyModules()` (`serializePatch(registry, selection)`) includes only overrides belonging to the selected modules (with `global: 1`) so pasting a `4×` voice into another rack keeps its per-module overrides without altering the target rack's global rate.
   - Changing `oversampling` emits `{ type: 'oversampling-changed' }`, triggers `syncTopology()` (without `replace: true`, so only changed-rate modules rebuild), updates `patchLibrary.updateActiveLabel()`, and marks the patch dirty (`hasUnsavedChanges`).

### Compact URL snapshot links (`src/js/app/patch-url-codec.js`)

Append an optional 7th element to the compact `body` tuple only when `state.oversampling` is present:

```javascript
// body = [nameRef, modules, params, cables, midiMappings, pluginDependencies, oversampling?]
// oversampling = [globalFactor, [[moduleIndex, factor], ...]]
```

Existing 6-element URLs decode with no `oversampling` field (`global: 1`, no overrides), keeping `COMPACT_PATCH_URL_VERSION` backward-compatible.

### Patch Script (`src/js/patch-script/`)

- `builder.js`: add `.oversampling(factor)` (global default) and accept optional `oversample` in `.module(type, name, params, { row, index, oversample })` and `.add(type, params, { row, index, oversample })`.
- `evaluator-limits.js` & `draft-service.js`: validate `oversampling` shape inside `checkDescription()`.
- `compiler.js`: apply global/module oversampling onto `RackState` and instantiate dry-run validation DSPs at their effective `(sampleRate * G, blockSize * G)` so `compileGraph()` validates rate boundaries during `validate_script`.
- `formatter.js`: emit `.oversampling(N)` and `{ row, index, oversample: N }` only when non-default. Existing formatted scripts remain unchanged.

---

## 4. Performance attribution and overload warnings

Extend the existing health pipeline (`src/js/audio/worklet/processor.js` → `src/js/audio/worklet-engine.js` → `src/js/audio/playback-health.js` → `src/js/app/app.js`) rather than building a second monitor.

### Worklet measurement (`processor.js`)

- Track `activeOversampledCount` (count of modules running with effective `G > 1`) and `boundaryConverterCount` on the compiled graph.
- When `activeOversampledCount > 0` and either:
  - the previous `render-load` window reported `percent >= 75`, **or**
  - the UI/engine enabled lightweight load breakdown (`setOversamplingDiagnostics(true)` while the `OS` popover is open),
  record per-module elapsed time (reusing `profileNow()` into preallocated `Float64Array` accumulators indexed by graph order—zero allocations in `process()`) for modules with `G > 1` plus boundary converter time.
- Include in `render-load` messages:
  ```javascript
  {
      type: 'render-load',
      revision,
      percent,
      oversamplingLoadPercent,       // null when not sampled or no >1x modules
      heaviestOversampledModules     // up to 3: [{ moduleId, factor, percent }]
  }
  ```

### Health classification (`playback-health.js`)

Extend the snapshot returned by `measurePlaybackHealth`:

```javascript
{
    renderLoadPercent,
    clockRatio,
    underruns,
    overloaded,
    highLoad,                     // renderLoadPercent >= 75
    oversamplingWarning,          // 'none' | 'high-load' | 'overload'
    oversamplingLoadPercent,      // number | null
    heaviestOversampledModules    // [{ moduleId, factor, percent }]
}
```

**Attribution threshold:** Set `oversamplingWarning` to `'overload'` when `overloaded && activeOversampledCount > 0 && (oversamplingLoadPercent === null || oversamplingLoadPercent >= 20)` and to `'high-load'` when `!overloaded && highLoad && activeOversampledCount > 0 && (oversamplingLoadPercent === null || oversamplingLoadPercent >= 20)`. This avoids blaming oversampling when a `1×` reverb rack causes overload while still warning immediately if an underrun arrives before the first attributed window completes.

### Browser-local device cap

- Store `deviceCap` (`null | 1`) in `localStorage` (`eurorack.oversamplingCap`, wrapped in a small guarded storage helper per `docs/coding-standards.md`).
- Never serialized into `patch.state`, URL snapshots, or DB saves, and never marks `hasUnsavedChanges`.
- Allows anyone on a slower laptop/phone to audition a saved `4×` public patch smoothly without mutating the patch.

---

## 5. Zero-faceplate UI

All 94 module panels remain pixel-identical (`0 px` added to faceplates, preserving narrow 2–3 HP layouts in both plain and factory skins).

### Toolbar (`src/index.html`, `src/js/ui/rack-oversampling.js`, `src/js/app/app.js`)

- Add one compact button `#oversamplingToggle` inside `.toolbar-section.rack-transport` next to `#startButton` and `#audioLoadWarning`:
  - Labels: `OS: 1×`, `OS: 2×`, `OS: 4×` (appends `· N` or subtle marker when per-module overrides exist; `OS: Cap 1×` when `deviceCap === 1`).
  - Visual states: neutral at normal load, amber accent at `oversamplingWarning === 'high-load'`, alert accent at `oversamplingWarning === 'overload'`.
- Upgrade `#audioLoadWarning`: when `oversamplingWarning === 'overload'`, show `Audio overload · DSP 108% · Oversampling` alongside an inline quick button (`Cap at 1×` or `Adjust OS`) that opens `#rack-oversampling` or enables the local cap immediately.

### Oversampling popover / panel (`#rack-oversampling`)

Opens from `#oversamplingToggle` (accessible popover/drawer with `Escape` close, outside-click dismiss, and focus restoration to opener):

1. **Performance banner (only shown when `high-load`, `overload`, or `deviceCap === 1`):**
   - Explains current DSP load and top offending oversampled modules, with one-click **`Cap at 1× (this device)`** (local, non-destructive) and **`Set patch to 1×`** actions.
2. **Global default row:**
   - Segmented radio/button group: `1× | 2× | 4×`, plus `Reset overrides` button (enabled when any per-module overrides exist) and a compact **`Cap at 1× on this device`** checkbox.
3. **Eligible modules in this rack:**
   - Lists only `external` and `internal` module instances currently in the rack (skipping clocks, sequencers, mixers, reverbs, spacers, etc.).
   - Each row shows: instance ID, module name, effective total rate (`1×`, `2×`, `4×`, `4× internal`, `8× internal`), inline `Auto | 1× | 2× | 4×` selector (with `maxFactor` respected), and a subtle load highlight if listed in `heaviestOversampledModules`.
   - Hovering/focusing a row highlights the panel in the rack (reusing the highlight pattern from `src/js/ui/rack-debugger.js`).
   - Empty state when no eligible modules are in the rack: concise message explaining which module types support oversampling.

### Rack panel shortcuts and tooltips

- **Right-click / `Shift+F10` on eligible modules** (wired alongside spacer context handling in `src/js/app/rack-dom.js`): opens a compact anchored menu with `Auto (Global · N×)`, `1×`, `2×`, `4×` (plus internal floor note for `internal` modules). If multiple modules are selected via `src/js/ui/rack-selection.js`, applies to all eligible selected modules in one atomic update.
- **Hover tooltip (`src/js/ui/control-value-tooltip.js`):** Append active rate to the existing `.module-label` hover tooltip only when active rate `> 1×` or overridden (e.g., `vco_1 · 4×`, `vco_1 · 1× (override)`, `sat_1 · 4× internal`). Zero extra DOM inside panels.

---

## 6. WebMCP exposure (`src/js/app/webmcp.js`, `docs/webmcp.md`)

1. **`describe_modules`:** Include `oversampling: { mode, minFactor, maxFactor }` in `describeDefinition()` (and optionally `oversampling: mode` in `moduleSummary()`).
2. **`get_rack` (`src/js/patch-script/draft-service.js`):**
   - Add `oversampling`:
     ```json
     {
       "global": 2,
       "overrides": { "vco_1": 4, "fold_1": 4 },
       "effective": {
         "vco_1": { "graphFactor": 4, "totalFactor": 4 },
         "sat_1": { "graphFactor": 2, "totalFactor": 4 }
       },
       "deviceCap": null
     }
     ```
   - `playbackHealth` automatically carries `highLoad`, `oversamplingWarning`, `oversamplingLoadPercent`, and `heaviestOversampledModules`.
3. **New tool `set_oversampling`:**
   - Input schema (`additionalProperties: false`, `required: ['expectedRevision']`):
     - `expectedRevision`: integer `>= 1`
     - `global`: optional `1 | 2 | 4`
     - `modules`: optional array (1–32 unique `moduleId`s) of `{ moduleId: string, factor: 'auto' | 1 | 2 | 4 }`
     - `resetOverrides`: optional boolean (default `false`)
   - Validation:
     - Must supply at least one of `global`, `modules`, or `resetOverrides: true` (`invalid-input`).
     - Rejects unknown `moduleId` (`unknown-module`), `fixed` modules (`unsupported-oversampling`), or factors exceeding `maxFactor` (`invalid-input`).
     - Runs inside `workbench.drafts.exclusive()` with `requireCurrentEditor(expectedRevision)`.
     - Never modifies the user's local `deviceCap` (user-owned safety control).
   - Output: `{ oversampling, appliedModules, playbackHealth, revision }`.
   - Register `set_oversampling: 'Set oversampling'` in `TOOL_NAMES` (`src/js/ui/rack-analysis.js`) so every agent change appears in **Analysis → Activity**.
4. **`measure_audio`:** Automatically returns the enriched `playbackHealth` snapshot so agents can pair spectral alias checks with DSP load verification and step rates down (`4× → 2× → 1×`) if `oversamplingWarning` triggers.

---

## 7. Failure modes, baselines, and validation plan

### Audio baselines and measurable targets

| Fixture | Metric | Target |
| --- | --- | --- |
| `RING` (`1 kHz` + `7 kHz`, ±5 V) | Worst non-sum/diff aliased bin at 48 kHz | `4×` reduces folded alias floor by ≥ 40 dB vs `1×`. |
| `FOLD` (`2 kHz`, Fold `0.9`, Sym `0.2`) | Worst non-harmonic bin at 48 kHz | `4×` reduces alias spur vs `1×` ADAA; DC remains `< 2 mV`. |
| `VCO` hard sync (`110 Hz → 1,320 Hz`) & `VCF` driven sweep | Folded spectral residual vs 16× reference | Measurable alias reduction at `2×` and `4×` with finite ±5 V output. |
| `FOLD (4×) → SAT (4×)` chain | End-to-end impulse latency & harmonic floor | Direct `4×` transfer between `FOLD` and `SAT` (internal `SAT` FIR bypassed); latency equals boundary-only FIR delay. |
| Regression compatibility | All 34 public patch snapshots + factory patches at default `1×` | Byte-identical `stateHash` and sample-identical 8 s renders vs pre-change baseline. |

### Failure modes to cover with failing-first tests

1. **Boundary signal integrity:** 5 ms `gate`/`trigger` pulse across `1× → 4×` and `4× → 1×` preserves exact onset without Gibbs double-triggering or dropped pulses; stepped `V/Oct` `cv` across `1× → 4×` shows zero FIR overshoot/lag.
2. **OCTO bridging:** `VCO (4×) → OCTO SEND → OCTO RECEIVE → FOLD (4×)` and `VCO (4×) → OCTO → OUT (1×)` compile and route without buffer-length mismatch errors.
3. **Cross-rate feedback:** `A (4×) ↔ B (1×)` loop remains finite, retains delayed feedback buffer across unrelated live edits, and clears on `reset()`.
4. **No double-oversampling / no downgrading:** `SAT`, `WARM`, `ANALOG VCF`, `TAPE` Studio, `T-GATE`, and `2×` internal modules bypass redundant internal stages at 96/192 kHz while maintaining ≥ `minFactor` total rate at `1×`/`2×` graph settings.
5. **Patch & server boundaries:** Default `1×` omits `oversampling` (preserving `stateHash`); `server/services/validation.js` and `patch-format.js` reject `fixed` module overrides, unknown IDs, invalid factors (`3`, `8`, `0`), and unsafe keys; compact URL round-trips preserve `oversampling`; copy/paste keeps module overrides without leaking `global`.
6. **Overload attribution & device cap:** Synthetic `4×` overload sets `oversamplingWarning: 'overload'` with offending module IDs; synthetic `1×` reverb overload keeps `oversamplingWarning: 'none'`; enabling `deviceCap = 1` drops effective worklet rates to `1×` without setting `hasUnsavedChanges` or altering `serializePatch()`.
7. **UI & WebMCP:** Zero DOM nodes added inside `.module` faceplates; toolbar button, popover, right-click menu, multi-select apply, `Escape`/focus restoration, and `.module-label` tooltip work in light/dark themes; WebMCP `describe_modules`, `get_rack`, `set_oversampling`, and `measure_audio` enforce revisions and log to `RackActivity`.

---

## 8. Phased implementation order

1. **Phase 1 — Capability metadata & internal adaptive oversampling**
   - Add `oversampling` validation to `src/js/rack/module-contract.js` and capability declarations to the core modules.
   - Update internal-oversampled modules (`sat`, `warm`, `analog-vcf`, `tape` Studio, `tgate`, `strip`, `comp`, `formant`, drums/voices) to scale internal FIR stages cleanly at `>= 88200` and `>= 176400` Hz.
   - Tests: contract tests, per-module `44.1/48/96/192 kHz` parity/alias tests, `npm run audit:dsp -- --matrix --strict-voltage`.
2. **Phase 2 — Multi-rate graph & worklet execution**
   - Update `src/js/audio/graph.js`, `src/js/audio/octo-routing.js`, and `src/js/audio/worklet/processor.js` for per-module `(hostRate * G, blockSize * G)` instantiation, direct same-rate routing, signal-aware boundary converters, selective rebuild on `G` change, and `OUT` decimation.
   - Tests: `tests/audio/graph.test.js` & worklet multi-rate/boundary/OCTO/feedback/alias tests.
3. **Phase 3 — Persistence, DB validation, URL codec & Patch Script**
   - Update `src/js/app/rack-state.js`, `src/js/app/rack-host.js`, `src/js/app/patch-format.js`, `src/js/app/patch-url-codec.js`, `server/services/validation.js`, and `src/js/patch-script/{builder,compiler,formatter,evaluator-limits,draft-service}.js`.
   - Tests: `tests/app/patch-format.test.js`, URL codec round-trips, server validation/DB save tests, Patch Script round-trips, factory patch `stateHash` invariance.
4. **Phase 4 — Overload attribution, device cap & zero-faceplate UI**
   - Extend `processor.js`, `worklet-engine.js`, `playback-health.js`, `rack-host.js`, `index.html`, `rack-oversampling.js`, `rack-dom.js`, `control-value-tooltip.js`, and `app.js`.
   - Tests: health/attribution unit tests, UI/keyboard/tooltip/cap tests, browser AudioWorklet profiling & overload verification.
5. **Phase 5 — WebMCP & documentation**
   - Extend `src/js/app/webmcp.js`, `src/js/ui/rack-analysis.js`, `docs/webmcp.md`, `docs/architecture.md`, `docs/patch-workbench.md`, and `AGENTS.md`.
   - Tests: WebMCP tool schema/execution/error/activity tests + full `npm test` and browser verification.
