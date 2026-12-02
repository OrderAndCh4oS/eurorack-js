# eurorack-js

Browser-based Eurorack modular synthesizer and patch-sharing community. Build a rack, make sounds, and share your patches for other people to play and remix.

Use **Dark mode** in the top bar to switch the Industrial palette. Your browser remembers the setting across the rack, library, documentation, and MIDI tools.

**[Try it live](https://eurorackjs.orderandchaos.xyz)**

![Evolving Drone Patch](screen-grab.png)

## Patches and community

Play the synth and explore public patches without an account. Sign in with Google or an email link to save patches to your account, publish your own, and give other people's patches a thumbs-up.

- **Discover patches.** Browse **Public patches** with rack previews, descriptions, and creator credits. Open any patch directly in the rack to play it or try changes.
- **Find something new.** Search the catalogue and sort by **Newest** or **Most popular**, ranked by thumbs-up received across all time, the past day, week, month, or year. Search, filters, and cursor-based pagination live in the URL, so links, refresh, and browser back/forward preserve your place.
- **Save privately or publish.** **My patches** brings together browser saves and account patches. Account patches can be private or public, and you can change their visibility later. Give any save a name; account saves also have a description.
- **Copy and remix.** **Save a copy** makes an independent patch. Copies of account patches preserve the original creator's credit and record their source like a fork. Account copies start private; save again and choose Public when you're ready to share yours.
- **Give a thumbs-up.** Like other people's public patches, or remove your thumbs-up later. These votes determine the popularity rankings.
- **Choose your public name.** Open **My profile** beside Sign out to update the name shown on your account patches and creator credits on account copies. Those credits update without resaving each rack; browser copies retain their imported credit text. Your email address is not displayed publicly.

### Sharing links

Saved account patches have a stable URL at `/patches/<ULID>`. **Copy URL** shares that address, and saving from the rack updates the browser URL to match. Visitors open the saved patch directly in the rack, and later saves appear at the same address. Private patches remain accessible only to their owner.

Public saved patches include Open Graph and Twitter/X cards with the patch title, description, and a rack-only image. Saving a patch generates light and dark previews from the same rack. The gallery and patch details follow the top-bar **Dark mode** toggle. Opening Public patches or My patches automatically fills in missing preview images for the patches on that page.

**Copy snapshot link** shares the current rack, including unsaved edits, inside the URL fragment (`#patch=…`). It is a fixed snapshot. Social previews of snapshot links show the homepage card. To share a card with the patch’s own title and image, use **Copy URL** on a public saved patch.

## Test and Learning Patches

Open **Module demos** to browse the built-in instruments by family, read a listening guide or play its wired demo. The directory also includes integration patches. [Synth Voice Basics](docs/synth-voice-demos.md) walks through current oscillator, envelope, filter, modulation and sequencer examples. MIDI patches need a MIDI source.

## MIDI input and output

Open **MIDI Setup** in the desktop rack toolbar to choose ports for a controller, a hardware synth or a DAW. **MIDI-CV** turns incoming notes into pitch and gate, **M‑CLK** follows incoming clock and transport, and **MIDI OUT** sends a rack sequencer’s notes to the selected output. [MIDI input and output guide](docs/midi.md)

**Open MIDI starter** gives you a voice to play on channel 1, a clocked sequence to record on channel 2 and a stereo recorder. The guide includes a two-track setup for a DAW and worked examples for Ableton Live and REAPER. [Connect a DAW](docs/midi.md#connect-a-daw) · [Record rack audio](docs/midi.md#record-rack-audio)

## Code and connection checks

**Code** opens the [Patch Workbench](docs/patch-workbench-guide.md). Its **Patch** tab builds a rack with JavaScript using the same modules and cables as the graphical editor. Validate a script, inspect its warnings, then apply that exact result. Patch scripts run in an isolated worker with network and storage access blocked. Applied changes remain unsaved until you save the patch.

The **Modules** tab lists **Your modules** first and lets you search the built-in modules' exact, read-only source, fetched when selected. Create, import and edit your own self-contained module definitions here. **Save** keeps an inert draft in browser storage; **Use module** runs it and adds it to the rack. Module code is trusted JavaScript outside the patch-script sandbox. Executable revisions are immutable, so editing a module does not change older local patches. These definitions stay in this browser and cannot be included in account or public patches. See [Browser-local Authoring](docs/creating-modules.md#browser-local-authoring).

**Debug**, beside Code, highlights modules with no cables, unconnected outputs, and branches that do not reach an output or monitor. Select an issue to find its module. Checks update as you patch, work with audio stopped, and stay out of saved rack images. Spare jacks and feedback are allowed; these checks inspect wiring rather than measure sound.

**Analysis**, beside Start, measures the playing rack's final stereo output with Rust/Wasm. It shows output levels, loudness, stereo and spectral measurements alongside the full JSON. Measurements run locally and work without a connected agent.

A compatible browser agent can inspect module contracts, validate JavaScript and apply a retained draft through WebMCP. **Analysis → Activity** shows each tool call, its timing, request and response. For an OBS walkthrough, ask the agent to build the patch one playable layer at a time, test each layer, and hold a caption on the relevant module between edits. See the [WebMCP walkthrough](docs/webmcp.md#record-a-live-walkthrough).

While the rack plays, an agent can sweep a filter, fade a mix or move several controls together. Give each move a target value, duration and easing curve. The agent can address knobs directly or use MIDI CC mappings shared with hardware controllers. [Perform a playing rack](docs/webmcp.md#perform-a-playing-rack)

## Introduction and documentation

**Introduction** (`/introduction`) introduces the instrument, community patch sharing, code editor and WebMCP. **Docs** (`/docs`) contains synth voice basics, MIDI routing for hardware and DAWs, the patch scripting guide, API reference, WebMCP guide, architecture and module-authoring documentation. Both are available from the app navigation. Reading them from the rack preserves the open patch and editor work. Direct links serve readable HTML without starting the instrument.

The documentation source lives in [`docs/`](docs/index.md). Run `npm run build` with Node 22.17 or later. Marked prepares the guide content and SvelteKit prerenders the docs index, individual guides and module directory to HTML. Edit the original Markdown to change a guide. To publish another guide, add it to [the docs manifest](scripts/docs-manifest.mjs). Code examples, contents menus and links to sections work with JavaScript disabled.

Vercel serves the rack entry page, introduction, legal pages, docs, module demos and the My patches shell as static files. The browser fills My patches from local storage and the signed-in account. The public catalogue and individual shared patch pages render on request so a change in visibility takes effect on the next request. Crawlers can follow ordinary patch links or use the two sitemaps in `robots.txt`. The build writes `/sitemap.xml` for stable routes. The server reads current public records for `/sitemap-patches.xml`.

Every page starts a background download of the instrument and its built-in module definitions. Opening a saved patch fetches its state alongside the instrument. The patch library also warms the first row of cloud patches and starts a read when another card receives pointer hover or keyboard focus. Those reads use the visitor's session and stay in tab memory. Audio starts when the visitor presses Play.

Every page also preloads the first 24 public patch cards and queues their WebP thumbnails in the selected Industrial palette. Returning to the public library displays cached public summaries while a fresh read checks for changes. The tab keeps those summaries for up to ten minutes. Account actions and reactions come from the current session.

When the server confirms a save, the current session can reopen that rack revision immediately. My patches and the public library update their cached cards, then refresh the affected lists and pagination in the background. Private rack state and owner controls stay in the signed-in session.

After the current page, patch reads and public previews finish loading, the browser uses idle time to warm the module demo directory, its first page of thumbnails in the active palette, and the static documentation. It downloads one item at a time and gives a hovered or focused guide priority over the remaining guides. On a later visit, a small manifest identifies changed pages by their content hashes. Opening a guide from the rack displays any cached copy while checking for an update and keeps the playing rack, reading position and keyboard focus intact.

Each built-in module has a musician’s guide in [docs/modules](docs/modules). Its entry in [the demo directory](src/js/config/module-demos.js) supplies the introduction and names a real patch from the test catalogue. The docs build uses that patch’s light and dark rack previews. When changing a panel or its demo, update the guide and run the module guide contract tests.

The Introduction demo lives in [`demo-introduction.js`](src/js/config/patches/demo-introduction.js). Its banner image and **Open in rack** button use that same built-in patch; opening it leaves the rack at `/` without a snapshot hash. After editing the patch, start `npm run dev:previews`; this serves the instrument without checking the still-outdated images. In another terminal, run `npm run build:introduction-preview -- http://127.0.0.1:4176`, then `npm run build:social-cards`, then `npm run build`. Commit the generated files in `src/patch-previews/introduction/` and `src/social-cards/` with the patch. Normal builds check that the images match their source; browsers select a cached static WebP by screen size and pixel density.

The rack homepage (`/`), Introduction and every docs page have their own 1200×630 Open Graph and X/Twitter cards. Each card pairs the page title and description with the demo rack. Run `npm run build:social-cards` after changing that metadata or the demo image. The build copies the optimized PNGs from `src/social-cards/`, and Vercel serves their content-hashed filenames with a one-year immutable cache. The initial HTML includes the canonical URL, title, description, absolute image URL, dimensions and alt text for social crawlers. The sitemap and `robots.txt` expose the public routes.

## Modules

Built-in modules are registered in the order listed by `src/js/rack/module-manifest.js` and grouped by each module definition's sidebar category.

### MIDI
| ID | Module | Description |
|----|--------|-------------|
| `midi-cv` | MIDI-CV | Mono MIDI-to-CV interface with pitch, gate, velocity, and mod outputs |
| `midi-4` | MIDI-4 | Four-voice polyphonic MIDI-to-CV interface |
| `midi-cc` | MIDI-CC | Four assignable MIDI CC to CV outputs |
| `midi-clk` | M-CLK | MIDI clock, reset, and run outputs |
| `midi-drum` | MIDI-DRUM | MIDI drum pads to trigger outputs plus velocity CV |
| `midi-out` | MIDI OUT | Converts pitch, gate and optional velocity to notes on a chosen MIDI output |

### Clock
| ID | Module | Description |
|----|--------|-------------|
| `clk` | CLK | Master clock with adjustable rate, pause control, and rate CV |
| `div` | DIV | Dual clock divider/multiplier with CV rate control |
| `swing` | SWING | Clock swing processor with straight and swung/humanized trigger outputs |
| `burst` | BURST | Pingable burst generator for ratchets, probability, and trigger clusters |
| `gate-delay` | GATE DELAY | Dual retriggerable trigger delay and gate-length generator |
| `cascade` | CASCADE | Four rank-nested trigger lanes with live Fill and phrase-latched rotation |

### Sources
| ID | Module | Description |
|----|--------|-------------|
| `nse` | NSE | White and pink noise generator |
| `vco` | VCO | Voltage-controlled oscillator with triangle, saw, and pulse outputs |
| `wavetable` | WAVE | Morphing wavetable oscillator with five Studio banks, bank CV, FM and sync |
| `complex-vco` | CPLX VCO | Through-zero FM/phase oscillator with fundamental, even, odd, and full outputs |
| `ensemble-vco` | ENSEMBLE | Sixteen-voice scale oscillator with stereo brass saws, per-voice drift, cross-FM and freeze |

### Voices
| ID | Module | Description |
|----|--------|-------------|
| `fold-perc` | FOLD PERC | Six-operator additive and FM percussion with partial damping and optional oversampled folding |
| `slice-sampler` | SLICE SAMPLER | Two WAV or live-recorded voices, four additional factory kits, authored slices and six assignable CV inputs |
| `pluck` | PLUCK | Plucked string voice with a sustained bowed-string exciter |
| `drone-voice` | DRONE VOICE | Seeded stereo oscillator swarm and metallic resonator |
| `anvil` | ANVIL | Industrial percussion. Move from a pitched drum to inharmonic metal and fold the sound on accented hits. |
| `snare-pro` | SNARE PRO | Dual-shell snare and rim. Set the shell and wire tails separately and fire the metallic rim with its own trigger. |
| `clap` | CLAP | Multi-burst handclap. Space the noise bursts across a backbeat and switch to Wide for a stereo slap. |
| `bd9` | BD9 | Tuned bass drum. Compare ghost and accented kicks, then sweep between a short beater and a sustained tuned sub. |
| `kick` | KICK | Velocity-sensitive kick with a dual-stage beater pitch sweep and Drive |
| `snare` | SNARE | Velocity-sensitive snare with detuned shells, stick transient and filtered wires |
| `hat` | HAT | Velocity-sensitive metallic hi-hat with open and closed triggers and a closed-hat choke |

### Modulation
| ID | Module | Description |
|----|--------|-------------|
| `lfo` | LFO | Low frequency oscillator with multiple waveforms |
| `quad-lfo` | Quad LFO | Quadrature sine LFO with 0, 90, 180, and 270 degree CV outputs |
| `rnd` | RND | Seeded random voltage generator with stepped, smooth, and gate outputs |
| `func` | FUNC | Function generator for envelopes, cycling LFOs, and slew behavior |
| `adsr` | ADSR | ADSR envelope generator with CV timing inputs |
| `ochd` | OCHD | Eight free-running triangle LFOs based on Instruo ochd |
| `chaos` | Chaos | Three correlated Lorenz chaotic CV axes with rate, character, reset, and lobe gate |
| `cv-rec` | CV REC | Dual arbitrary-CV/gate recorder with free-time and clocked looping |

### Sequencers
| ID | Module | Description |
|----|--------|-------------|
| `arp` | ARP | Triggered chord arpeggiator with root and chord CV |
| `changes` | CHANGES | Harmonic sequencer with voice leading and independent chord holds spanning 1, 2, 4 or 8 four-step groups |
| `refrain` | REFRAIN | Seed-CV-addressable phrase-form sequencer with selective exact mutation, triggerable Recall, Hold, and four macro CV lanes |
| `seq` | SEQ | 8-step CV/gate sequencer with direction and range controls |
| `prob-seq` | PROB SEQ | 8-step probability trigger sequencer with ratchets, skips, conditional gates, and deterministic seeds |
| `gate-seq` | GATE SEQ | Four gate and velocity tracks with 1–64 steps, ratchets, fills, live mutes and eight presets |
| `seq-switch` | SEQ-SW | Clocked sequential switch for 4-to-1 and 1-to-4 signal routing |
| `euclid` | EUCLID | Euclidean rhythm generator with length, hits, and rotation controls |
| `turing` | TURING | Random looping sequencer based on Music Thing Turing Machine |

Refrain holds each four-lane tuple for 16 accepted clocks. When patching
`HARM` as an absolute selector into Changes or Arp, set the destination's
corresponding selector knob to `0`. Bipolar `SEED CV` addresses 121 nearby
deterministic forms at 12 seeds per volt; `ACTIVE` shows the committed seed and
`NEXT` previews the current target. Seed, Mutate, and Recall changes land on
the next 16-clock cell boundary, while Length and automatic evolution wait for
a natural loop boundary. The four lane buttons scope future mutations.

Panel or gate Hold captures the current Anchor and blocks unattended Seed-CV
activation and automatic mutation without stopping transport or deliberate
Seed, Mutate, Recall, and Length gestures. Live mutations and the captured
Anchor are volatile: reloading a patch or recreating audio reconstructs the
base pattern from panel Seed plus the first routed Seed-CV sample rather than
restoring the previous performance state; a restored Hold captures that
reconstructed base.

### Quantizers
| ID | Module | Description |
|----|--------|-------------|
| `quant` | QUANT | Pitch quantizer with selectable scales and trigger output |

### Filters
| ID | Module | Description |
|----|--------|-------------|
| `dj-filter` | DJ FILTER | Stereo LP/dry/HP sweep with cutoff tilt, resonance, range limits and performance bypass |
| `vcf` | VCF | State-variable filter with low-pass, band-pass, and high-pass outputs |
| `analog-vcf` | ANALOG VCF | Stereo nonlinear diode, ladder and SEM filter |
| `lpg` | LPG | Vactrol-style low pass gate with VCA, combo, and low-pass modes |
| `formant` | FORMANT | Stereo vowel filter with smooth morphs, shift, resonance and optional oversampled drive |
| `resbank` | RESBANK | Modal, sympathetic-string, and dispersive-string resonator bank |

### Effects
| ID | Module | Description |
|----|--------|-------------|
| `fold` | FOLD | Wavefolder for adding harmonic complexity |
| `ring` | RING | Ring modulator for signal multiplication |
| `vocoder` | VOCODER | 12-band channel vocoder with envelope shifting and direct sibilance |
| `dly` | DLY | Mono digital delay with time, feedback, mix, and CV control |
| `tape` | TAPE | Stereo tape delay with optional Studio saturation, varispeed, multi-head echoes, wow, crinkle, hiss and freeze |
| `strip` | STRIP | Console channel strip. Drive the mic preamp and sweep the bell EQ to remove boxiness or bring the attack forward. |
| `tgate` | TGATE | Transient gate. Key a gate from a separate trigger, sharpen the attack and set how far the tail falls. |
| `warm` | WARM | Stereo warming unit. Compress a stereo bus and blend four drive colors against the original drums. |
| `sat` | SAT | Stereo tube, tape and overdrive with parallel mix |
| `verb` | VERB | Stereo Hall, Small Room and bandwidth-limited Dirty Room with low-cut, pre-delay and modulation |
| `shimmer` | SHIMMER | Stereo pitch-feedback reverb with tank low-cut, freeze and pitch interval control |
| `chorus` | CHORUS | Stereo chorus effect |
| `phaser` | PHASER | Stereo phaser effect |
| `flanger` | FLANGER | Stereo flanger effect |
| `crush` | CRUSH | Stereo bit crusher and sample-rate reducer with a post-crush Tone control |
| `loop` | LOOP | Minimal looper with record, reverse, half-speed, and clear controls |
| `granulita` | GRANULITA | Stereo granular chord processor based on Noise Engineering Granulita Versio |
| `kaputt` | KAPUTT | Glitch effect. Twelve pads stutter, reverse, scramble, freeze and colour the last twelve seconds in time with the clock, by hand, by gate or by chaos. |

### Utility
| ID | Module | Description |
|----|--------|-------------|
| `sh` | S+H | Dual sample and hold |
| `logic` | LOGIC | Boolean gate operator with AND and OR outputs |
| `mutes` | MUTES | Four clickless audio/CV stems with independent latches, momentary passes, gate mutes and cascading inputs |
| `mult` | MULT | Two-input, six-output signal splitter |
| `octo-send` | OCTO SEND | Carries eight independent audio, pitch, gate or clock signals across rows on one LINK cable |
| `octo-receive` | OCTO RECEIVE | Breaks out a LINK cable on eight matching numbered outputs |
| `matrix` | MATRIX | 4x4 DC-coupled matrix mixer with unipolar and bipolar output modes |
| `joystick` | JOY | X/Y performance CV controller with gate, trigger, CV modes, and runtime gesture recording |
| `envf` | ENVF | Envelope follower with normal and inverted CV outputs |
| `pitch-track` | PITCH TRACK | Monophonic audio-to-continuous-1 V/oct tracker with held pitch and validity gate |
| `vca` | VCA | Dual voltage-controlled amplifier |
| `atten` | ATTN | Dual attenuverter with offset controls |
| `slew` | SLEW | Dual slew limiter for portamento and CV smoothing |
| `db` | DB | Stereo VU/peak meter with audio passthrough |
| `pwm` | PWM | Pulse-width modulator with complementary outputs |
| `cmp2` | CMP2 | Dual window comparator with logic outputs based on Joranalogue Compare 2 |
| `comp` | COMP | Stereo-linked Comp, Limit and Vari-Mu modes with selectable Clean, DBX and Vari-Mu bus color, detector trim, sidechain filtering and gain-reduction CV |
| `mix` | MIX | Four-channel mixer with level controls |
| `scope` | SCOPE | Dual-channel oscilloscope with scope, X-Y, and tuning modes |
| `spectrum` | SPECTRUM | Real-time FFT spectrum analyzer with audio passthrough |
| `plot` | PLOT | Waveform plotter and signal monitor with trigger input |
| `spectrogram` | SPECTRO | Scrolling spectrogram analyzer with audio passthrough |
| `rec` | REC | WAV recorder with stereo passthrough |

### Output
| ID | Module | Description |
|----|--------|-------------|
| `out` | OUT | Stereo output to speakers |

### Other

| ID | Module | Description |
|----|--------|-------------|
| `spacer` | Spacer | Fill 1–84 HP with one of six prints in light and dark palettes. Right-click to change a panel’s print or width. |

## Patch Workbench

Open **Code** in the app toolbar to build and debug racks with client-side JavaScript. The workbench provides syntax highlighting; themed surrounding controls; module, parameter, control-state, MIDI, and direction-aware socket completion; non-mutating validation; atomic Apply; AudioWorklet profiling; named local scripts; and graphical-rack snapshots.

Use `.module('type')` for canonical auto-incremented names such as `vco_1` and `vco_2`, or `.module('type', 'name', params)` when a stable name is useful. `add('type')` uses the same naming rules and returns the resolved name for reusable systems. Ordinary JavaScript functions can package voices, drum kits, modulation buses, and effect chains.

<!-- executable-patch -->
```javascript
patch()
  .module('vco', 'osc', { coarse: 0.3 })
  .module('out', 'main', { volume: 0.65 })
  .connect('osc.triangle', 'main.L')
  .connect('osc.triangle', 'main.R')
```

Start with the **[Patch Workbench Guide](docs/patch-workbench-guide.md)**, then use the **[Patch Workbench Reference](docs/patch-workbench.md)** for the complete builder API, shortcuts, completion behavior, commands, safety model, and troubleshooting.

## Architecture

Self-contained module system where each module is a folder containing DSP + UI. `RackHost` owns the rack and synchronizes stable main-thread UI mirrors with production DSP instances in a required `AudioWorklet`.

See **[Codebase Architecture and Schemas](docs/architecture.md)** for the operational mental model, repository map, thread ownership, plugin loading, telemetry, routing rules, and complete schemas.

```
src/js/
├── index.js              # Public exports
├── app/                  # Browser app state, format/URL codec, and controllers
│   ├── app.js            # App bootstrap and event orchestration
│   ├── rack-host.js      # Authoritative rack/plugin/audio host
│   ├── rack-state.js     # Modules, rows, params, cables, patch state
│   ├── patch-format.js   # Strict v3 patch validation
│   └── patch-url-codec.js # Compact gzip/base64url shared link codec
├── audio/
│   ├── graph.js          # Compiled routing graph and feedback delays
│   ├── worklet-engine.js # Main-thread AudioWorklet controller
│   └── worklet/          # Audio-thread processor, MIDI service, telemetry, plugin registry
├── config/
│   ├── constants.js      # System constants
│   ├── test-patches.js    # Test patches shown in the app
│   ├── factory-patches.js # Complete regression/archive exports
│   └── patches/           # Retained test and example source files
├── midi/                 # MIDI manager, note output, standalone MIDI tool pages
├── modules/              # Module definitions
│   └── {moduleId}/
│       └── index.js      # DSP + UI
├── patch-library/        # Patch gallery views, routing, dialogs, and account flows
├── patch-script/         # Patch Script compiler, sandbox evaluator, and workbench
├── patches/              # Account API client, local patch store, catalogue URL state
├── previews/             # Offscreen rack preview renderer and preview cache
├── rack/                 # Rack infrastructure
│   ├── module-manifest.js # Module order, category taxonomy, dynamic imports
│   ├── core-definitions.js # Static core imports for the audio worklet
│   ├── module-contract.js # Port and DSP contract validation
│   └── registry.js       # Atomic trusted-plugin registry
├── site/                 # SEO/social page metadata, playable demos, preloading
├── ui/
│   ├── renderer.js       # Module panel lifecycle and bound toolkit
│   ├── declarative-panel.js # Declarative control and jack-grid rendering
│   ├── cable-geometry.js # Cable path and jack-position helpers
│   └── toolkit/          # UI components
└── utils/                # Utility functions
    ├── fft.js            # Preallocated, calibrated real FFT
    ├── interpolation.js  # Linear and circular-buffer interpolation
    ├── math.js
    ├── nested-access.js
    ├── oscillator.js     # Phase wrapping and PolyBLEP
    ├── slew.js
    ├── color.js
    └── voltage.js        # Shared voltage rail limiting
```

Account and community features run on Vercel Functions. Better Auth handles Google sign-in and app sessions. Neon managed Better Auth verifies email links delivered by Resend. Neon PostgreSQL stores accounts and patches, and private Vercel Blob stores rack images. The synthesizer and audio processing run in the browser. See [cloud setup](docs/cloud-setup.md) and [backend contracts](docs/cloud-backend.md).

Runtime invariants:

- Production DSP runs only in the audio worklet; UI mirrors never produce sound.
- Module input and output buffers keep stable identities for their DSP lifetime.
- Inputs accept one cable. Patching an occupied input is rejected; outputs support fan-out.
- Feedback edges have an explicit one-block delay.
- Patch activation is revision-acknowledged and atomic.
- Trusted plugins register matching main-thread and worklet contracts.

## Creating a Module

See the **[Module Creation Guide](docs/creating-modules.md)** for detailed documentation.

This basic sine LFO is a complete, useful source module:

```javascript
// src/js/modules/basic-lfo/index.js
import { wrapPhase } from '../../utils/oscillator.js';

export default {
    id: 'basic-lfo',
    name: 'Basic LFO',
    hp: 4,
    color: 'module-color-six',
    category: 'modulation',

    createDSP({ sampleRate = 44100, bufferSize = 512 } = {}) {
        const sine = new Float32Array(bufferSize);
        let phase = 0;

        return {
            params: { rate: 1 },
            inputs: {},
            outputs: { sine },
            leds: { phase: 0.5 },

            process() {
                const rate = Math.max(0.05, Math.min(20, this.params.rate));
                for (let i = 0; i < bufferSize; i++) {
                    sine[i] = Math.sin(phase * Math.PI * 2) * 5;
                    phase = wrapPhase(phase + rate / sampleRate);
                }
                this.leds.phase = sine[bufferSize - 1] / 10 + 0.5;
            },

            reset() {
                phase = 0;
                sine.fill(0);
                this.leds.phase = 0.5;
            }
        };
    },

    ui: {
        leds: ['phase'],
        knobs: [{ id: 'rate', label: 'Rate', param: 'rate', min: 0.05, max: 20, default: 1 }],
        outputs: [{
            id: 'sine', label: 'Sine', port: 'sine', signal: 'cv',
            voltage: { min: -5, max: 5 }
        }]
    }
};
```

The `ui` declaration is the public parameter and port schema. The DSP keeps its phase private, fills the same output buffer every block, and scales the waveform to the declared ±5V range. `reset()` restores both internal state and observable outputs deterministically.

Built-in modules are registered in `src/js/rack/module-manifest.js`. Private account saves and public patches accept built-in modules only. They do not accept module JavaScript or external or browser-local plugin dependencies.

To contribute a module, follow [Creating Modules](docs/creating-modules.md#contribute-a-module): research, implement and test locally, then submit a [GitHub pull request](https://github.com/OrderAndCh4oS/eurorack-js/pulls). Modules become available in the hosted app after maintainer review, merge and deployment.

The trusted `registerPlugin(manifest)` API remains available for local development and embedding. Plugins provide main-thread definitions and a worklet entry point; the module creation guide documents that contract.

Built-ins must also be statically imported by `src/js/rack/core-definitions.js`; contract tests keep its order aligned with the manifest.

## Patch Format

Patch state is canonicalized to version 3 and declares the exact plugin patch contracts it needs:

```javascript
{
    version: 3,
    plugins: { core: 1 },
    modules: [
        { id: 'vco_1', type: 'vco', row: 1, index: 0 },
        { id: 'out_1', type: 'out', row: 1, index: 1 }
    ],
    params: { vco_1: { coarse: 0.35 } },
    cables: [{ fromModule: 'vco_1', fromPort: 'triangle', toModule: 'out_1', toPort: 'L' }],
    midiMappings: {}
}
```

Only version 3 patches are accepted. Parameters must belong to the referenced module and be declared by its UI contract; unknown modules, parameters, plugin versions, ports, and duplicate input destinations reject the patch atomically.

Every module type must belong to a declared plugin. Missing plugins, unknown ports, missing endpoints, and duplicate input destinations reject the patch atomically.

## Voltage Standards

- **Audio**: ±5V bipolar
- **Gates**: 0V (off) / 10V (on)
- **Triggers**: 5-10ms pulse at 5-10V
- **Pitch CV**: 1V/octave

## Development

```bash
npm test         # Run tests
npm run test:e2e # Run Chromium AudioWorklet smoke tests
npm run audit:dsp # Run deterministic DSP audit scenarios
npm run audit:dsp -- --matrix --strict-voltage # Enforce every declared voltage contract
npm run dev      # Build browser dependencies and start the app/API
```

Open `http://127.0.0.1:4176`. AudioWorklet requires a supported browser and secure context; localhost qualifies for local development.

The rack, browser saves, snapshot links, and module demos work without cloud credentials. To enable accounts and community features locally, follow [cloud setup](docs/cloud-setup.md) using [`.env.example`](.env.example).

Use `npm run audit:dsp -- --matrix --strict-voltage` to cover 44.1, 48, and 96 kHz at 128- and 512-sample block sizes and fail on contract violations. See [the sound engineering audit](research/sound-engineering-review.md) for scope, limitations, and current priorities.

## License

MIT
