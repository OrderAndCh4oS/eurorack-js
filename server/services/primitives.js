import { createHash } from 'node:crypto';
import { PATCH_LIMITS, PREVIEW_UPLOAD_BYTES } from '../../src/js/patches/limits.js';

export const LIMITS = Object.freeze({
    ...PATCH_LIMITS,
    stateBytes: 262144,
    patches: 100,
    accountStateBytes: 10 * 1024 * 1024,
    accountImageBytes: 50 * 1024 * 1024,
    uploadBytes: PREVIEW_UPLOAD_BYTES,
    imagePixels: 8000000,
    imageBytes: 1024 * 1024,
    pageSize: 24
});

export class HttpError extends Error {
    constructor(status, code, message) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

export function assert(condition, message, status = 400, code = 'invalid_request') {
    if (!condition) throw new HttpError(status, code, message);
}

export function id(value, field = 'id') {
    assert(typeof value === 'string' && /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(value), `${field} must be a ULID.`);
    return value;
}

export function textField(value, field, maximum, fallback) {
    if (value === undefined && fallback !== undefined) return fallback;
    assert(typeof value === 'string', `${field} must be text.`);
    const result = value.trim();
    assert(result.length <= maximum && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(result), `${field} is too long or contains control characters.`);
    return result;
}

export function visibility(value = 'private') {
    assert(value === 'private' || value === 'public', 'Visibility must be private or public.');
    return value;
}

export function revision(value) {
    assert(Number.isSafeInteger(value) && value > 0, 'expectedRevision is required.');
    return value;
}

function stableJson(value, depth = 0) {
    assert(depth <= 28, 'Request nesting is too deep.');
    if (Array.isArray(value)) return `[${value.map(item => stableJson(item, depth + 1)).join(',')}]`;
    if (value && typeof value === 'object') {
        return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${stableJson(value[k], depth + 1)}`).join(',')}}`;
    }
    return JSON.stringify(value);
}

export const hash = value => createHash('sha256').update(stableJson(value)).digest('hex');

export function publicName(value) {
    const name = textField(value, 'Public name', 80, 'Patch maker');
    assert(name && !name.includes('@'), 'Use a public name, not an email address.');
    assert(!/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(value ?? ''), 'Public name must be a single line without control characters.');
    return name;
}
