import { describe, it, expect } from 'vitest';
import { getNestedValue, setNestedValue } from '../../src/js/utils/nested-access.js';

describe('getNestedValue', () => {
    it('gets simple properties and bracket-indexed array/typed-array elements', () => {
        const obj = {
            foo: 42,
            bar: 'hello',
            cv: [1, 2, 3, 4],
            buffer: new Float32Array([0.5, 1.0, 1.5]),
            outputs: [new Float32Array([1, 2, 3]), new Float32Array([4, 5, 6])]
        };
        expect(getNestedValue(obj, 'foo')).toBe(42);
        expect(getNestedValue(obj, 'bar')).toBe('hello');
        expect(getNestedValue(obj, 'cv[2]')).toBe(3);
        expect(getNestedValue(obj, 'buffer[1]')).toBe(1.0);
        expect(getNestedValue(obj, 'outputs[1]')).toBeInstanceOf(Float32Array);
        expect(getNestedValue(obj, 'outputs[1]')[0]).toBe(4);
    });

    it('rejects unsupported or forbidden paths', () => {
        expect(() => getNestedValue({}, 'cv[0].value')).toThrow(/path/);
        expect(() => getNestedValue({}, '__proto__')).toThrow(/path/);
    });
});

describe('setNestedValue', () => {
    it('sets simple properties and array elements', () => {
        const obj = { foo: 0, cv: [0, 0, 0] };
        setNestedValue(obj, 'foo', 42);
        setNestedValue(obj, 'cv[1]', 99);
        expect(obj.foo).toBe(42);
        expect(obj.cv[1]).toBe(99);
    });

    it('rejects unsupported or forbidden paths', () => {
        expect(() => setNestedValue({}, 'constructor', 1)).toThrow(/path/);
    });
});
