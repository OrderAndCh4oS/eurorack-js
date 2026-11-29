# Arpeggiator (arp)

## Hardware Reference
- **Based on**: [2hp Arp](http://www.twohp.com/modules/p/arp)
- **Manual**: [Arp Manual PDF](https://www.twohp.com/modules/p/arp) (download from product page)
- **ModularGrid**: [2hp Arp](https://www.modulargrid.net/e/2hp-arp)

## Specifications

### Features
- Gate-driven arpeggiator
- 13 chord types (triads and sevenths)
- 4 playback modes (up, down, up-down, random)
- 1-2 octave range
- V/Oct tracking on root CV input
- Voltage control over root and chord type
- Depth: 42mm

### Power (Hardware)
- +12V: 40mA
- -12V: 7mA

### Controls
- **Root**: Root note (0-11 = C through B)
- **Chord**: Chord type selection (13 types)
- **Mode**: Playback direction (4 modes)
- **Octaves**: Range switch (1 or 2 octaves)

The panel and patch parameter both use literal octave counts. Early v3 panels
also saved zero for the one-octave setting. The ascending-mode check clocks
each supported chord through two complete passes and measures pitch in volts.
The rack default is chord index 1 (major seventh in the implemented table).

### Inputs
- **Trigger**: Advance to next note (0.4V threshold)
- **Reset**: Return to first note in pattern
- **Root CV**: V/Oct pitch offset for root
- **Chord CV**: Chord type modulation

### Outputs
- **V/Oct**: Pitch CV output
- **Gate**: 0/10V gate output while trigger input is high (app adaptation for patching envelopes/VCAs)

### Indicators
- **Step LED**: Flashes on each step

## Chord Types

| Index | Name | Intervals (semitones) |
|-------|------|----------------------|
| 0 | Major | 0, 4, 7 |
| 1 | Major 7th | 0, 4, 7, 11 |
| 2 | Dominant 7th | 0, 4, 7, 10 |
| 3 | Minor | 0, 3, 7 |
| 4 | Minor 7th | 0, 3, 7, 10 |
| 5 | Diminished | 0, 3, 6 |
| 6 | Half-diminished 7th | 0, 3, 6, 10 |
| 7 | Diminished 7th | 0, 3, 6, 9 |
| 8 | Augmented | 0, 4, 8 |
| 9 | Augmented 7th | 0, 4, 8, 10 |
| 10 | Sus4 | 0, 5, 7 |
| 11 | Sus4 major 7th | 0, 5, 7, 11 |
| 12 | Sus4 minor 7th | 0, 5, 7, 10 |

## Playback Modes

| Index | Name | Behavior |
|-------|------|----------|
| 0 | Up | Ascending: 0, 1, 2, 3, 0, 1, 2, 3... |
| 1 | Down | Descending: 3, 2, 1, 0, 3, 2, 1, 0... |
| 2 | Up-Down | Pendulum: 0, 1, 2, 3, 2, 1, 0, 1... |
| 3 | Random | Random selection each step |

## DSP Implementation

### Sequence Building
```javascript
function buildArpSequence(chordIntervals, octaves, mode) {
    let sequence = [];

    // Add base chord notes
    for (const interval of chordIntervals) {
        sequence.push(interval);
    }

    // Add octave copies
    if (octaves === 2) {
        for (const interval of chordIntervals) {
            sequence.push(interval + 12);
        }
    }

    // Reorder based on mode
    switch (mode) {
        case 'down':
            sequence.reverse();
            break;
        case 'upDown':
            // 0,1,2,3 → 0,1,2,3,2,1
            const ascending = [...sequence];
            const descending = [...sequence].reverse().slice(1, -1);
            sequence = [...ascending, ...descending];
            break;
        case 'random':
            // Handled at step time
            break;
    }

    return sequence;
}
```

### Step Advancement
```javascript
// On trigger rising edge
if (triggerActive && !lastTriggerState) {
    if (mode === 'random') {
        currentStep = Math.floor(Math.random() * sequence.length);
    } else {
        currentStep = (currentStep + 1) % sequence.length;
    }
}

// Calculate output pitch
const noteInSemitones = rootNote + sequence[currentStep];
output = noteInSemitones / 12;  // Convert to V/Oct

// App adaptation: emit a gate alongside the pitch CV so audible arp
// patches can close immediately when the trigger/clock is removed.
gate = triggerActive ? 10 : 0;
```

### V/Oct Handling
```javascript
// Root CV adds to base root (V/Oct = semitones × 12)
if (rootCV) {
    rootNote += rootCV * 12;
}

// Output in V/Oct format
output = (rootNote + sequenceNote) / 12;
```

### Key Concepts
- **Gate-driven**: Advances on each trigger, not free-running
- **Gate output adaptation**: Mirrors trigger presence so downstream envelopes and VCAs do not latch open after clock removal
- **V/Oct tracking**: Root CV input follows standard
- **Chord CV**: Allows external modulation of chord type

## DSP References
- [Arpeggiator Design](https://www.soundonsound.com/techniques/creating-arpeggios)
- [V/Oct Standard](https://learningmodular.com/glossary/v-oct/)
- [Music Theory - Chord Construction](https://www.musictheory.net/lessons/40)

## Potential Improvements
- Add more chord types (9ths, 11ths, etc.)
- Implement latch mode (hold notes after trigger)
- Add probability per step
- Implement custom chord entry

## Sources
- [2hp Arp Product Page](http://www.twohp.com/modules/p/arp)
- [ModularGrid - 2hp Arp](https://www.modulargrid.net/e/2hp-arp)

## DSP Audit (2026-07-11)

- **Runtime matrix**: deterministic stimulus completed at 44.1, 48, and 96 kHz with 128- and 512-sample blocks; outputs were finite and input/output buffer identities remained stable.
- **Before remediation**: `cv` (cv) measured -5.00..6.25 V against -5..5 V
- **After remediation**: Output contract now covers -5..47/6 V; strict matrix passes.
- **Coverage**: Focused DSP coverage exists in `tests/dsp/arp.test.js`; the audit harness supplements rather than replaces its behavioral assertions.
- **Interpretation**: this baseline detects runtime, range, reset, and broad spectral regressions. It does not establish hardware fidelity or replace listening tests and module-specific assertions.
- **Status**: confirmed contract and range findings are resolved; broader listening and characterization work remains tracked centrally.

## Feedback Remediation (2026-07-30)

- The official 2017 manual states that Chord CV accepts 0-5 V, is added to the
  chord knob position, and spans Major at the far-left endpoint through Sus 4
  Min 7 at the far-right endpoint. The app therefore maps 0-5 V linearly across
  the 13 chord indices, adds that index offset to the discrete knob value, and
  clamps at the final chord rather than wrapping.
- Chord selection is evaluated per sample so an LFO routed to `chordCV` changes
  the active chord without waiting for a main-thread parameter update.
- The manuals specify a 0.4 V reset threshold and describe reset as returning
  the arpeggio to its root. When reset and clock rise on the same sample, reset
  wins so the simultaneous clock cannot immediately move the sequence away
  from the root.
- Focused regression targets: full-scale Chord CV selects the thirteenth chord,
  CV adds to and saturates the knob selection, and simultaneous reset/trigger
  leaves the current step and pitch at the root.

### Sources added

- [2hp Arp Manual (2017)](https://static1.squarespace.com/static/573b5370b09f9524489340f2/t/59f34fdd24a694ad626f2db4/1509117929411/2hp_Arp.pdf)
  - 2hp, 2017, accessed 2026-07-30. Primary source for additive 0-5 V
    Root/Chord CV behavior, chord endpoints, reset behavior, and the chord list.
- [2hp Arp Manual (2023)](https://static1.squarespace.com/static/573b5370b09f9524489340f2/t/65ef359fff75066fbf454858/1710175647589/2hp_Arp_Manual_2023.pdf)
  - 2hp, 2023, accessed 2026-07-30. Primary cross-check for the 0-5 V Chord CV
    range and 0.4 V trigger/reset thresholds.

## Panel layout plan (2026-11-28)

Three knobs and the octave switch sit over a pair of outputs and two pairs of trigger and note inputs. The baseline is the 4 HP panel in the November 28 rack capture. Check the 3 HP layout at native scale in both skins for complete labels, clear socket separation, and unchanged control hit sizes. The [rack renderer](../../src/js/ui/renderer.js) supplies the existing controls and bindings. This change is confined to panel presentation and retains the saved patch and audio contracts.

Chromium rendered the revised panel at 54 px (3 HP) with 10 control and socket targets. All four light/dark and skin combinations passed the bounds, overlap, and pointer-center checks. The [catalogue audit](../topics/panel-layout-audit.md) records the original and revised widths.

## Industrial control spacing plan (2026-11-29)

Keep the octave switch and three pitch controls in one column, and offset the six sockets. In the native v6 reference, the closest knob pair (chord/mode) had 12 px of clear space, and the closest jack pair had 0 px. Compare both Industrial appearances against the [module renderer](../../src/js/ui/renderer.js) at 18 px per HP. Measure closest painted-circle edges including diagonal and cross-row pairs, with 8 px as the dial spacing target. Check caption and socket visibility while retaining the existing rack width and patch bindings.

Native Chromium captures of the 3 HP panel in Industrial light and dark measured 12 px between knobs and 8.06 px between jacks at the closest pair. All 10 interactive targets stayed reachable and the panel contained every visible caption.
