import { describe, it, expect, beforeEach, vi } from 'vitest';
import hatModule from '../../src/js/modules/hat/index.js';

const createHat = (options = {}) => hatModule.createDSP(options);

describe('2hp Hat - Hi-Hat Cymbal Synthesizer', () => {
    let hat;

    beforeEach(() => {
        hat = createHat();
    });

    it('keeps the resting oscillators running without applying the output shaper to silence', () => {
        const shape = vi.spyOn(Math, 'tanh');
        try {
            hat.process();
            expect(shape.mock.calls.length).toBe(0);
        } finally {
            shape.mockRestore();
        }
        const fresh = createHat();
        hat.inputs.trigClosed[0] = fresh.inputs.trigClosed[0] = 10;
        hat.process();
        fresh.process();
        expect(hat.outputs.out).not.toEqual(fresh.outputs.out);
    });

    describe('initialization', () => {
        it('should create a hat with default params', () => {
            expect(hat.params.decay).toBeDefined();
            expect(hat.params.sizzle).toBeDefined();
            expect(hat.params.blend).toBeDefined();
        });

        it('should have two trigger inputs (open and closed)', () => {
            expect(hat.inputs.trigOpen).toBeInstanceOf(Float32Array);
            expect(hat.inputs.trigClosed).toBeInstanceOf(Float32Array);
        });

        it('should create output buffer', () => {
            expect(hat.outputs.out).toBeInstanceOf(Float32Array);
            expect(hat.outputs.out.length).toBe(512);
        });

        it('should have LED indicator', () => {
            expect(hat.leds.active).toBe(0);
        });

        it('should accept custom options', () => {
            const customHat = createHat({ bufferSize: 256, sampleRate: 48000 });
            expect(customHat.outputs.out.length).toBe(256);
        });
    });

    describe('closed hat trigger', () => {
        it('should produce output when closed trigger fires', () => {
            hat.inputs.trigClosed[0] = 10;
            hat.inputs.trigClosed.fill(0, 1);
            hat.process();

            const hasOutput = hat.outputs.out.some(v => Math.abs(v) > 0.01);
            expect(hasOutput).toBe(true);
        });

        it('should have short decay for closed hat', () => {
            hat.inputs.trigClosed[0] = 10;
            hat.process();
            hat.inputs.trigClosed.fill(0);
            for (let i = 0; i < 5; i++) hat.process();
            const closedLevel = Math.max(...hat.outputs.out.map(Math.abs));

            // Closed hat should decay quickly
            expect(closedLevel).toBeLessThan(1);
        });

        it('should activate LED on closed trigger', () => {
            hat.inputs.trigClosed[0] = 10;
            hat.process();

            expect(hat.leds.active).toBeGreaterThan(0);
        });
    });

    describe('open hat trigger', () => {
        it('should produce output when open trigger fires', () => {
            hat.inputs.trigOpen[0] = 10;
            hat.inputs.trigOpen.fill(0, 1);
            hat.process();

            const hasOutput = hat.outputs.out.some(v => Math.abs(v) > 0.01);
            expect(hasOutput).toBe(true);
        });

        it('should have longer decay for open hat', () => {
            hat.params.decay = 0.7;

            // Closed hat
            hat.inputs.trigClosed[0] = 10;
            hat.process();
            hat.inputs.trigClosed.fill(0);
            for (let i = 0; i < 20; i++) hat.process();
            const closedLevel = Math.max(...hat.outputs.out.map(Math.abs));

            // Open hat
            hat.reset();
            hat.inputs.trigOpen[0] = 10;
            hat.process();
            hat.inputs.trigOpen.fill(0);
            for (let i = 0; i < 20; i++) hat.process();
            const openLevel = Math.max(...hat.outputs.out.map(Math.abs));

            // Open should sustain longer
            expect(openLevel).toBeGreaterThan(closedLevel);
        });

        it('should activate LED on open trigger', () => {
            hat.inputs.trigOpen[0] = 10;
            hat.process();

            expect(hat.leds.active).toBeGreaterThan(0);
        });
    });

    describe('choke behavior', () => {
        it('should choke open hat when closed trigger fires', () => {
            // Start open hat
            hat.inputs.trigOpen[0] = 10;
            hat.process();
            hat.inputs.trigOpen.fill(0);
            for (let i = 0; i < 3; i++) hat.process();

            // Now closed trigger should choke it
            hat.inputs.trigClosed[0] = 10;
            hat.process();
            hat.inputs.trigClosed.fill(0);
            for (let i = 0; i < 20; i++) hat.process();

            // Should decay like a closed hat (fast)
            const level = Math.max(...hat.outputs.out.map(Math.abs));
            expect(level).toBeLessThan(1);
        });

        it('gives the closed trigger priority when open and closed arrive together', () => {
            hat.params.decay = 1;
            hat.inputs.trigOpen[0] = 10;
            hat.inputs.trigClosed[0] = 10;
            hat.process();
            hat.inputs.trigOpen.fill(0);
            hat.inputs.trigClosed.fill(0);

            for (let i = 0; i < 20; i++) hat.process();

            expect(Math.max(...hat.outputs.out.map(Math.abs))).toBeLessThan(1);
        });
    });

    describe('decay control', () => {
        it('should affect overall decay time', () => {
            hat.params.decay = 0.1;
            hat.inputs.trigOpen[0] = 10;
            hat.process();
            for (let i = 0; i < 20; i++) hat.process();
            const shortDecayLevel = Math.max(...hat.outputs.out.map(Math.abs));

            hat.reset();
            hat.params.decay = 0.9;
            hat.inputs.trigOpen[0] = 10;
            hat.process();
            for (let i = 0; i < 20; i++) hat.process();
            const longDecayLevel = Math.max(...hat.outputs.out.map(Math.abs));

            expect(longDecayLevel).toBeGreaterThan(shortDecayLevel);
        });
    });

    describe('sizzle control', () => {
        it('should affect timbral character', () => {
            hat.params.sizzle = 0.1;
            hat.inputs.trigClosed[0] = 10;
            hat.process();
            const lowSizzleOutput = [...hat.outputs.out];

            hat.reset();
            hat.params.sizzle = 0.9;
            hat.inputs.trigClosed[0] = 10;
            hat.process();
            const highSizzleOutput = [...hat.outputs.out];

            // Should produce different output
            let difference = 0;
            for (let i = 0; i < 512; i++) {
                difference += Math.abs(lowSizzleOutput[i] - highSizzleOutput[i]);
            }
            expect(difference).toBeGreaterThan(0);
        });
    });

    describe('blend control', () => {
        it('should mix between metallic and robotic sounds', () => {
            hat.params.blend = 0.1;
            hat.inputs.trigClosed[0] = 10;
            hat.process();
            const lowBlendOutput = [...hat.outputs.out];

            hat.reset();
            hat.params.blend = 0.9;
            hat.inputs.trigClosed[0] = 10;
            hat.process();
            const highBlendOutput = [...hat.outputs.out];

            let difference = 0;
            for (let i = 0; i < 512; i++) {
                difference += Math.abs(lowBlendOutput[i] - highBlendOutput[i]);
            }
            expect(difference).toBeGreaterThan(0);
        });
    });

    describe('output characteristics', () => {
        it('should produce audio-range output', () => {
            hat.inputs.trigOpen[0] = 10;
            hat.process();

            const maxOutput = Math.max(...hat.outputs.out.map(Math.abs));
            expect(maxOutput).toBeLessThanOrEqual(10);
            expect(maxOutput).toBeGreaterThan(0);
        });

        it('should contain high-frequency content typical of cymbals', () => {
            hat.inputs.trigClosed[0] = 10;
            hat.process();

            // Check for high-frequency variation
            let variance = 0;
            for (let i = 1; i < 512; i++) {
                const diff = hat.outputs.out[i] - hat.outputs.out[i-1];
                variance += diff * diff;
            }
            variance /= 511;

            // Should have significant high-frequency content
            expect(variance).toBeGreaterThan(0.01);
        });
    });

    describe('buffer processing', () => {
        it('should fill entire output buffer', () => {
            hat.inputs.trigClosed[0] = 10;
            hat.process();

            expect(hat.outputs.out.every(v => !isNaN(v))).toBe(true);
        });

        it('should produce no NaN values', () => {
            hat.process();
            expect(hat.outputs.out.every(v => !isNaN(v))).toBe(true);
        });

        it('keeps non-finite controls finite and within the audio rails', () => {
            hat.params.sizzle = NaN;
            hat.params.blend = Infinity;
            hat.inputs.trigClosed[0] = 10;
            hat.process();

            expect(hat.outputs.out.every(Number.isFinite)).toBe(true);
            expect(Math.max(...hat.outputs.out.map(Math.abs))).toBeLessThanOrEqual(5);
        });
    });

    it('keeps repeated noise-heavy open hats centered and audible', () => {
        const voice = createHat({ sampleRate: 48000, bufferSize: 128 });
        Object.assign(voice.params, { blend: 1, decay: 0.75 });
        let sum = 0, power = 0;
        for (let start = 0; start < 96000; start += 128) {
            for (let i = 0; i < 128; i++) voice.inputs.trigOpen[i] = (start + i) % 12000 < 240 ? 10 : 0;
            voice.process();
            for (const sample of voice.outputs.out) { sum += sample; power += sample * sample; }
        }
        expect(Math.abs(sum / 96000)).toBeLessThan(0.01);
        expect(Math.sqrt(power / 96000)).toBeGreaterThan(0.4);
    });

    it('rejects steady input in the numerator of the sizzle band-pass', () => {
        const voice = createHat({ sampleRate: 48000, bufferSize: 3 });
        Object.assign(voice.params, { blend: 0, sizzle: 0.5, decay: 1 });
        voice.inputs.trigOpen[0] = 10;
        voice.process();
        // All six metal oscillators are high during the first three samples.
        const omega = 2 * Math.PI * 8000 / 48000;
        const alpha = Math.sin(omega) / 8;
        const a1 = -2 * Math.cos(omega), a2 = 1 - alpha, a0 = 1 + alpha;
        const first = alpha / a0, second = (alpha - a1 * first) / a0;
        const third = (-a1 * second - a2 * first) / a0;
        const envelope = Math.exp(-4.5 * 2 / (0.8 * 48000));
        expect(voice.outputs.out[2]).toBeCloseTo(5 * Math.tanh(2 * third * envelope), 5);
    });

    describe('reset', () => {
        it('should clear output and state on reset', () => {
            hat.inputs.trigOpen[0] = 10;
            hat.process();
            hat.reset();

            expect(hat.outputs.out[0]).toBe(0);
            expect(hat.leds.active).toBe(0);
        });

        it('restores the deterministic noise sequence', () => {
            hat.inputs.trigClosed[0] = 10;
            hat.process();
            const firstHit = [...hat.outputs.out];

            hat.reset();
            hat.process();

            expect([...hat.outputs.out]).toEqual(firstHit);
        });
    });

    describe('module metadata', () => {
        it('should have correct module ID', () => {
            expect(hatModule.id).toBe('hat');
        });

        it('should have correct HP width', () => {
            expect(hatModule.hp).toBe(3);
        });

        it('should have 3 knobs (decay, sizzle, blend)', () => {
            expect(hatModule.ui.knobs.length).toBe(3);
        });

        it('should have 2 trigger inputs (open and closed)', () => {
            const triggerInputs = hatModule.ui.inputs.filter(i => i.signal === 'trigger');
            expect(triggerInputs.length).toBe(2);
        });

        it('should have 1 output', () => {
            expect(hatModule.ui.outputs.length).toBe(1);
        });
    });
});
