import { describe, it, expect, beforeEach } from 'vitest';
import { setKnobValue, getKnobValue } from '../../src/js/ui/toolkit/components.js';

describe('knob value helpers', () => {
    let knob;

    beforeEach(() => {
        knob = document.createElement('div');
        knob.dataset.min = '0';
        knob.dataset.max = '1';
        knob.dataset.value = '0.5';
    });

    it('sets and reads knob values with min/max clamping and rotation', () => {
        setKnobValue(knob, 0.75);
        expect(getKnobValue(knob)).toBe(0.75);
        expect(knob.style.transform).toContain('rotate');

        setKnobValue(knob, -1);
        expect(getKnobValue(knob)).toBe(0);

        setKnobValue(knob, 2);
        expect(getKnobValue(knob)).toBe(1);
    });
});
