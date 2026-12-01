/**
 * Cable geometry helpers for patch cable rendering.
 */

// Imported module IDs are literal data and can contain quotes or CSS punctuation.
export function indexCableJacks(root) {
    const jacks = new Map();
    const key = (direction, moduleId, port) => JSON.stringify([direction, moduleId, port]);
    for (const jack of root.querySelectorAll('.jack.input, .jack.output')) {
        const direction = jack.classList.contains('output') ? 'output' : 'input';
        const endpoint = key(direction, jack.dataset.module, jack.dataset.port);
        if (!jacks.has(endpoint)) jacks.set(endpoint, jack);
    }
    return (direction, moduleId, port) => jacks.get(key(direction, moduleId, port));
}

/**
 * Create an SVG path for a cable
 * @param {number} x1 - Start X
 * @param {number} y1 - Start Y
 * @param {number} x2 - End X
 * @param {number} y2 - End Y
 * @returns {string} SVG path d attribute
 */
export function createCablePath(x1, y1, x2, y2) {
    const sag = Math.min(100, Math.abs(x2 - x1) * 0.3 + 30);
    const cp1y = y1 + sag;
    const cp2y = y2 + sag;
    return `M ${x1} ${y1} C ${x1} ${cp1y}, ${x2} ${cp2y}, ${x2} ${y2}`;
}

/**
 * Get the center point of a jack element
 * @param {HTMLElement} jackEl - Jack DOM element
 * @returns {Object} {x, y} coordinates
 */
export function getJackCenter(jackEl) {
    const rect = jackEl.getBoundingClientRect();
    return {
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2
    };
}
