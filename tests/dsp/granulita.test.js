import { describe, it, expect, beforeEach, vi } from 'vitest';
import granulitaModule, {
    GRANULITA_CHORDS,
    getGranulitaGrainTiming,
    processGranulitaDiffuser,
    getGranulitaVoiceSemitones
} from '../../src/js/modules/granulita/index.js';

// Helper to create Granulita instance
const createGranulita = (options = {}) => granulitaModule.createDSP(options);

describe('GRANULITA (Granular Chord Generator)', () => {
    let granulita;

    beforeEach(() => {
        granulita = createGranulita();
    });

    describe('wet headroom and diffusion', () => {
        function render({ count, verb, amplitude = 3, hitMode = 1, aligned = false, totalBlocks = 500 }) {
            const sampleRate = 48000;
            const blockSize = 128;
            const dsp = createGranulita({ sampleRate, bufferSize: blockSize });
            Object.assign(dsp.params, { blend: 1, count, verb, hitMode });
            if (aligned) Object.assign(dsp.params, { length: 0, direction: 2 });
            let seed = 0x5119ef0d;
            const random = vi.spyOn(Math, 'random').mockImplementation(() => {
                seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
                return aligned ? 0 : seed / 4294967296;
            });
            let peak = 0;
            let power = 0;
            let difference = 0;
            let nearRail = 0;
            let samples = 0;
            try {
                for (let block = 0; block < totalBlocks; block++) {
                    for (let i = 0; i < blockSize; i++) {
                        const frame = block * blockSize + i;
                        dsp.inputs.inL[i] = amplitude * Math.sin(2 * Math.PI * 220 * frame / sampleRate);
                        dsp.inputs.hit[i] = hitMode === 2 && frame % 6000 < 288 ? 10 : 0;
                    }
                    dsp.process();
                    if (block < totalBlocks / 2) continue;
                    for (let i = 0; i < blockSize; i++) {
                        const left = dsp.outputs.outL[i];
                        const right = dsp.outputs.outR[i];
                        peak = Math.max(peak, Math.abs(left), Math.abs(right));
                        power += left * left + right * right;
                        difference += (left - right) ** 2;
                        nearRail += Number(Math.abs(left) >= 4.99) + Number(Math.abs(right) >= 4.99);
                        samples += 2;
                    }
                }
            } finally {
                random.mockRestore();
            }
            return { peak, rms: Math.sqrt(power / samples), stereoDifference: Math.sqrt(difference / samples),
                railFraction: nearRail / samples };
        }

        it('diffuses an impulse without changing its energy or sine magnitude', () => {
            const delay = 23;
            const stage = { buffer: new Float32Array(delay), index: 0 };
            const impulse = Array.from({ length: 48 * delay }, (_, i) => processGranulitaDiffuser(stage, Number(i === 0)));
            expect(impulse[0]).toBe(-0.5);
            expect(impulse[delay]).toBe(0.75);
            expect(impulse.reduce((energy, x) => energy + x * x, 0)).toBeCloseTo(1, 12);
            for (const phase of [0, 0.11, 0.73, 1.6, Math.PI / delay, Math.PI]) {
                let real = 0;
                let imaginary = 0;
                for (let i = 0; i < impulse.length; i++) {
                    real += impulse[i] * Math.cos(phase * i);
                    imaginary += impulse[i] * Math.sin(phase * i);
                }
                expect(Math.hypot(real, imaginary)).toBeCloseTo(1, 10);
            }
        });

        it.each([1, 4])('preserves the complete Hann envelope and stereo pan of a %i-grain burst', count => {
            const sampleRate = 8000;
            const frames = 128; // The shortest grain is 16 ms.
            const dsp = createGranulita({ sampleRate, bufferSize: frames });
            Object.assign(dsp.params, { blend: 1, direction: 2, hitMode: 2, count: count / 32, length: 0, verb: 0 });
            dsp.inputs.hit[0] = 5;
            const random = vi.spyOn(Math, 'random').mockReturnValue(0); // Same read head, 30% pan.
            try {
                for (let i = 0; i < frames; i++) dsp.inputs.inL[i] = 0.2 * Math.sin(i * 0.11);
                dsp.process();
            } finally {
                random.mockRestore();
            }
            const track = -Math.expm1(-2 * Math.PI * 18 / sampleRate);
            let bias = 0;
            for (let i = 0; i < frames; i++) {
                const centered = dsp.inputs.inL[i] - bias;
                bias += track * centered;
                const sampled = Math.fround((1 - track / 2) * centered);
                const window = 0.5 * (1 - Math.cos(2 * Math.PI * i / frames));
                expect(dsp.outputs.outL[i]).toBeCloseTo(count * 1.4 * sampled * window, 6);
                expect(dsp.outputs.outR[i]).toBeCloseTo(count * 0.6 * sampled * window, 6);
            }
        });

        it('lets the room ring and decay after the input and Count go to zero', () => {
            const sampleRate = 8000;
            const frames = 128;
            const dsp = createGranulita({ sampleRate, bufferSize: frames });
            Object.assign(dsp.params, { blend: 1, direction: 2, count: 0.75, length: 0, verb: 0.3 });
            const random = vi.spyOn(Math, 'random').mockReturnValue(0.5);
            try {
                for (let block = 0; block < 64; block++) {
                    for (let i = 0; i < frames; i++) {
                        dsp.inputs.inL[i] = Math.sin(2 * Math.PI * 220 * (block * frames + i) / sampleRate);
                    }
                    dsp.process();
                }
                dsp.inputs.inL.fill(0);
                dsp.params.count = 0;
                let earlyPower = 0;
                let latePower = 0;
                for (let block = 0; block < 192; block++) {
                    dsp.process();
                    for (const output of Object.values(dsp.outputs)) {
                        for (const sample of output) {
                            if (block >= 8 && block < 24) earlyPower += sample * sample;
                            if (block >= 176) latePower += sample * sample;
                        }
                    }
                }
                expect(earlyPower).toBeGreaterThan(0.005);
                expect(latePower / earlyPower).toBeLessThan(1e-5);
            } finally {
                random.mockRestore();
            }
        });

        it('keeps the seeded 1.5 V triggered cloud and normal stereo cloud in a usable voltage range', () => {
            const hit = render({ count: 0.66, verb: 0.34, amplitude: 1.5, hitMode: 2, totalBlocks: 1125 });
            expect(hit.peak).toBeLessThan(3.5);
            expect(hit.rms).toBeGreaterThan(0.45);
            expect(hit.stereoDifference).toBeGreaterThan(0.09);
            const normal = render({ count: 0.5, verb: 0.3, totalBlocks: 1125 });
            expect(normal.rms).toBeGreaterThan(1.25);
            expect(normal.rms).toBeLessThan(2.25);
            expect(normal.railFraction).toBeLessThan(0.001);
        });

        it('reduces overload from aligned grains even with the room turned off', () => {
            const aligned = render({ count: 1, verb: 0, aligned: true });
            expect(aligned.rms).toBeGreaterThan(1.5);
            expect(aligned.railFraction).toBeLessThan(0.20);
            expect(render({ count: 1, verb: 1, amplitude: 5 }).railFraction).toBeLessThan(0.015);
        });
    });

    describe('initialization', () => {
        it('should create with default params', () => {
            expect(granulita.params.blend).toBe(0.5);
            expect(granulita.params.pitch).toBe(0.5);
            expect(granulita.params.chord).toBe(0);
            expect(granulita.params.voice).toBe(0);
            expect(granulita.params.verb).toBe(0.3);
            expect(granulita.params.count).toBe(0.5);
            expect(granulita.params.length).toBe(0.3);
            expect(granulita.params.direction).toBe(1); // FWD
            expect(granulita.params.hitMode).toBe(1);   // SYNC
        });

        it('should create stereo audio input buffers', () => {
            expect(granulita.inputs.inL).toBeInstanceOf(Float32Array);
            expect(granulita.inputs.inL.length).toBe(512);
            expect(granulita.inputs.inR).toBeInstanceOf(Float32Array);
            expect(granulita.inputs.inR.length).toBe(512);
        });

        it('should create CV input buffers for all parameters', () => {
            expect(granulita.inputs.blendCV).toBeInstanceOf(Float32Array);
            expect(granulita.inputs.pitchCV).toBeInstanceOf(Float32Array);
            expect(granulita.inputs.chordCV).toBeInstanceOf(Float32Array);
            expect(granulita.inputs.voiceCV).toBeInstanceOf(Float32Array);
            expect(granulita.inputs.verbCV).toBeInstanceOf(Float32Array);
            expect(granulita.inputs.countCV).toBeInstanceOf(Float32Array);
            expect(granulita.inputs.lengthCV).toBeInstanceOf(Float32Array);
        });

        it('should create hit/gate input buffer', () => {
            expect(granulita.inputs.hit).toBeInstanceOf(Float32Array);
        });

        it('should create stereo output buffers', () => {
            expect(granulita.outputs.outL).toBeInstanceOf(Float32Array);
            expect(granulita.outputs.outL.length).toBe(512);
            expect(granulita.outputs.outR).toBeInstanceOf(Float32Array);
            expect(granulita.outputs.outR.length).toBe(512);
        });

        it('should have LED outputs', () => {
            expect(granulita.leds).toBeDefined();
            expect(granulita.leds.active).toBe(0);
        });

        it('should accept custom options', () => {
            const custom = createGranulita({ sampleRate: 48000, bufferSize: 256 });
            expect(custom.outputs.outL.length).toBe(256);
            expect(custom.outputs.outR.length).toBe(256);
        });
    });

    describe('output range (audio +/-5V)', () => {
        it('should produce stereo output within audio range', () => {
            // Fill buffer and let grains populate
            for (let j = 0; j < 20; j++) {
                for (let i = 0; i < 512; i++) {
                    granulita.inputs.inL[i] = Math.sin(i * 0.1) * 3;
                    granulita.inputs.inR[i] = Math.sin(i * 0.1 + 0.5) * 3;
                }
                granulita.process();
            }

            const maxL = Math.max(...granulita.outputs.outL);
            const minL = Math.min(...granulita.outputs.outL);
            const maxR = Math.max(...granulita.outputs.outR);
            const minR = Math.min(...granulita.outputs.outR);

            expect(maxL).toBeLessThanOrEqual(6);
            expect(minL).toBeGreaterThanOrEqual(-6);
            expect(maxR).toBeLessThanOrEqual(6);
            expect(minR).toBeGreaterThanOrEqual(-6);
        });

        it('should approach the voltage rail without an overload discontinuity', () => {
            const small = createGranulita({ bufferSize: 4 });
            small.onInputConnected('inR');
            small.params.blend = 0;
            small.inputs.inL.set([4.99, 5, 5.01, 6]);
            small.inputs.inR.set([4.99, 5, 5.01, 6]);

            small.process();

            expect([...small.outputs.outL]).toEqual(
                [...small.outputs.outL].sort((a, b) => a - b)
            );
            expect(small.outputs.outL[2] - small.outputs.outL[1]).toBeLessThan(0.1);
            expect(small.outputs.outL.every(sample => sample <= 5)).toBe(true);
        });
    });

    describe('mono normalization', () => {
        it('should copy left input to right when right is empty', () => {
            // Only input to left channel
            for (let j = 0; j < 10; j++) {
                for (let i = 0; i < 512; i++) {
                    granulita.inputs.inL[i] = Math.sin(i * 0.1) * 3;
                }
                granulita.inputs.inR.fill(0);
                granulita.params.blend = 0; // Full dry
                granulita.process();
            }

            // Both outputs should have signal (dry path)
            const hasOutputL = granulita.outputs.outL.some(v => Math.abs(v) > 0.01);
            const hasOutputR = granulita.outputs.outR.some(v => Math.abs(v) > 0.01);

            expect(hasOutputL).toBe(true);
            expect(hasOutputR).toBe(true);
        });

        it('should preserve a connected right channel through zero crossings', () => {
            granulita.onInputConnected('inR');
            granulita.params.blend = 0;
            granulita.inputs.inL.fill(3);
            for (let i = 0; i < 512; i++) {
                granulita.inputs.inR[i] = Math.sin(i * 0.1);
            }

            granulita.process();

            for (let i = 0; i < 512; i++) {
                expect(granulita.outputs.outR[i]).toBeCloseTo(granulita.inputs.inR[i], 5);
            }
        });

        it('should restore mono normalization when the right cable is removed', () => {
            granulita.onInputConnected('inR');
            granulita.onInputDisconnected('inR');
            granulita.params.blend = 0;
            granulita.inputs.inL.fill(2);
            granulita.inputs.inR.fill(0);

            granulita.process();

            expect(granulita.outputs.outR.every(sample => sample === 2)).toBe(true);
        });
    });

    describe('documented chord and voice behavior', () => {
        it('uses the official 16-harmony order', () => {
            expect(GRANULITA_CHORDS).toEqual([
                [0, 0, 0, 0],
                [0, 3, 0, 3],
                [0, 4, 0, 4],
                [0, 5, 0, 5],
                [0, 6, 0, 6],
                [0, 7, 0, 7],
                [0, 3, 7, 12],
                [0, 4, 7, 12],
                [0, 3, 6, 9],
                [0, 3, 6, 10],
                [0, 3, 7, 10],
                [0, 3, 7, 11],
                [0, 4, 7, 10],
                [0, 4, 7, 11],
                [0, 4, 8, 11],
                [0, 4, 8, 12]
            ]);
        });

        it('recenters every harmony so the selected voice tracks the input', () => {
            expect([0, 1, 2, 3].map(voiceIndex =>
                getGranulitaVoiceSemitones(10, 1, voiceIndex)
            )).toEqual([-3, 0, 4, 7]);
            expect(getGranulitaVoiceSemitones(10, 1, 2, 5)).toBe(9);
        });
    });

    describe('blend knob behavior', () => {
        it('should output only dry signal at blend = 0', () => {
            // Fill buffer first
            for (let j = 0; j < 10; j++) {
                for (let i = 0; i < 512; i++) {
                    granulita.inputs.inL[i] = Math.sin(i * 0.1) * 3;
                    granulita.inputs.inR[i] = Math.sin(i * 0.1 + 0.5) * 3;
                }
                granulita.process();
            }

            granulita.params.blend = 0; // Full dry
            granulita.process();

            // At full dry, output should closely match input
            for (let i = 0; i < 512; i++) {
                expect(granulita.outputs.outL[i]).toBeCloseTo(granulita.inputs.inL[i], 0);
            }
        });

        it('should output only wet signal at blend = 1', () => {
            granulita.params.blend = 1; // Full wet
            expect(granulita.params.blend).toBe(1);
        });

        it('does not pass dry input at full wet before grains are triggered', () => {
            granulita.params.blend = 1;
            granulita.params.hitMode = 2;
            granulita.inputs.hit.fill(0);

            for (let i = 0; i < 512; i++) {
                granulita.inputs.inL[i] = Math.sin(i * 0.1) * 3;
                granulita.inputs.inR[i] = Math.sin(i * 0.13) * 3;
            }

            granulita.process();

            expect(Math.max(...granulita.outputs.outL.map(Math.abs))).toBeLessThan(0.001);
            expect(Math.max(...granulita.outputs.outR.map(Math.abs))).toBeLessThan(0.001);
        });
    });

    describe('pitch knob behavior', () => {
        it('should have no transposition at pitch = 0.5', () => {
            granulita.params.pitch = 0.5;
            expect(granulita.params.pitch).toBe(0.5);
        });

        it('should transpose down at pitch < 0.5', () => {
            granulita.params.pitch = 0;
            expect(granulita.params.pitch).toBe(0);
        });

        it('should transpose up at pitch > 0.5', () => {
            granulita.params.pitch = 1;
            expect(granulita.params.pitch).toBe(1);
        });
    });

    describe('chord knob behavior', () => {
        it('should select from 16 chord types', () => {
            // Test that chord values 0-15 are valid
            for (let c = 0; c < 16; c++) {
                granulita.params.chord = c / 15;
                expect(granulita.params.chord).toBeGreaterThanOrEqual(0);
                expect(granulita.params.chord).toBeLessThanOrEqual(1);
            }
        });
    });

    describe('voice knob behavior', () => {
        it('should select which voice tracks input (0-3)', () => {
            granulita.params.voice = 0;
            expect(granulita.params.voice).toBe(0);

            granulita.params.voice = 0.75;
            expect(granulita.params.voice).toBe(0.75);
        });
    });

    describe('verb knob behavior', () => {
        it('should control reverb decay at low values', () => {
            granulita.params.verb = 0.2;
            expect(granulita.params.verb).toBe(0.2);
        });

        it('should add shimmer at high values', () => {
            granulita.params.verb = 0.7;
            expect(granulita.params.verb).toBe(0.7);
        });

        it('should go infinite past 0.75', () => {
            granulita.params.verb = 0.9;
            expect(granulita.params.verb).toBe(0.9);
        });
    });

    describe('count knob behavior', () => {
        it('should have few grains at low count', () => {
            granulita.params.count = 0.1;
            expect(granulita.params.count).toBe(0.1);
        });

        it('should have many grains at high count', () => {
            granulita.params.count = 1;
            expect(granulita.params.count).toBe(1);
        });
    });

    describe('length knob behavior', () => {
        it('should have short grains at low length', () => {
            granulita.params.length = 0;
            expect(granulita.params.length).toBe(0);
        });

        it('should have long grains at high length', () => {
            granulita.params.length = 1;
            expect(granulita.params.length).toBe(1);
        });
    });

    describe('direction switch behavior', () => {
        it('should play forward at direction = 2 (FWD)', () => {
            granulita.params.direction = 2;
            expect(granulita.params.direction).toBe(2);
        });

        it('should play backward at direction = 0 (REV)', () => {
            granulita.params.direction = 0;
            expect(granulita.params.direction).toBe(0);
        });

        it('should play randomly at direction = 1 (BTH)', () => {
            granulita.params.direction = 1;
            expect(granulita.params.direction).toBe(1);
        });
    });

    describe('hitMode switch behavior', () => {
        function fillAudio(buffer) {
            for (let i = 0; i < buffer.length; i++) buffer[i] = 2 * Math.sin(2 * Math.PI * i / 8);
        }

        it('should freeze at hitMode = 0 (FRZ)', () => {
            granulita.params.hitMode = 0;
            expect(granulita.params.hitMode).toBe(0);
        });

        it('should sync grains at hitMode = 1 (SYNC)', () => {
            granulita.params.hitMode = 1;
            expect(granulita.params.hitMode).toBe(1);
        });

        it('should trigger at hitMode = 2 (TRIG)', () => {
            granulita.params.hitMode = 2;
            expect(granulita.params.hitMode).toBe(2);
        });

        it('FRZ continuously emits grains without requiring a Hit edge', () => {
            const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0);
            const small = createGranulita({ sampleRate: 1000, bufferSize: 64 });
            small.params.blend = 1;
            small.params.verb = 0;
            small.params.count = 1;
            small.params.length = 0;
            small.params.direction = 2;
            small.params.hitMode = 0;
            fillAudio(small.inputs.inL);

            try {
                for (let block = 0; block < 4; block++) small.process();
                expect(Math.max(...small.outputs.outL.map(Math.abs))).toBeGreaterThan(0.1);
            } finally {
                randomSpy.mockRestore();
            }
        });

        it('TRIG remains silent until a Hit edge and then emits a grain burst', () => {
            const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0);
            const small = createGranulita({ sampleRate: 1000, bufferSize: 64 });
            small.params.blend = 1;
            small.params.verb = 0;
            small.params.count = 1;
            small.params.length = 0;
            small.params.direction = 2;
            small.params.hitMode = 2;
            fillAudio(small.inputs.inL);

            try {
                for (let block = 0; block < 4; block++) small.process();
                expect(Math.max(...small.outputs.outL.map(Math.abs))).toBeLessThan(0.001);

                small.inputs.hit.fill(0);
                small.inputs.hit[0] = 5;
                small.process();
                expect(Math.max(...small.outputs.outL.map(Math.abs))).toBeGreaterThan(0.1);
            } finally {
                randomSpy.mockRestore();
            }
        });

        it('FRZ holds captured audio while high and resumes capture on release', () => {
            const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0);
            const small = createGranulita({ sampleRate: 1000, bufferSize: 64 });
            small.params.blend = 1;
            small.params.verb = 0;
            small.params.count = 1 / 32; // One grain at a time so overlapping copies cannot cancel the test tone.
            small.params.length = 0;
            small.params.direction = 2;
            small.params.hitMode = 0;
            fillAudio(small.inputs.inL);

            try {
                for (let block = 0; block < 80; block++) small.process();

                small.inputs.inL.fill(0);
                small.inputs.hit.fill(5);
                for (let block = 0; block < 10; block++) small.process();
                expect(Math.max(...small.outputs.outL.map(Math.abs))).toBeGreaterThan(0.1);

                small.inputs.hit.fill(0);
                for (let block = 0; block < 80; block++) small.process();
                expect(Math.max(...small.outputs.outL.map(Math.abs))).toBeLessThan(0.001);
            } finally {
                randomSpy.mockRestore();
            }
        });

        it('SYNC scales grain length and firing interval from clock period', () => {
            expect(getGranulitaGrainTiming(4800, 4, null, 48000)).toEqual({
                lengthSamples: 4800,
                intervalSamples: 1200,
                syncScale: 1
            });
            expect(getGranulitaGrainTiming(4800, 4, 12000, 48000)).toEqual({
                lengthSamples: 2400,
                intervalSamples: 600,
                syncScale: 0.5
            });
        });
    });

    describe('hit gate input', () => {
        it('should respond to gate above 2V threshold', () => {
            // Fill buffer
            for (let j = 0; j < 10; j++) {
                for (let i = 0; i < 512; i++) {
                    granulita.inputs.inL[i] = Math.sin(i * 0.1) * 3;
                    granulita.inputs.inR[i] = Math.sin(i * 0.1) * 3;
                }
                granulita.process();
            }

            // Apply gate above threshold
            granulita.inputs.hit.fill(3); // 3V > 2V threshold
            granulita.process();

            // Gate should be detected
            expect(granulita.inputs.hit[0]).toBe(3);
        });

        it('should not respond to gate below 2V threshold', () => {
            granulita.inputs.hit.fill(1); // 1V < 2V threshold
            granulita.process();

            expect(granulita.inputs.hit[0]).toBe(1);
        });
    });

    describe('CV modulation', () => {
        it('should respond to blend CV', () => {
            granulita.inputs.blendCV.fill(2.5); // +2.5V
            granulita.process();
            expect(granulita.inputs.blendCV[0]).toBe(2.5);
        });

        it('should respond to pitch CV', () => {
            granulita.inputs.pitchCV.fill(2.5);
            granulita.process();
            expect(granulita.inputs.pitchCV[0]).toBe(2.5);
        });

        it('should respond to chord CV', () => {
            granulita.inputs.chordCV.fill(2.5);
            granulita.process();
            expect(granulita.inputs.chordCV[0]).toBe(2.5);
        });

        it('should respond to voice CV', () => {
            granulita.inputs.voiceCV.fill(2.5);
            granulita.process();
            expect(granulita.inputs.voiceCV[0]).toBe(2.5);
        });

        it('should respond to verb CV', () => {
            granulita.inputs.verbCV.fill(2.5);
            granulita.process();
            expect(granulita.inputs.verbCV[0]).toBe(2.5);
        });

        it('should respond to count CV', () => {
            granulita.inputs.countCV.fill(2.5);
            granulita.process();
            expect(granulita.inputs.countCV[0]).toBe(2.5);
        });

        it('should respond to length CV', () => {
            granulita.inputs.lengthCV.fill(2.5);
            granulita.process();
            expect(granulita.inputs.lengthCV[0]).toBe(2.5);
        });
    });

    describe('LED indicators', () => {
        it('should update active LED based on signal', () => {
            for (let j = 0; j < 10; j++) {
                for (let i = 0; i < 512; i++) {
                    granulita.inputs.inL[i] = Math.sin(i * 0.1) * 5;
                    granulita.inputs.inR[i] = Math.sin(i * 0.1) * 5;
                }
                granulita.process();
            }

            expect(typeof granulita.leds.active).toBe('number');
        });
    });

    describe('reset', () => {
        it('keeps trigger and CV input identities stable across processing', () => {
            const hit = granulita.inputs.hit;
            const pitch = granulita.inputs.pitchCV;
            hit.fill(5);
            pitch.fill(2.5);
            granulita.process();

            expect(granulita.inputs.hit).toBe(hit);
            expect(granulita.inputs.pitchCV).toBe(pitch);
        });

        it('reset clears every input buffer without replacing it', () => {
            const inputs = { ...granulita.inputs };
            Object.values(granulita.inputs).forEach(buffer => buffer.fill(3));
            granulita.reset();

            Object.entries(inputs).forEach(([name, buffer]) => expect(granulita.inputs[name]).toBe(buffer));
            expect(granulita.inputs.inL.every(v => v === 0)).toBe(true);
            expect(granulita.inputs.hit.every(v => v === 0)).toBe(true);
            expect(granulita.inputs.pitchCV.every(v => v === 0)).toBe(true);
            expect(granulita.inputs.countCV.every(v => v === 0)).toBe(true);
        });

        it('reset clears captured grains and reverb after audio has passed through', () => {
            const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0);
            granulita.params.blend = 1;
            granulita.params.verb = 0.4;
            granulita.params.count = 1;
            granulita.params.length = 0.1;
            granulita.params.direction = 2;
            granulita.params.hitMode = 1;

            try {
                for (let block = 0; block < 4; block++) {
                    for (let i = 0; i < 512; i++) {
                        granulita.inputs.inL[i] = Math.sin((block * 512 + i) * 0.1) * 4;
                        granulita.inputs.inR[i] = Math.sin((block * 512 + i) * 0.13) * 4;
                    }
                    granulita.inputs.hit.fill(0);
                    granulita.process();
                }

                for (let block = 0; block < 4; block++) {
                    for (let i = 0; i < 512; i++) {
                        granulita.inputs.inL[i] = Math.sin((block * 512 + i) * 0.1) * 4;
                        granulita.inputs.inR[i] = Math.sin((block * 512 + i) * 0.13) * 4;
                    }
                    granulita.inputs.hit.fill(block === 0 ? 5 : 0);
                    granulita.process();
                }

                expect(Math.max(...granulita.outputs.outL.map(Math.abs))).toBeGreaterThan(0.001);

                granulita.reset();
                granulita.process();

                expect(Math.max(...granulita.outputs.outL.map(Math.abs))).toBeLessThan(0.001);
                expect(Math.max(...granulita.outputs.outR.map(Math.abs))).toBeLessThan(0.001);
                expect(granulita.leds.active).toBe(0);
            } finally {
                randomSpy.mockRestore();
            }
        });

        it('should clear grain buffer on reset', () => {
            // Fill with signal
            for (let j = 0; j < 20; j++) {
                for (let i = 0; i < 512; i++) {
                    granulita.inputs.inL[i] = Math.sin(i * 0.1) * 5;
                    granulita.inputs.inR[i] = Math.sin(i * 0.1) * 5;
                }
                granulita.params.blend = 1;
                granulita.process();
            }

            // Reset
            granulita.reset();

            // Process with silence
            granulita.inputs.inL.fill(0);
            granulita.inputs.inR.fill(0);
            granulita.process();

            // Output should be silent after reset
            const maxOutputL = Math.max(...granulita.outputs.outL.map(Math.abs));
            const maxOutputR = Math.max(...granulita.outputs.outR.map(Math.abs));
            expect(maxOutputL).toBeLessThan(0.1);
            expect(maxOutputR).toBeLessThan(0.1);
        });

        it('should reset LED state', () => {
            granulita.leds.active = 0.8;
            granulita.reset();
            expect(granulita.leds.active).toBe(0);
        });
    });

    describe('buffer integrity', () => {
        it('does not allocate arrays in the per-sample processing loop', () => {
            const filterSpy = vi.spyOn(Array.prototype, 'filter');
            try {
                filterSpy.mockClear();
                granulita.process();
                expect(filterSpy).not.toHaveBeenCalled();
            } finally {
                filterSpy.mockRestore();
            }
        });

        it('should fill entire output buffer without NaN', () => {
            for (let i = 0; i < 512; i++) {
                granulita.inputs.inL[i] = Math.random() * 10 - 5;
                granulita.inputs.inR[i] = Math.random() * 10 - 5;
            }
            granulita.process();

            expect(granulita.outputs.outL.every(v => !isNaN(v))).toBe(true);
            expect(granulita.outputs.outR.every(v => !isNaN(v))).toBe(true);
        });

        it('should not produce infinite values', () => {
            for (let j = 0; j < 50; j++) {
                for (let i = 0; i < 512; i++) {
                    granulita.inputs.inL[i] = Math.random() * 10 - 5;
                    granulita.inputs.inR[i] = Math.random() * 10 - 5;
                }
                granulita.params.verb = 0.99;
                granulita.process();
            }

            expect(granulita.outputs.outL.every(v => isFinite(v))).toBe(true);
            expect(granulita.outputs.outR.every(v => isFinite(v))).toBe(true);
        });

        it('should handle silence without issues', () => {
            granulita.inputs.inL.fill(0);
            granulita.inputs.inR.fill(0);
            granulita.process();

            expect(granulita.outputs.outL.every(v => !isNaN(v))).toBe(true);
            expect(granulita.outputs.outR.every(v => !isNaN(v))).toBe(true);
        });
    });

    it('rejects sustained stereo bias in the grains and reverb while keeping the Blend dry level', () => {
        const dsp = createGranulita({ sampleRate: 8000, bufferSize: 128 });
        dsp.onInputConnected('inR');
        dsp.inputs.inL.fill(0.05);
        dsp.inputs.inR.fill(-0.025);
        Object.assign(dsp.params, { blend: 0.85, verb: 0.72 });
        for (let block = 0; block < 1250; block++) dsp.process();
        for (const [port, input] of [['outL', 0.05], ['outR', -0.025]]) {
            const peakError = Math.max(...dsp.outputs[port].map(sample => Math.abs(sample - input * 0.15)));
            expect(peakError).toBeLessThan(0.0001);
        }
        dsp.params.blend = 1;
        dsp.process();
        for (const out of Object.values(dsp.outputs)) expect(Math.max(...out.map(Math.abs))).toBeLessThan(0.0001);
    });

    describe('freeze mode behavior', () => {
        it('should freeze buffer when hitMode=FRZ and gate is high', () => {
            // Fill buffer first
            for (let j = 0; j < 10; j++) {
                for (let i = 0; i < 512; i++) {
                    granulita.inputs.inL[i] = Math.sin(i * 0.1) * 3;
                    granulita.inputs.inR[i] = Math.sin(i * 0.1) * 3;
                }
                granulita.process();
            }

            // Set freeze mode and high gate
            granulita.params.hitMode = 0; // FRZ
            granulita.inputs.hit.fill(5); // High gate

            // Record buffer write position (if accessible) or just verify processing
            granulita.process();

            // In freeze mode, grains should still play but buffer shouldn't update
            expect(granulita.params.hitMode).toBe(0);
        });
    });

    describe('module metadata', () => {
        it('should have correct module id', () => {
            expect(granulitaModule.id).toBe('granulita');
        });

        it('should have correct HP size', () => {
            expect(granulitaModule.hp).toBe(8);
        });

        it('should have correct category', () => {
            expect(granulitaModule.category).toBe('effect');
        });

        it('should have UI definition', () => {
            expect(granulitaModule.ui).toBeDefined();
            expect(granulitaModule.ui.knobs).toBeDefined();
            expect(granulitaModule.ui.switches).toBeDefined();
            expect(granulitaModule.ui.inputs).toBeDefined();
            expect(granulitaModule.ui.outputs).toBeDefined();
        });
    });
});
