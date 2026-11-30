/**
 * CRUSH (Bitcrusher) Module Tests
 *
 * Tests for bitcrusher effect with bit depth and sample rate reduction.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import crushModule from '../../src/js/modules/crush/index.js';

describe('CRUSH Module', () => {
    let dsp;
    const sampleRate = 44100;
    const bufferSize = 128;

    beforeEach(() => {
        dsp = crushModule.createDSP({ sampleRate, bufferSize });
    });

    describe('Initialization', () => {
        it('should create with correct buffer sizes', () => {
            expect(dsp.inputs.inL.length).toBe(bufferSize);
            expect(dsp.inputs.inR.length).toBe(bufferSize);
            expect(dsp.outputs.outL.length).toBe(bufferSize);
            expect(dsp.outputs.outR.length).toBe(bufferSize);
        });

        it('should have default parameters', () => {
            expect(dsp.params.bits).toBeDefined();
            expect(dsp.params.rate).toBeDefined();
            expect(dsp.params.mix).toBeDefined();
        });

        it('should have LED indicator', () => {
            expect(dsp.leds).toHaveProperty('active');
        });
    });

    describe('Dry Signal Pass-through', () => {
        it('should pass dry signal with mix at 0', () => {
            dsp.params.mix = 0;

            for (let i = 0; i < bufferSize; i++) {
                dsp.inputs.inL[i] = Math.sin(2 * Math.PI * 440 * i / sampleRate) * 2;
                dsp.inputs.inR[i] = dsp.inputs.inL[i];
            }
            dsp.process();

            for (let i = 0; i < bufferSize; i++) {
                expect(dsp.outputs.outL[i]).toBeCloseTo(dsp.inputs.inL[i], 5);
            }
        });
    });

    describe('Bit Depth Reduction', () => {
        it('should quantize signal with low bit depth', () => {
            dsp.params.mix = 1;
            dsp.params.bits = 0.1;  // Very low bits
            dsp.params.rate = 0;    // No sample rate reduction

            // Feed smooth ramp
            for (let i = 0; i < bufferSize; i++) {
                dsp.inputs.inL[i] = (i / bufferSize) * 4 - 2;  // -2 to 2
                dsp.inputs.inR[i] = dsp.inputs.inL[i];
            }
            dsp.process();

            // Count unique output values - should be limited
            const uniqueValues = new Set(dsp.outputs.outL);
            // With very low bits, should have much fewer unique values than input
            expect(uniqueValues.size).toBeLessThan(bufferSize / 2);
        });

        it('should pass cleaner signal with high bit depth', () => {
            dsp.params.mix = 1;
            dsp.params.bits = 1;   // Full bits
            dsp.params.rate = 0;

            for (let i = 0; i < bufferSize; i++) {
                dsp.inputs.inL[i] = Math.sin(2 * Math.PI * 440 * i / sampleRate) * 2;
                dsp.inputs.inR[i] = dsp.inputs.inL[i];
            }
            dsp.process();

            // Output should closely match input with high bits
            let totalError = 0;
            for (let i = 0; i < bufferSize; i++) {
                totalError += Math.abs(dsp.outputs.outL[i] - dsp.inputs.inL[i]);
            }
            expect(totalError / bufferSize).toBeLessThan(0.1);
        });
    });

    describe('Sample Rate Reduction', () => {
        function captureFrames(blocks, start = 0) {
            const captures = [];
            let previous = dsp.outputs.outL[bufferSize - 1];
            for (let block = 0; block < blocks; block++) {
                const offset = start + block * bufferSize;
                for (let i = 0; i < bufferSize; i++) {
                    // A repeating ramp on exact quantizer codes makes captures observable.
                    dsp.inputs.inL[i] = ((offset + i) % 2048 + 1) * 5 / 4096;
                    dsp.inputs.inR[i] = -dsp.inputs.inL[i];
                }
                dsp.process();
                for (let i = 0; i < bufferSize; i++) {
                    if (dsp.outputs.outL[i] === previous) continue;
                    expect(dsp.outputs.outR[i]).toBe(-dsp.outputs.outL[i]);
                    captures.push(offset + i + 1);
                    previous = dsp.outputs.outL[i];
                }
            }
            return captures;
        }

        it.each([1, 7, 16.125, 23.5, 64])('tracks a %s-sample period across blocks and reset', period => {
            Object.assign(dsp.params, { rate: (period - 1) / 63, bits: 1, mix: 1 });
            dsp.onInputConnected('inR');
            const frames = 6 * bufferSize;
            const expected = Array.from({ length: Math.floor(frames / period) }, (_, i) => Math.ceil((i + 1) * period));
            expect(captureFrames(6)).toEqual(expected);
            dsp.reset();
            expect(captureFrames(6)).toEqual(expected);
        });

        it('settles at the requested fractional hold length after a live rate change', () => {
            Object.assign(dsp.params, { rate: 0.24, bits: 1, mix: 1 });
            dsp.onInputConnected('inR');
            captureFrames(1);
            dsp.params.rate = 0.36;
            const captures = captureFrames(120, bufferSize).filter(frame => frame > 8192);
            const holds = captures.slice(1).map((frame, i) => frame - captures[i]);
            expect(new Set(holds)).toEqual(new Set([23, 24]));
            expect((captures.at(-1) - captures[0]) / holds.length).toBeCloseTo(23.68, 2);
        });

        it('should create stair-step effect with high rate reduction', () => {
            dsp.params.mix = 1;
            dsp.params.bits = 1;   // Full bits
            dsp.params.rate = 1;   // Maximum rate reduction

            // Feed smooth sine
            for (let i = 0; i < bufferSize; i++) {
                dsp.inputs.inL[i] = Math.sin(2 * Math.PI * 440 * i / sampleRate) * 2;
                dsp.inputs.inR[i] = dsp.inputs.inL[i];
            }
            dsp.process();

            // Count consecutive same values (indicates sample holding)
            let sameCount = 0;
            for (let i = 1; i < bufferSize; i++) {
                if (dsp.outputs.outL[i] === dsp.outputs.outL[i - 1]) {
                    sameCount++;
                }
            }
            // With rate reduction, should have many consecutive same values
            expect(sameCount).toBeGreaterThan(bufferSize / 4);
        });

        it('should not hold samples with no rate reduction', () => {
            dsp.params.mix = 1;
            dsp.params.bits = 1;
            dsp.params.rate = 0;  // No reduction

            // Feed varying signal
            for (let i = 0; i < bufferSize; i++) {
                dsp.inputs.inL[i] = Math.sin(2 * Math.PI * 440 * i / sampleRate) * 2;
                dsp.inputs.inR[i] = dsp.inputs.inL[i];
            }
            dsp.process();

            // Most samples should differ
            let sameCount = 0;
            for (let i = 1; i < bufferSize; i++) {
                if (Math.abs(dsp.outputs.outL[i] - dsp.outputs.outL[i - 1]) < 0.0001) {
                    sameCount++;
                }
            }
            expect(sameCount).toBeLessThan(bufferSize / 2);
        });
    });

    describe('Combined Effect', () => {
        it('should apply both bit and rate reduction', () => {
            dsp.params.mix = 1;
            dsp.params.bits = 0.3;
            dsp.params.rate = 0.5;

            for (let i = 0; i < bufferSize; i++) {
                dsp.inputs.inL[i] = Math.sin(2 * Math.PI * 440 * i / sampleRate) * 2;
                dsp.inputs.inR[i] = dsp.inputs.inL[i];
            }
            dsp.process();

            // Should have aliasing artifacts (different from clean sine)
            let totalDiff = 0;
            for (let i = 0; i < bufferSize; i++) {
                totalDiff += Math.abs(dsp.outputs.outL[i] - dsp.inputs.inL[i]);
            }
            expect(totalDiff).toBeGreaterThan(1);
        });
    });

    describe('Output Range', () => {
        it('should stay within audio range', () => {
            dsp.params.mix = 1;
            dsp.params.bits = 0.2;
            dsp.params.rate = 0.5;

            for (let i = 0; i < bufferSize; i++) {
                dsp.inputs.inL[i] = Math.sin(2 * Math.PI * 440 * i / sampleRate) * 5;
                dsp.inputs.inR[i] = dsp.inputs.inL[i];
            }
            dsp.process();

            for (let i = 0; i < bufferSize; i++) {
                expect(dsp.outputs.outL[i]).toBeGreaterThanOrEqual(-10);
                expect(dsp.outputs.outL[i]).toBeLessThanOrEqual(10);
            }
        });
    });

    describe('Stereo Processing', () => {
        it('should process L and R independently', () => {
            dsp.params.mix = 1;
            dsp.params.bits = 0.5;
            dsp.params.rate = 0.3;
            dsp.onInputConnected('inR');

            // Feed different signals to L and R
            for (let i = 0; i < bufferSize; i++) {
                dsp.inputs.inL[i] = Math.sin(2 * Math.PI * 440 * i / sampleRate) * 2;
                dsp.inputs.inR[i] = Math.sin(2 * Math.PI * 880 * i / sampleRate) * 2;
            }
            dsp.process();

            // Outputs should differ
            let hasDiff = false;
            for (let i = 0; i < bufferSize; i++) {
                if (Math.abs(dsp.outputs.outL[i] - dsp.outputs.outR[i]) > 0.01) {
                    hasDiff = true;
                    break;
                }
            }
            expect(hasDiff).toBe(true);
        });
    });

    describe('Buffer Integrity', () => {
        it('should produce no NaN values', () => {
            dsp.params.mix = 0.5;
            dsp.params.bits = 0.3;
            dsp.params.rate = 0.5;

            for (let i = 0; i < bufferSize; i++) {
                dsp.inputs.inL[i] = Math.sin(2 * Math.PI * 440 * i / sampleRate) * 2;
                dsp.inputs.inR[i] = dsp.inputs.inL[i];
            }
            dsp.process();

            expect(dsp.outputs.outL.every(v => !isNaN(v))).toBe(true);
            expect(dsp.outputs.outR.every(v => !isNaN(v))).toBe(true);
        });

        it('should fill entire buffer', () => {
            dsp.process();
            expect(dsp.outputs.outL.length).toBe(bufferSize);
            expect(dsp.outputs.outR.length).toBe(bufferSize);
        });
    });

    it('rounds opposite half-steps symmetrically on both channels', () => {
        Object.assign(dsp.params, { bits: 0, rate: 0, mix: 1 });
        dsp.onInputConnected('inR');
        dsp.inputs.inL.set([1.25, -1.25, 3.75, -3.75]);
        dsp.inputs.inR.set([-1.25, 1.25, -3.75, 3.75]);
        dsp.process();
        expect(dsp.outputs.outL[0]).toBe(2.5);
        expect(dsp.outputs.outL[1]).toBe(-2.5);
        for (let i = 0; i < 4; i++) expect(dsp.outputs.outR[i]).toBe(-dsp.outputs.outL[i]);
    });

    describe('Reset', () => {
        it('should reset sample hold state', () => {
            dsp.params.rate = 1;

            // Process some signal
            dsp.inputs.inL.fill(2);
            dsp.inputs.inR.fill(2);
            dsp.process();

            dsp.reset();

            // After reset, held sample should be cleared
            dsp.inputs.inL.fill(0);
            dsp.inputs.inR.fill(0);
            dsp.params.mix = 1;
            dsp.process();

            expect(dsp.outputs.outL[0]).toBe(0);
        });

        it('clears stable input buffers without replacing them', () => {
            const inputs = { ...dsp.inputs };
            dsp.inputs.inL.fill(2);
            dsp.inputs.inR.fill(3);
            dsp.reset();

            expect(dsp.inputs.inL).toBe(inputs.inL);
            expect(dsp.inputs.inR).toBe(inputs.inR);
            expect(dsp.inputs.inL.every(value => value === 0)).toBe(true);
            expect(dsp.inputs.inR.every(value => value === 0)).toBe(true);
        });
    });

    describe('Stereo normalization and rails', () => {
        it('normals right from left but preserves connected silence and disconnects cleanly', () => {
            dsp.params.mix = 0;
            dsp.inputs.inL.fill(2);
            dsp.process();
            expect(dsp.outputs.outR.every(value => value === 2)).toBe(true);

            dsp.inputs.inR.fill(0);
            dsp.onInputConnected('inR');
            dsp.process();
            expect(dsp.outputs.outR.every(value => value === 0)).toBe(true);

            dsp.onInputDisconnected('inR');
            dsp.process();
            expect(dsp.outputs.outR.every(value => value === 2)).toBe(true);
        });

        it('uses a continuous positive output rail', () => {
            const rail = crushModule.createDSP({ bufferSize: 4 });
            rail.params.mix = 0;
            rail.inputs.inL.set([4.99, 5, 5.01, 6]);
            rail.process();

            expect([...rail.outputs.outL]).toEqual([...rail.outputs.outL].sort((a, b) => a - b));
            expect(rail.outputs.outL[2] - rail.outputs.outL[1]).toBeLessThan(0.1);
            expect(rail.outputs.outL.every(value => value <= 5)).toBe(true);
        });
    });

    describe('Module Metadata', () => {
        it('should have correct module id', () => {
            expect(crushModule.id).toBe('crush');
        });

        it('should have UI definition', () => {
            expect(crushModule.ui).toBeDefined();
            expect(crushModule.ui.knobs).toBeDefined();
        });
    });
});

it('filters the quantized stereo return and keeps the fully open codes exact', () => {
    const dsp = crushModule.createDSP({ sampleRate: 48000, bufferSize: 128 });
    Object.assign(dsp.params, { mix: 1, bits: 1, tone: 0 });
    dsp.onInputConnected('inR');
    dsp.inputs.inL.set(Float32Array.from({length: 128}, (_, i) => i % 2 ? -2 : 2));
    for (let i = 0; i < 40; i++) dsp.process();
    expect(Math.max(...dsp.outputs.outL)).toBeLessThan(0.01);
    expect(dsp.outputs.outR.every(v => v === 0)).toBe(true);
    dsp.params.tone = 1;
    for (let i = 0; i < 80; i++) dsp.process();
    expect(dsp.outputs.outL[0]).toBeCloseTo(Math.round(2 / 5 * 32768) / 32768 * 5, 7);
});

it('ramps live wet changes from the current mix while a held crushed code is audible', () => {
    const dsp = crushModule.createDSP({ sampleRate: 48000, bufferSize: 128 });
    Object.assign(dsp.params, { bits: 0, rate: 0, mix: 0 });
    dsp.inputs.inL.fill(1);
    dsp.process();
    dsp.params.mix = 1;
    dsp.process();
    expect(dsp.outputs.outL[0]).toBeGreaterThan(0.99);
    expect(dsp.outputs.outL[127]).toBeLessThan(0.8);
    for (let i = 0; i < 50; i++) dsp.process();
    expect(dsp.outputs.outL[127]).toBeCloseTo(0, 5);
});
