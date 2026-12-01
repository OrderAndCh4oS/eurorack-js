import { clamp, expMap } from '../../utils/math.js';
import { createOversampler2x } from '../../utils/oversampling.js';
import { polyBlep, wrapPhase } from '../../utils/oscillator.js';
import { softLimitVoltage } from '../../utils/voltage.js';

const MAX_VOICES = 16;
const FREEZE_THRESHOLD = 2.5;

const SCALE_GROUPS = Object.freeze([
    Object.freeze([
        [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
        [0, 2, 4, 5, 7, 9, 11],
        [0, 2, 3, 5, 7, 8, 10],
        [0, 2, 3, 5, 7, 9, 10],
        [0, 2, 4, 7, 9],
        [0, 3, 5, 7, 10],
        [0, 2, 5, 7, 10],
        [0, 1, 4, 5, 7, 8, 11],
        [0, 2, 4, 6, 8, 10],
        [0, 3, 6, 9]
    ]),
    Object.freeze([
        [0, 12],
        [0, 7.02, 12],
        [0, 3.86, 7.02, 10.88, 12],
        [0, 5.04, 7.02, 12],
        [0, 2.04, 3.86, 5.51, 7.02, 8.41, 9.69, 10.88, 12],
        [0, 4.98, 9.69, 12],
        [0, 6, 12],
        [0, 2.31, 4.62, 6.93, 9.24, 12],
        [0, 1.12, 4.77, 7.31, 10.16, 12],
        [0, 0.14, 7.02, 7.16, 12]
    ]),
    Object.freeze([
        [0, 5, 9, 14],
        [0, 3, 7, 10, 15],
        [0, 4, 11, 16],
        [0, 2.5, 6.5, 10.5, 15],
        [0, 1.7, 5.4, 9.8, 14.3],
        [0, 6.8, 11.1, 17],
        [0, 3.2, 8.1, 13.7],
        [0, 2, 7, 12, 19],
        [0, 4.5, 9.5, 15.5],
        [0, 1, 4, 8, 13, 19]
    ])
]);

function finite(value, fallback = 0) {
    return Number.isFinite(value) ? value : fallback;
}

function sanitizeScale(notes) {
    const clean = Array.isArray(notes)
        ? notes.filter(Number.isFinite).map(note => clamp(note, -48, 96))
        : [];
    clean.push(0);
    clean.sort((a, b) => a - b);
    const unique = [];
    for (const note of clean) {
        if (!unique.length || Math.abs(note - unique[unique.length - 1]) > 0.001) unique.push(note);
        if (unique.length === 16) break;
    }
    return unique;
}

function scaleSlot(group, scale) {
    return Math.round(clamp(group, 0, 2)) * 10 + Math.round(clamp(scale, 0, 9));
}

function addScaleNote(params, note = params.learnNote) {
    const slot = scaleSlot(finite(params.scaleGroup), finite(params.scale));
    const notes = params.scaleMemory?.[slot] || [0];
    return { ...params.scaleMemory, [slot]: sanitizeScale([...notes, finite(note)]) };
}

function deleteScaleNote(params) {
    const slot = scaleSlot(params.scaleGroup, params.scale);
    const notes = sanitizeScale(params.scaleMemory?.[slot] || [0]);
    if (notes.length > 1) notes.pop();
    return { ...params.scaleMemory, [slot]: notes };
}

function restoreScale(params) {
    const memory = { ...params.scaleMemory };
    delete memory[scaleSlot(params.scaleGroup, params.scale)];
    return memory;
}

function quantizePosition(position, notes, group, crossfade) {
    const span = group === 2 ? Math.max(1, notes[notes.length - 1] - notes[0]) : 12;
    const octave = Math.floor(position / span);
    const local = position - octave * span;
    let lower = notes[0];
    let upper = notes[0] + span;
    for (let i = 0; i < notes.length; i++) {
        if (notes[i] <= local) lower = notes[i];
        if (notes[i] >= local) { upper = notes[i]; break; }
    }
    if (upper < lower) upper += span;
    const low = lower + octave * span;
    const high = upper + octave * span;
    if (crossfade <= 0.001 || high === low) return position - low < high - position ? low : high;
    const fraction = clamp((position - low) / (high - low));
    const smooth = fraction * fraction * (3 - 2 * fraction);
    const blend = clamp(crossfade);
    const snapped = fraction < 0.5 ? low : high;
    return snapped * (1 - blend) + (low + (high - low) * smooth) * blend;
}

function twistPhase(phase, amount, mode) {
    if (amount <= 0) return phase;
    if (mode === 0) {
        const exponent = 1 + amount * 5;
        return phase < 0.5
            ? 0.5 * ((phase * 2) ** exponent)
            : 1 - 0.5 * (((1 - phase) * 2) ** exponent);
    }
    if (mode === 1) {
        const width = 1 - amount * 0.9;
        return phase < width ? phase / width : 0;
    }
    const steps = Math.max(4, Math.round(64 - amount * 60));
    return Math.floor(phase * steps) / steps;
}

function warpSample(value, amount, mode) {
    if (amount <= 0) return value;
    if (mode === 0) {
        const drive = 1 + amount * 6;
        // Wrap both signs with the same rounding as the original positive remainder.
        const phase = value * drive + 1;
        const positive = phase - 4 * Math.trunc(phase * 0.25) + 4;
        const folded = Math.abs(positive - 4 * Math.floor(positive * 0.25) - 2) - 1;
        return value * (1 - amount) + folded * amount;
    }
    if (mode === 1) {
        const order = Math.max(1, Math.round(1 + amount * 15));
        const x = clamp(value, -1, 1);
        // Exact Chebyshev polynomial T_n(x) = cos(n * acos(x)) via three-term recurrence.
        if (order === 1) return x;
        let prev = 1;
        let curr = x;
        const twoX = 2 * x;
        for (let k = 2; k <= order; k++) {
            const next = twoX * curr - prev;
            prev = curr;
            curr = next;
        }
        return curr;
    }
    const segments = Math.max(2, Math.round(2 + amount * 6));
    const stepped = Math.round(value * segments) / segments;
    return value * (1 - amount) + stepped * amount;
}

function brassSample(phase, halfIncrement, twist, twistMode, warp, warpMode) {
    // In the high register a handful of legal partials is cheaper and cleaner
    // than shaping a discontinuity. Fade top harmonics below the *output* Nyquist.
    const highMix = clamp((halfIncrement - 0.023) / 0.032);
    let additive = 0;
    if (highMix > 0) {
        const angle = 2 * Math.PI * phase;
        const twiceCos = 2 * Math.cos(angle);
        let previous = 0, current = Math.sin(angle);
        const limit = Math.max(1, Math.floor(0.25 / halfIncrement));
        for (let h = 1; h <= limit; h++) {
            const taper = clamp((0.25 - h * halfIncrement) / 0.035);
            additive -= (2 / Math.PI) * current * taper / h;
            const next = twiceCos * current - previous;
            previous = current; current = next;
        }
        if (highMix >= 1) return additive;
    }
    if (twistMode === 1 && phase >= 1 - twist * 0.9) return highMix * additive;
    const shaped = twistPhase(phase, twist, twistMode);
    const ramp = 2 * shaped - 1 - polyBlep(shaped, halfIncrement);
    const value = warpSample(ramp, warp, warpMode);
    return value + highMix * (additive - value);
}

function renderPanel(container, { instance, toolkit, onParamChange }) {
    const dsp = instance.dsp;
    const root = toolkit.createRow('ensemble-grid');
    const knobs = [
        ['root', 'Root', 0, 1], ['spread', 'Spread', 0, 1], ['pitch', 'Pitch', -2, 2],
        ['fine', 'Fine', -1, 1], ['scale', 'Scale', 0, 9], ['balance', 'Balance', 0, 1],
        ['detune', 'Detune', 0, 1], ['oscillatorCount', 'Voices', 1, 16], ['crossfade', 'XFade', 0, 1],
        ['crossFm', 'Cross FM', 0, 1], ['twist', 'Twist', 0, 1], ['warp', 'Warp', 0, 1],
        ['learnNote', 'Note', -24, 48], ['drift', 'Drift', 0, 1]
    ];
    knobs.forEach(([param, label, min, max]) => root.appendChild(toolkit.createKnob({
        id: param, label, param, min, max, value: dsp?.params[param], small: true
    })));
    root.appendChild(toolkit.createSwitch({
        id: 'wave', label: 'Sine/Brass', param: 'wave', value: dsp?.params.wave || 0
    }));
    container.appendChild(root);

    const modes = toolkit.createRow('ensemble-mode-grid');
    [
        ['scaleGroup', 'Scale Group'],
        ['crossFmMode', 'Cross FM'],
        ['twistMode', 'Twist'],
        ['warpMode', 'Warp'],
        ['stereoMode', 'Stereo'],
        ['freezeMode', 'Freeze Set']
    ].forEach(([param, label]) => modes.appendChild(toolkit.createButtonBank({
        id: param, label, param, values: [0, 1, 2], defaultValue: dsp?.params[param] || 0
    })));
    container.appendChild(modes);

    const actions = toolkit.createRow('ensemble-actions');
    actions.appendChild(toolkit.createActionButton({
        id: 'learnMode', label: 'Learn', param: 'learnMode', mode: 'toggle', value: dsp?.params.learnMode || 0
    }));
    actions.appendChild(toolkit.createActionButton({
        id: 'freeze', label: 'Freeze', param: 'freeze', mode: 'toggle', value: dsp?.params.freeze || 0,
        onChange(value) {
            if (Boolean(value) !== Boolean(dsp?.getFrozen())) dsp?.toggleFreeze();
            onParamChange('freeze', value);
        }
    }));
    for (const action of instance.def.ui.actions.filter(control => control.editState)) {
        actions.appendChild(toolkit.createActionButton(action));
    }
    container.appendChild(actions);

    container.appendChild(toolkit.createSection('Out'));
    const outputs = toolkit.createRow('ensemble-output-row');
    ['mono', 'outA', 'outB'].forEach(port => outputs.appendChild(toolkit.createJack({
        id: port, label: port === 'mono' ? 'Mono' : port === 'outA' ? 'A' : 'B', direction: 'output', signal: 'audio'
    })));
    container.appendChild(outputs);

    container.appendChild(toolkit.createSection('CV'));
    const inputs = toolkit.createRow('ensemble-input-grid');
    [
        ['root', 'Root'], ['pitch', 'Pitch'], ['scaleCv', 'Scale'], ['spreadCv', 'Spread'],
        ['balanceCv', 'Bal'], ['crossFmCv', 'XFM'], ['twistCv', 'Twist'], ['warpCv', 'Warp'],
        ['learn', 'Learn'], ['freeze', 'Freeze']
    ].forEach(([port, label]) => inputs.appendChild(toolkit.createJack({ id: port, label, direction: 'input' })));
    container.appendChild(inputs);
}

export default {
    id: 'ensemble-vco',
    name: 'ENSEMBLE',
    hp: 10,
    color: 'module-color-seven',
    category: 'source',
    telemetry: { fields: [], methods: [] },

    css: `
        .module-type-ensemble-vco .module-content {
            min-height: 0;
            gap: 3px;
            overflow: hidden;
        }
        .ensemble-grid {
            display: grid;
            grid-template-columns: repeat(5, minmax(0, 1fr));
            align-items: start;
            justify-items: center;
            gap: 4px 5px;
            width: 100%;
        }
        .ensemble-grid .knob-container {
            min-width: 0;
        }
        .ensemble-grid .knob-label {
            font-size: 6px;
            line-height: 1;
            white-space: nowrap;
        }
        .ensemble-mode-grid {
            display: grid;
            grid-template-columns: repeat(3, minmax(0, 1fr));
            gap: 2px 6px;
            width: 100%;
        }
        .ensemble-mode-grid > div {
            min-width: 0;
        }
        .ensemble-mode-grid .section-label {
            border-top: 0;
            margin: 0;
            padding: 0;
            font-size: 6px;
            line-height: 1;
            white-space: nowrap;
        }
        .ensemble-mode-grid .button-bank {
            justify-content: center;
            column-gap: 4px;
            padding: 2px 0 0;
        }
        .ensemble-actions,
        .ensemble-output-row,
        .ensemble-input-grid {
            display: flex;
            align-items: center;
            justify-content: center;
            gap: 5px;
            width: 100%;
        }
        .ensemble-output-row { gap: 10px; }
        .ensemble-actions {
            flex-wrap: wrap;
            gap: 4px;
        }
        .ensemble-actions .action-btn {
            height: 18px;
            min-width: 0;
            padding: 0 5px;
            border: 1px solid currentColor;
            border-radius: 0;
            background: transparent;
            color: inherit;
            font: inherit;
            font-size: 7px;
            font-weight: 700;
            text-transform: uppercase;
            cursor: pointer;
        }
        .ensemble-actions .action-btn.active {
            color: var(--factory-orange, #f05a28);
        }
        .ensemble-input-grid {
            display: grid;
            grid-template-columns: repeat(5, minmax(0, 1fr));
            gap: 2px;
        }
        .ensemble-output-row .jack,
        .ensemble-input-grid .jack {
            width: 20px;
            height: 20px;
        }
        .ensemble-output-row .jack-container,
        .ensemble-input-grid .jack-container {
            min-width: 0;
        }
        .ensemble-input-grid .jack-label {
            font-size: 5px;
            white-space: nowrap;
        }
        .ensemble-grid,
        .ensemble-mode-grid,
        .ensemble-actions,
        .ensemble-output-row,
        .ensemble-input-grid {
            flex-shrink: 0;
        }
    `,

    createDSP({ sampleRate = 44100, bufferSize = 512 } = {}) {
        const inputs = {
            root: new Float32Array(bufferSize),
            pitch: new Float32Array(bufferSize),
            scaleCv: new Float32Array(bufferSize),
            spreadCv: new Float32Array(bufferSize),
            balanceCv: new Float32Array(bufferSize),
            crossFmCv: new Float32Array(bufferSize),
            twistCv: new Float32Array(bufferSize),
            warpCv: new Float32Array(bufferSize),
            learn: new Float32Array(bufferSize),
            freeze: new Float32Array(bufferSize)
        };
        const mono = new Float32Array(bufferSize);
        const outA = new Float32Array(bufferSize);
        const outB = new Float32Array(bufferSize);
        const phases = new Float64Array(MAX_VOICES);
        const frequencies = new Float64Array(MAX_VOICES);
        const tuned = new Float64Array(MAX_VOICES);
        const gridNotes = new Float64Array(MAX_VOICES);
        const offsets = new Float64Array(MAX_VOICES);
        const frozenFrequencies = new Float64Array(MAX_VOICES);
        const previousSines = new Float64Array(MAX_VOICES);
        const modulationSines = new Float64Array(MAX_VOICES);
        const weights = new Float64Array(MAX_VOICES);
        const frozenVoices = new Uint8Array(MAX_VOICES);
        const driftState = new Float64Array(MAX_VOICES);
        const driftStep = new Float64Array(MAX_VOICES);
        const driftRemaining = new Int32Array(MAX_VOICES);
        const driftSeed = Uint32Array.from({ length: MAX_VOICES }, (_, i) => Math.imul(i + 1, 2654435761));
        const monoFilter = createOversampler2x(), aFilter = createOversampler2x(), bFilter = createOversampler2x();
        const brassDC = new Float64Array(3);
        const dcStep = 1 - Math.exp(-2 * Math.PI * 10 / sampleRate);
        const slewRate = 1 - Math.exp(-1 / (sampleRate * 0.008));
        let waveMix = 0, driftAmount = 0, brassActive = false;
        function nextDrift(voice) {
            if (driftRemaining[voice] === 0) {
                driftSeed[voice] = (Math.imul(driftSeed[voice], 1664525) + 1013904223) >>> 0;
                const target = driftSeed[voice] / 4294967296 * 12 - 6;
                driftSeed[voice] = (Math.imul(driftSeed[voice], 1664525) + 1013904223) >>> 0;
                driftRemaining[voice] = Math.max(1, Math.round(sampleRate * (2 + 4 * driftSeed[voice] / 4294967296)));
                driftStep[voice] = (target - driftState[voice]) / driftRemaining[voice];
            }
            driftRemaining[voice]--;
            return driftState[voice] += driftStep[voice];
        }
        let lastLearn = 0;
        let lastFreeze = 0;
        let frozen = false;
        let lastScaleSlot = -1;
        let cachedScaleMemory = null;
        let cachedScaleSlot = -1;
        let cachedScaleNotes = null;

        const dsp = {
            params: {
                root: 0.35,
                pitch: 0,
                fine: 0,
                spread: 0.4,
                scale: 1,
                scaleGroup: 0,
                detune: 0.08, wave: 0, drift: 0,
                oscillatorCount: 8,
                balance: 0.5,
                crossfade: 0.75,
                crossFm: 0,
                crossFmMode: 0,
                twist: 0,
                twistMode: 0,
                warp: 0,
                warpMode: 0,
                stereoMode: 0,
                freezeMode: 0,
                freeze: 0,
                learnMode: 0,
                learnNote: 7,
                addNote: 0,
                deleteNote: 0,
                resetScale: 0,
                scaleMemory: {}
            },
            inputs,
            outputs: { mono, outA, outB },
            leds: { learn: 0, freeze: 0, scale: 0 },

            currentScale(group, scale) {
                const slot = scaleSlot(group, scale);
                const learned = this.params.scaleMemory?.[slot];
                return learned ? sanitizeScale(learned) : SCALE_GROUPS[group][scale];
            },

            addLearnedNote(note = this.params.learnNote) {
                this.params.scaleMemory = addScaleNote(this.params, note);
            },

            deleteLearnedNote() {
                this.params.scaleMemory = deleteScaleNote(this.params);
            },

            resetFactoryScale() {
                this.params.scaleMemory = restoreScale(this.params);
            },

            toggleFreeze(count = Math.round(clamp(finite(this.params.oscillatorCount, 8), 1, MAX_VOICES))) {
                frozen = !frozen;
                frozenVoices.fill(0);
                if (frozen) {
                    const mode = Math.round(clamp(finite(this.params.freezeMode), 0, 2));
                    for (let voice = 0; voice < count; voice++) {
                        const shouldFreeze = mode === 0 ? voice === 0 : mode === 1 ? voice < Math.ceil(count / 2) : voice % 2 === 0;
                        if (shouldFreeze) {
                            frozenVoices[voice] = 1;
                            frozenFrequencies[voice] = frequencies[voice];
                        }
                    }
                }
                this.params.freeze = frozen ? 1 : 0;
            },

            process() {
                const count = Math.round(clamp(finite(this.params.oscillatorCount, 8), 1, MAX_VOICES));
                const group = Math.round(clamp(finite(this.params.scaleGroup), 0, 2));
                const rootFrequency = expMap(clamp(finite(this.params.root, 0.35)), 27.5, 440);
                const crossfade = clamp(finite(this.params.crossfade, 0.75));
                const detune = clamp(finite(this.params.detune, 0.08)) * 0.4;
                const waveTarget = finite(this.params.wave) >= 0.5 ? 1 : 0;
                const driftTarget = clamp(finite(this.params.drift));
                const crossFmKnob = finite(this.params.crossFm);
                const crossMode = Math.round(clamp(finite(this.params.crossFmMode), 0, 2));
                const twistMode = Math.round(clamp(finite(this.params.twistMode), 0, 2));
                const warpMode = Math.round(clamp(finite(this.params.warpMode), 0, 2));
                const stereoMode = Math.round(clamp(finite(this.params.stereoMode), 0, 2));
                for (let v = 0; v < count; v++) {
                    offsets[v] = count === 1 ? 0 : (v / (count - 1) * 2 - 1) * detune;
                }
                let lastRoot = NaN, lastPitch = NaN, lastSpread = NaN, lastBalance = NaN;
                let previousNotes, normalization = 1;
                let scaleChanged = false;

                for (let voice = count; voice < MAX_VOICES; voice++) {
                    frequencies[voice] = 0;
                    weights[voice] = 0;
                }

                const requestedFreeze = finite(this.params.freeze) >= 0.5;
                let freezeParamPending = requestedFreeze !== frozen;
                if (freezeParamPending && frequencies[0] > 0) {
                    this.toggleFreeze(count);
                    freezeParamPending = false;
                }

                for (let i = 0; i < bufferSize; i++) {
                    const selectedScale = clamp(
                        Math.round(finite(this.params.scale, 1) + finite(inputs.scaleCv[i]) / 5 * 9),
                        0,
                        9
                    );
                    const slot = scaleSlot(group, selectedScale);
                    const memory = this.params.scaleMemory;
                    const learned = memory?.[slot];
                    let notes;
                    if (learned) {
                        if (
                            cachedScaleMemory !== memory
                            || cachedScaleSlot !== slot
                            || !cachedScaleNotes
                        ) {
                            cachedScaleMemory = memory;
                            cachedScaleSlot = slot;
                            cachedScaleNotes = sanitizeScale(learned);
                        }
                        notes = cachedScaleNotes;
                    } else {
                        notes = SCALE_GROUPS[group][selectedScale];
                    }
                    if (slot !== lastScaleSlot) {
                        this.leds.scale = 1;
                        lastScaleSlot = slot;
                        scaleChanged = true;
                    }

                    const spread = clamp(
                        finite(this.params.spread, 0.4) + finite(inputs.spreadCv[i]) / 5
                    );
                    const rootSemitones = finite(inputs.root[i]) * 12;
                    const pitchSemitones = finite(this.params.pitch) * 24
                        + finite(inputs.pitch[i]) * 12
                        + finite(this.params.fine);
                    const balance = clamp(
                        finite(this.params.balance, 0.5) + finite(inputs.balanceCv[i]) / 5
                    );
                    waveMix += slewRate * (waveTarget - waveMix);
                    driftAmount += slewRate * (driftTarget - driftAmount);
                    const hasBrass = waveMix > 1e-7;
                    if (!hasBrass && brassActive) {
                        monoFilter.reset(); aFilter.reset(); bFilter.reset();
                        brassDC.fill(0); waveMix = 0;
                    }
                    brassActive = hasBrass;
                    const gridChanged = notes !== previousNotes || spread !== lastSpread || rootSemitones !== lastRoot;
                    if (gridChanged) {
                        for (let v = 0; v < count; v++) {
                            const position = rootSemitones + spread * v * 2.5;
                            gridNotes[v] = quantizePosition(position, notes, group, crossfade);
                        }
                        previousNotes = notes; lastSpread = spread; lastRoot = rootSemitones;
                    }
                    if (gridChanged || pitchSemitones !== lastPitch) {
                        for (let v = 0; v < count; v++) {
                            tuned[v] = rootFrequency * 2 ** ((gridNotes[v] + pitchSemitones + offsets[v]) / 12);
                        }
                        lastPitch = pitchSemitones;
                    }
                    if (balance !== lastBalance) {
                        let weightEnergy = 0;
                        for (let v = 0; v < count; v++) {
                            const position = count === 1 ? 0 : v / (count - 1);
                            const tilt = balance < 0.5
                                ? Math.exp(-position * (0.5 - balance) * 8)
                                : Math.exp(-(1 - position) * (balance - 0.5) * 8);
                            weights[v] = tilt; weightEnergy += tilt * tilt;
                        }
                        normalization = 1 / Math.sqrt(Math.max(1e-9, weightEnergy));
                        lastBalance = balance;
                    }
                    for (let v = 0; v < count; v++) {
                        const cents = driftAmount > 1e-8 ? nextDrift(v) * driftAmount : 0;
                        // At ±6 cents the quadratic exponential error is under 0.00002 cent.
                        const x = cents * (Math.LN2 / 1200);
                        const target = tuned[v] * (1 + x * (1 + 0.5 * x));
                        frequencies[v] = frozen && frozenVoices[v] ? frozenFrequencies[v] : clamp(target, 0.01, sampleRate * 0.45);
                    }

                    if (freezeParamPending) {
                        this.toggleFreeze(count);
                        freezeParamPending = false;
                    }

                    const learnValue = finite(inputs.learn[i]);
                    const freezeValue = finite(inputs.freeze[i]);
                    if (learnValue > FREEZE_THRESHOLD && lastLearn <= FREEZE_THRESHOLD && finite(this.params.learnMode) >= 0.5) {
                        this.addLearnedNote(finite(inputs.pitch[i]) * 12);
                    }
                    if (freezeValue > FREEZE_THRESHOLD && lastFreeze <= FREEZE_THRESHOLD) this.toggleFreeze(count);
                    lastLearn = learnValue;
                    lastFreeze = freezeValue;

                    const crossFm = clamp(crossFmKnob + finite(inputs.crossFmCv[i]) / 5);
                    const twist = clamp(finite(this.params.twist) + finite(inputs.twistCv[i]) / 5);
                    const warp = clamp(finite(this.params.warp) + finite(inputs.warpCv[i]) / 5);
                    let brassEven = 0, brassOdd = 0, aEven = 0, aOdd = 0, bEven = 0, bOdd = 0;
                    let monoSample = 0;
                    let aSample = 0;
                    let bSample = 0;

                    if (crossFm > 0) modulationSines.set(previousSines);
                    for (let voice = 0; voice < count; voice++) {
                        let modulator;
                        if (crossMode === 0) modulator = modulationSines[0];
                        else if (crossMode === 1) modulator = modulationSines[(voice + count - 1) % count];
                        else modulator = modulationSines[count - 1];
                        const increment = frequencies[voice] / sampleRate * (1 + modulator * crossFm * 0.45);
                        phases[voice] = wrapPhase(phases[voice] + increment);
                        const shapedPhase = twistPhase(phases[voice], twist, twistMode);
                        const sine = Math.sin(2 * Math.PI * shapedPhase);
                        previousSines[voice] = sine;
                        // Even Chebyshev orders map zero to ±1. Leave the gap between pulsars silent.
                        const inPulsarGap = twistMode === 1 && phases[voice] >= 1 - twist * 0.9;
                        const shaped = inPulsarGap ? 0 : warpSample(sine, warp, warpMode) * weights[voice] * normalization;
                        monoSample += shaped;
                        const toA = stereoMode === 0 ? voice % 2 === 0 : stereoMode === 1 ? voice < Math.ceil(count / 2) : voice === 0;
                        if (hasBrass) {
                            const dt = increment * 0.5;
                            const weight = weights[voice] * normalization;
                            const mid = brassSample(wrapPhase(phases[voice] - dt), dt, twist, twistMode, warp, warpMode) * weight;
                            const end = brassSample(phases[voice], dt, twist, twistMode, warp, warpMode) * weight;
                            brassEven += mid; brassOdd += end;
                            if (toA) { aEven += mid; aOdd += end; }
                            else { bEven += mid; bOdd += end; }
                        }
                        if (toA) aSample += shaped;
                        else bSample += shaped;
                    }
                    mono[i] = softLimitVoltage(monoSample * 4, 5);
                    outA[i] = softLimitVoltage(aSample * 4, 5);
                    outB[i] = softLimitVoltage(bSample * 4, 5);
                    if (hasBrass) {
                        const subMix = monoFilter.down(softLimitVoltage(brassEven * 3, 4.5), softLimitVoltage(brassOdd * 3, 4.5));
                        const subA = aFilter.down(softLimitVoltage(aEven * 3, 4.5), softLimitVoltage(aOdd * 3, 4.5));
                        const subB = bFilter.down(softLimitVoltage(bEven * 3, 4.5), softLimitVoltage(bOdd * 3, 4.5));
                        brassDC[0] += dcStep * (subMix - brassDC[0]);
                        brassDC[1] += dcStep * (subA - brassDC[1]);
                        brassDC[2] += dcStep * (subB - brassDC[2]);
                        mono[i] = clamp(mono[i] + waveMix * (subMix - brassDC[0] - mono[i]), -5, 5);
                        outA[i] = clamp(outA[i] + waveMix * (subA - brassDC[1] - outA[i]), -5, 5);
                        outB[i] = clamp(outB[i] + waveMix * (subB - brassDC[2] - outB[i]), -5, 5);
                    }
                }

                if (!scaleChanged) this.leds.scale *= 0.9;
                this.leds.learn = finite(this.params.learnMode) >= 0.5 ? 1 : 0;
                this.leds.freeze = frozen ? 1 : 0;
            },

            getVoiceFrequencies() {
                return Array.from(frequencies);
            },

            getFrozen() {
                return frozen;
            },

            reset() {
                phases.fill(0); brassDC.fill(0);
                driftState.fill(0); driftStep.fill(0); driftRemaining.fill(0);
                for (let v = 0; v < MAX_VOICES; v++) driftSeed[v] = Math.imul(v + 1, 2654435761);
                waveMix = driftAmount = 0; brassActive = false;
                monoFilter.reset(); aFilter.reset(); bFilter.reset();
                frequencies.fill(0);
                frozenFrequencies.fill(0);
                previousSines.fill(0);
                modulationSines.fill(0);
                weights.fill(0);
                frozenVoices.fill(0);
                mono.fill(0);
                outA.fill(0);
                outB.fill(0);
                lastLearn = 0;
                lastFreeze = 0;
                frozen = false;
                lastScaleSlot = -1;
                cachedScaleMemory = null;
                cachedScaleSlot = -1;
                cachedScaleNotes = null;
                Object.values(inputs).forEach(input => input.fill(0));
                this.params.freeze = 0;
                this.leds.learn = 0;
                this.leds.freeze = 0;
                this.leds.scale = 0;
            }
        };
        return dsp;
    },

    render: renderPanel,

    ui: {
        leds: ['learn', 'freeze', 'scale'],
        knobs: [
            { id: 'root', label: 'Root', param: 'root', min: 0, max: 1, default: 0.35 },
            { id: 'pitch', label: 'Pitch', param: 'pitch', min: -2, max: 2, default: 0 },
            { id: 'fine', label: 'Fine', param: 'fine', min: -1, max: 1, default: 0 },
            { id: 'spread', label: 'Spread', param: 'spread', min: 0, max: 1, default: 0.4 },
            { id: 'scale', label: 'Scale', param: 'scale', min: 0, max: 9, default: 1 },
            { id: 'detune', label: 'Detune', param: 'detune', min: 0, max: 1, default: 0.08 },
            { id: 'oscillatorCount', label: 'Voices', param: 'oscillatorCount', min: 1, max: 16, default: 8 },
            { id: 'balance', label: 'Balance', param: 'balance', min: 0, max: 1, default: 0.5 },
            { id: 'crossfade', label: 'XFade', param: 'crossfade', min: 0, max: 1, default: 0.75 },
            { id: 'crossFm', label: 'Cross FM', param: 'crossFm', min: 0, max: 1, default: 0 },
            { id: 'twist', label: 'Twist', param: 'twist', min: 0, max: 1, default: 0 },
            { id: 'warp', label: 'Warp', param: 'warp', min: 0, max: 1, default: 0 },
            { id: 'drift', label: 'Drift', param: 'drift', min: 0, max: 1, default: 0 },
            { id: 'learnNote', label: 'Note', param: 'learnNote', min: -24, max: 48, default: 7 }
        ],
        switches: [{ id: 'wave', label: 'Wave', param: 'wave', positions: ['Sine', 'Brass'], default: 0 }],
        buttons: [
            { id: 'scaleGroup', label: 'Group', param: 'scaleGroup', values: [0, 1, 2], default: 0 },
            { id: 'crossFmMode', label: 'FM Mode', param: 'crossFmMode', values: [0, 1, 2], default: 0 },
            { id: 'twistMode', label: 'Twist Mode', param: 'twistMode', values: [0, 1, 2], default: 0 },
            { id: 'warpMode', label: 'Warp Mode', param: 'warpMode', values: [0, 1, 2], default: 0 },
            { id: 'stereoMode', label: 'Stereo', param: 'stereoMode', values: [0, 1, 2], default: 0 },
            { id: 'freezeMode', label: 'Freeze Mode', param: 'freezeMode', values: [0, 1, 2], default: 0 }
        ],
        actions: [
            { id: 'freeze', label: 'Freeze', param: 'freeze', mode: 'toggle', default: 0 },
            { id: 'learnMode', label: 'Learn', param: 'learnMode', mode: 'toggle', default: 0 },
            { id: 'addNote', label: 'Add', param: 'addNote', mode: 'trigger', default: 0, editState: { param: 'scaleMemory', update: addScaleNote } },
            { id: 'deleteNote', label: 'Delete', param: 'deleteNote', mode: 'trigger', default: 0, editState: { param: 'scaleMemory', update: deleteScaleNote } },
            { id: 'resetScale', label: 'Factory', param: 'resetScale', mode: 'trigger', default: 0, editState: { param: 'scaleMemory', update: restoreScale } }
        ],
        state: [
            { param: 'scaleMemory', default: {} }
        ],
        inputs: [
            { id: 'root', label: 'Root', port: 'root', signal: 'cv', voltage: { min: -5, max: 5, normal: 0 } },
            { id: 'pitch', label: 'Pitch', port: 'pitch', signal: 'cv', voltage: { min: -5, max: 5, normal: 0 } },
            { id: 'scaleCv', label: 'Scale', port: 'scaleCv', signal: 'cv', voltage: { min: -5, max: 5, normal: 0 } },
            { id: 'spreadCv', label: 'Spread', port: 'spreadCv', signal: 'cv', voltage: { min: -5, max: 5, normal: 0 } },
            { id: 'balanceCv', label: 'Balance', port: 'balanceCv', signal: 'cv', voltage: { min: -5, max: 5, normal: 0 } },
            { id: 'crossFmCv', label: 'Cross FM', port: 'crossFmCv', signal: 'cv', voltage: { min: -5, max: 5, normal: 0 } },
            { id: 'twistCv', label: 'Twist', port: 'twistCv', signal: 'cv', voltage: { min: -5, max: 5, normal: 0 } },
            { id: 'warpCv', label: 'Warp', port: 'warpCv', signal: 'cv', voltage: { min: -5, max: 5, normal: 0 } },
            { id: 'learn', label: 'Learn', port: 'learn', signal: 'trigger', voltage: { min: 0, max: 10, normal: 0 } },
            { id: 'freeze', label: 'Freeze', port: 'freeze', signal: 'trigger', voltage: { min: 0, max: 10, normal: 0 } }
        ],
        outputs: [
            { id: 'mono', label: 'Mono', port: 'mono', signal: 'audio' },
            { id: 'outA', label: 'A', port: 'outA', signal: 'audio' },
            { id: 'outB', label: 'B', port: 'outB', signal: 'audio' }
        ]
    }
};
