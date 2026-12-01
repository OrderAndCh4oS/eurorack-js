import { describe, it, expect, beforeEach } from 'vitest';
import outModule from '../../src/js/modules/out/index.js';

const create2hpOut = (options = {}) => outModule.createDSP(options);

describe('create2hpOut', () => {
    let output;

    beforeEach(() => {
        output = create2hpOut();
    });

    describe('process()', () => {
        it('updates LED meters based on input levels', () => {
            output.inputs.L.fill(2.5);
            output.inputs.R.fill(1.25);

            output.process();

            expect(output.leds.L).toBeCloseTo(0.5, 5);
            expect(output.leds.R).toBeCloseTo(0.25, 5);
        });

        it('responds to silence with zero LED', () => {
            output.inputs.L.fill(0);
            output.inputs.R.fill(0);

            output.process();

            expect(output.leds.L).toBe(0);
            expect(output.leds.R).toBe(0);
        });

        it('measures absolute peak level for negative signals', () => {
            output.inputs.L.fill(-3);
            output.inputs.R.fill(-4);

            output.process();

            expect(output.leds.L).toBeCloseTo(0.6, 5);
            expect(output.leds.R).toBeCloseTo(0.8, 5);
        });

        it('ignores non-finite samples and caps LED metering at 1', () => {
            const small = create2hpOut({ bufferSize: 4 });
            small.inputs.L.set([0, 2.5, Number.NaN, 0]);
            small.inputs.R.set([0, -5, Number.POSITIVE_INFINITY, 0]);

            small.process();

            expect(small.leds.L).toBe(0.5);
            expect(small.leds.R).toBe(1);
        });

        it('handles independent left and right channels', () => {
            output.inputs.L.fill(5);
            output.inputs.R.fill(0);

            output.process();

            expect(output.leds.L).toBeCloseTo(1, 5);
            expect(output.leds.R).toBe(0);
        });

        it('handles very small signals', () => {
            output.inputs.L.fill(0.001);
            output.inputs.R.fill(0.001);

            output.process();

            expect(output.leds.L).toBeCloseTo(0, 2);
            expect(output.leds.R).toBeCloseTo(0, 2);
        });
    });

    describe('stable inputs and reset', () => {
        it('keeps input buffer identities across processing', () => {
            const left = output.inputs.L;
            const right = output.inputs.R;
            output.inputs.L.fill(5);
            output.inputs.R.fill(3);

            output.process();

            expect(output.inputs.L).toBe(left);
            expect(output.inputs.R).toBe(right);
        });

        it('zeros inputs and LEDs on reset', () => {
            output.inputs.L.fill(5);
            output.inputs.R.fill(5);
            output.process();

            output.reset();

            expect(output.inputs.L.every(v => v === 0)).toBe(true);
            expect(output.inputs.R.every(v => v === 0)).toBe(true);
            expect(output.leds).toEqual({ L: 0, R: 0 });
        });
    });
});
