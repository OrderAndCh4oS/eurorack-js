import { CORE_MODULE_DEFINITIONS } from '../../src/js/rack/core-definitions.js';
import { getPanelHP, MAX_HP_PER_ROW } from '../../src/js/rack/module-contract.js';
import { normalizePatch } from '../../src/js/app/patch-format.js';
import { controlRange, getControlDomain, legalControlValue } from '../../src/js/rack/control-domain.js';
import { LIMITS, HttpError, assert, id, textField, visibility, revision, hash, publicName } from './primitives.js';

export { LIMITS, HttpError, assert, id, textField, visibility, revision, hash, publicName };

// Read only module contracts. In particular, never instantiate DSP on a web server.
export function createMetadataRegistry(definitions = CORE_MODULE_DEFINITIONS) {
    const modules = new Map(definitions.map(definition => [definition.id, definition]));
    return { get: key => modules.get(key), has: key => modules.has(key),
        getPlugin: key => key === 'core' ? { manifest: { patchVersion: 1 } } : undefined,
        getPluginForModule: key => modules.has(key) ? 'core' : undefined };
}
const registry = createMetadataRegistry();

// Hosted saves contain patch data for shipped modules, never executable plugins.
// Keep this separate from normalization so stored copies retain their exact hash.
export function assertBuiltInModules(state, contracts = registry) {
    const externalPlugin = state?.plugins && typeof state.plugins === 'object' &&
        Object.keys(state.plugins).some(pluginId => pluginId !== 'core');
    const externalModule = Array.isArray(state?.modules) && state.modules.some(module =>
        typeof module?.type === 'string' && contracts.getPluginForModule(module.type) !== 'core');
    assert(!externalPlugin && !externalModule,
        'Only built-in modules can be saved to an account. Submit tested modules through a GitHub pull request.',
        400, 'unsupported_module');
}

function boundedTree(value, depth = 0) {
    assert(depth <= 24, 'Patch nesting is too deep.');
    if (typeof value === 'number') assert(Number.isFinite(value), 'Patch numbers must be finite.');
    if (value && typeof value === 'object') {
        assert(Array.isArray(value) || Object.getPrototypeOf(value) === Object.prototype, 'Patch values must be JSON.');
        for (const [key, child] of Object.entries(value)) {
            assert(!['__proto__', 'prototype', 'constructor'].includes(key), 'Unsafe patch key.');
            boundedTree(child, depth + 1);
        }
    } else assert(['string', 'number', 'boolean'].includes(typeof value) || value === null, 'Patch values must be JSON.');
}
export function validateState(raw, contracts = registry) {
    boundedTree(raw);
    assert(Buffer.byteLength(JSON.stringify(raw)) <= LIMITS.stateBytes, 'Patch exceeds 256 KiB.', 413, 'patch_too_large');
    assert(raw && !raw.state && Array.isArray(raw.modules) && raw.modules.length <= LIMITS.modules, 'Invalid patch modules.');
    assert(Array.isArray(raw.cables) && raw.cables.length <= LIMITS.cables, 'Too many patch cables.');
    assertBuiltInModules(raw, contracts);
    const placements = new Set();
    for (const module of raw.modules) {
        assert(module && typeof module.id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(module.id), 'Invalid module instance ID.');
        assert(typeof module.type === 'string', 'Invalid module type.');
        assert(Number.isInteger(module.row) && module.row >= 1 && module.row <= LIMITS.rows, 'Invalid rack row.');
        assert(Number.isInteger(module.index) && module.index >= 0 && module.index < LIMITS.modules, 'Invalid rack position.');
        const place = `${module.row}:${module.index}`;
        assert(!placements.has(place), 'Two modules occupy the same rack position.'); placements.add(place);
        for (const [param, value] of Object.entries(raw.params?.[module.id] || {})) {
            const domain = getControlDomain(contracts.get(module.type), param);
            if (domain) assert(legalControlValue(domain, value), `Parameter ${module.id}.${param} is outside its declared control settings.`);
        }
    }
    let state;
    try { state = normalizePatch(raw, { registry: contracts }); }
    catch (error) { throw new HttpError(400, 'invalid_patch', error.message); }
    const rowHP = new Map();
    for (const module of state.modules) {
        const used = (rowHP.get(module.row) || 0) + getPanelHP(contracts.get(module.type), state.params[module.id]);
        assert(used <= MAX_HP_PER_ROW, `Rack row exceeds ${MAX_HP_PER_ROW} HP.`);
        rowHP.set(module.row, used);
    }
    assert(Object.keys(state.midiMappings).length <= 2048, 'Too many MIDI mappings.');
    for (const [key, mapping] of Object.entries(state.midiMappings)) {
        const parts = /^(\d{1,2}):(\d{1,3})$/.exec(key);
        const module = state.modules.find(item => item.id === mapping?.moduleId);
        assert(parts && Number(parts[1]) <= 15 && Number(parts[2]) <= 127 && module, 'Invalid MIDI mapping target.');
        const domain = getControlDomain(contracts.get(module.type), mapping.paramId);
        assert(domain, 'MIDI mappings must target a visible control.');
        assert(Number.isFinite(mapping.min) && Number.isFinite(mapping.max) && mapping.min <= mapping.max, 'Invalid MIDI mapping range.');
        const { min, max } = controlRange(domain);
        assert(mapping.min >= min && mapping.max <= max, 'MIDI mapping is outside its control range.');
        assert(Object.keys(mapping).every(k => ['moduleId', 'paramId', 'min', 'max'].includes(k)), 'Unsupported MIDI mapping field.');
    }
    return { state, stateHash: hash(state), stateBytes: Buffer.byteLength(JSON.stringify(state)) };
}
