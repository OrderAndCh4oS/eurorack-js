/**
 * Get a value from a nested object using bracket notation path.
 * Supports paths like "cv[0]" or simple property names.
 * @param {Object} obj - Object to read from
 * @param {string} path - Property path (e.g., "cv[0]" or "vOct")
 * @returns {*} The value at the path
 */
const PATH_PATTERN = /^([A-Za-z_$][\w$-]*)(?:\[(\d+)\])?$/;
const FORBIDDEN_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

function parsePath(path) {
    const match = typeof path === 'string' ? PATH_PATTERN.exec(path) : null;
    if (!match || FORBIDDEN_KEYS.has(match[1])) {
        throw new TypeError(`Unsupported nested path "${path}"`);
    }
    return { key: match[1], index: match[2] === undefined ? null : Number(match[2]) };
}

export function getNestedValue(obj, path) {
    const { key, index } = parsePath(path);
    return index === null ? obj[key] : obj[key][index];
}

export function setNestedValue(obj, path, value) {
    const { key, index } = parsePath(path);
    if (index !== null) {
        obj[key][index] = value;
    } else {
        obj[key] = value;
    }
}
