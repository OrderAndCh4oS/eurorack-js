import { assertModuleParam, assertOctoConnection, validateCablePorts } from '../rack/module-contract.js';
import { controlRange, getControlDomain, inRange, legalControlValue, snapControlValue } from '../rack/control-domain.js';
import { PATCH_LIMITS } from '../patches/limits.js';
import {
    COMPACT_PATCH_URL_VERSION,
    PATCH_URL_FORMAT,
    decodeCompactPatchPayload,
    decompressPatchPayloadFromBase64Url,
    encodeCompactPatchPayload,
    encodePatchUrlPayload
} from './patch-url-codec.js';

export const PATCH_VERSION = 3;
export { COMPACT_PATCH_URL_VERSION, PATCH_URL_FORMAT };
const MAX_MIDI_MAPPINGS = 2048;
const PATCH_STATE_FIELDS = new Set(['version', 'plugins', 'modules', 'params', 'cables', 'midiMappings']);

function clone(value) {
    return JSON.parse(JSON.stringify(value || {}));
}

function restoreControlValue(definition, param, value) {
    // Older v3 panels saved ARP off as 0. The archived Ambient Pad patch
    // saved LFO Wave at 2, which the LFO interpreted as the top of its range.
    if (definition.id === 'arp' && param === 'octaves' && value === 0) return 1;
    if (definition.id === 'lfo' && param === 'waveKnob' && value === 2) return 1;
    const domain = getControlDomain(definition, param);
    if (!domain || !Number.isFinite(value) || legalControlValue(domain, value)) return value;
    // MIDI Learn previously wrote fractional CC values into discrete controls.
    const { min, max } = controlRange(domain);
    return inRange(value, min, max) ? snapControlValue(domain, value) : value;
}

function isPlainObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

function hasOnlyFiniteNumbers(value) {
    if (typeof value === 'number') return Number.isFinite(value);
    if (Array.isArray(value)) return value.every(hasOnlyFiniteNumbers);
    if (value && typeof value === 'object') return Object.values(value).every(hasOnlyFiniteNumbers);
    return true;
}

function validatePluginDependencies(plugins, modules, registry) {
    if (!registry) return;
    Object.entries(plugins).forEach(([pluginId, patchVersion]) => {
        const record = registry.getPlugin?.(pluginId);
        if (!record) throw new Error(`Patch requires missing plugin "${pluginId}"`);
        const currentVersion = record.manifest.patchVersion;
        if (patchVersion !== currentVersion) {
            throw new Error(`Patch requires ${pluginId} patch contract ${patchVersion}; installed contract is ${currentVersion}`);
        }
    });
    modules.forEach(module => {
        const pluginId = registry.getPluginForModule?.(module.type);
        if (!pluginId) throw new Error(`Patch references unregistered module type "${module.type}"`);
        if (plugins[pluginId] === undefined) {
            throw new Error(`Patch module type "${module.type}" requires undeclared plugin "${pluginId}"`);
        }
    });
}

function normalizeCables(cables, modules, registry) {
    const modulesById = new Map(modules.map(module => [module.id, module]));
    const destinations = new Set();
    return cables.map((cable, index) => {
        if (!isPlainObject(cable) || !cable.fromModule || !cable.fromPort || !cable.toModule || !cable.toPort) {
            throw new Error(`Patch cable at index ${index} must include fromModule/fromPort/toModule/toPort`);
        }
        const source = modulesById.get(cable.fromModule);
        const destination = modulesById.get(cable.toModule);
        if (!source) throw new Error(`Patch cable at index ${index} references missing source module "${cable.fromModule}"`);
        if (!destination) throw new Error(`Patch cable at index ${index} references missing destination module "${cable.toModule}"`);
        const destinationKey = `${cable.toModule}\u0000${cable.toPort}`;
        if (destinations.has(destinationKey)) throw new Error(`Patch input "${cable.toModule}.${cable.toPort}" has more than one source`);
        destinations.add(destinationKey);

        if (registry) {
            const sourceDefinition = registry.get(source.type);
            const destinationDefinition = registry.get(destination.type);
            if (!sourceDefinition) throw new Error(`Patch references unregistered module type "${source.type}"`);
            if (!destinationDefinition) throw new Error(`Patch references unregistered module type "${destination.type}"`);
            validateCablePorts(cable, sourceDefinition, destinationDefinition);
        } else {
            assertOctoConnection(cable, source.type, destination.type);
        }
        return {
            fromModule: cable.fromModule,
            fromPort: cable.fromPort,
            toModule: cable.toModule,
            toPort: cable.toPort
        };
    });
}

export function normalizePatch(rawPatchOrState, options = {}) {
    const state = rawPatchOrState?.state || rawPatchOrState;
    if (!isPlainObject(state)) {
        throw new Error('Patch state must be a supported canonical patch object');
    }
    if (state.version !== PATCH_VERSION) {
        throw new Error(`Unsupported patch state version: ${state.version ?? 'missing'}`);
    }
    const unsupportedField = Object.keys(state).find(field => !PATCH_STATE_FIELDS.has(field));
    if (unsupportedField) throw new Error(`Unsupported patch state field: ${unsupportedField}`);
    if (!Array.isArray(state.modules)) {
        throw new Error('Patch state modules must be an array');
    }
    if (state.modules.length > PATCH_LIMITS.modules) {
        throw new Error(`Patch exceeds maximum of ${PATCH_LIMITS.modules} modules`);
    }
    if (!isPlainObject(state.params)) {
        throw new Error('Patch state params must be an object');
    }
    if (!Array.isArray(state.cables)) {
        throw new Error('Patch state cables must be an array');
    }
    if (state.cables.length > PATCH_LIMITS.cables) {
        throw new Error(`Patch exceeds maximum of ${PATCH_LIMITS.cables} cables`);
    }
    if (!isPlainObject(state.midiMappings)) {
        throw new Error('Patch state midiMappings must be an object');
    }
    if (!isPlainObject(state.plugins)) {
        throw new Error('Patch state plugins must be an object');
    }
    Object.entries(state.plugins).forEach(([pluginId, patchVersion]) => {
        if (!Number.isInteger(patchVersion) || patchVersion < 1) {
            throw new Error(`Patch plugin "${pluginId}" has an invalid contract version`);
        }
    });
    validatePluginDependencies(state.plugins, state.modules, options.registry);

    const seenModuleIds = new Set();
    const modules = state.modules.map((mod, index) => {
        if (!isPlainObject(mod) || typeof mod.id !== 'string' || !mod.id || typeof mod.type !== 'string' || !mod.type || mod.instanceId !== undefined) {
            throw new Error(`Patch module at index ${index} must use v3 id/type fields`);
        }
        if (mod.row !== undefined && (!Number.isInteger(mod.row) || mod.row < 1 || mod.row > PATCH_LIMITS.rows)) {
            throw new Error(`Patch module "${mod.id}" has an invalid rack row`);
        }
        if (mod.index !== undefined && (!Number.isInteger(mod.index) || mod.index < 0 || mod.index >= PATCH_LIMITS.modules)) {
            throw new Error(`Patch module "${mod.id}" has an invalid rack position`);
        }
        if (seenModuleIds.has(mod.id)) throw new Error(`Patch has duplicate module id "${mod.id}"`);
        seenModuleIds.add(mod.id);
        if (options.registry && !options.registry.has(mod.type)) {
            throw new Error(`Patch references unregistered module type "${mod.type}"`);
        }
        return {
            id: mod.id,
            type: mod.type,
            row: mod.row,
            index: mod.index
        };
    });

    const modulesById = new Map(modules.map(module => [module.id, module]));
    const mappingEntries = Object.entries(state.midiMappings);
    if (mappingEntries.length > MAX_MIDI_MAPPINGS) {
        throw new Error(`Patch exceeds maximum of ${MAX_MIDI_MAPPINGS} MIDI mappings`);
    }
    const midiMappings = {};
    for (const [key, rawMapping] of mappingEntries) {
        if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
            throw new Error(`Patch MIDI mapping "${key}" is invalid`);
        }
        if (!isPlainObject(rawMapping) ||
            (rawMapping.moduleId !== undefined && typeof rawMapping.moduleId !== 'string') ||
            (rawMapping.paramId !== undefined && typeof rawMapping.paramId !== 'string')) {
            throw new Error(`Patch MIDI mapping "${key}" is invalid`);
        }
        if (!hasOnlyFiniteNumbers(rawMapping)) {
            throw new Error(`Patch MIDI mapping "${key}" has a non-finite range`);
        }
        const mapping = clone(rawMapping);
        if (options.registry && mapping.moduleId !== undefined && mapping.paramId !== undefined) {
            if (!modulesById.has(mapping.moduleId)) {
                throw new Error(`Patch MIDI mapping "${key}" references missing module "${mapping.moduleId}"`);
            }
        }
        // The old binary switch advertised 0..1 when learning an ARP Oct CC.
        if (modulesById.get(mapping.moduleId)?.type === 'arp' && mapping.paramId === 'octaves' &&
            mapping.min === 0 && mapping.max === 1) {
            mapping.min = 1;
            mapping.max = 2;
        }
        midiMappings[key] = mapping;
    }
    const params = Object.fromEntries(Object.entries(state.params).map(([moduleId, moduleParams]) => {
        const module = modulesById.get(moduleId);
        if (!module) throw new Error(`Patch params reference missing module "${moduleId}"`);
        if (!isPlainObject(moduleParams)) throw new Error(`Patch params for module "${moduleId}" must be an object`);
        const definition = options.registry?.get(module.type);
        if (definition) {
            const restored = {};
            for (const [param, raw] of Object.entries(moduleParams)) {
                const value = restoreControlValue(definition, param, raw);
                assertModuleParam(definition, param, value);
                restored[param] = value;
            }
            return [moduleId, clone(restored)];
        }
        Object.entries(moduleParams).forEach(([param, value]) => {
            if (!hasOnlyFiniteNumbers(value)) {
                throw new Error(`Patch parameter "${moduleId}.${param}" contains a non-finite value`);
            }
        });
        return [moduleId, clone(moduleParams)];
    }));

    return {
        version: PATCH_VERSION,
        plugins: clone(state.plugins),
        modules,
        params,
        cables: normalizeCables(state.cables, modules, options.registry),
        midiMappings
    };
}

export function createVersionedPatch(name, state, factory = false) {
    return {
        name,
        factory,
        created: new Date().toISOString(),
        state: normalizePatch(state)
    };
}

export function normalizePatchCollection(patches, options = {}) {
    const normalized = {};

    Object.entries(patches || {}).forEach(([name, patch]) => {
        normalized[name] = {
            ...patch,
            name: patch.name || name,
            state: normalizePatch(patch.state || patch, options)
        };
    });

    return normalized;
}

function createCompactPatchUrlPayload(patch, options = {}) {
    const name = patch?.name || 'Shared Patch';
    const state = normalizePatch(patch?.state || patch, options);
    return encodeCompactPatchPayload(name, state, options);
}

export async function createPatchUrlHash(patch, options = {}) {
    const payload = createCompactPatchUrlPayload(patch, options);
    return `patch=${await encodePatchUrlPayload(payload)}`;
}

function parseCompactPatchUrlPayload(payload, options = {}) {
    const { name, rawState } = decodeCompactPatchPayload(payload, PATCH_VERSION, options);
    // Decode local dependencies before loading their saved revisions. The
    // caller must strictly normalize again after preparing those plugins.
    const state = normalizePatch(rawState, options.deferPluginValidation ? { ...options, registry: null } : options);
    return { name, factory: false, state };
}

export async function parsePatchUrlHash(hash, options = {}) {
    const rawHash = (hash || '').replace(/^#/, '');
    if (!rawHash) return null;

    const params = new URLSearchParams(rawHash);
    const encoded = params.get('patch');
    if (!encoded) return null;

    if (!encoded.startsWith(`${PATCH_URL_FORMAT}.`)) {
        throw new Error('Unsupported patch URL format');
    }

    const payload = JSON.parse(await decompressPatchPayloadFromBase64Url(encoded.slice(PATCH_URL_FORMAT.length + 1)));
    return parseCompactPatchUrlPayload(payload, options);
}

export const patchUrlTestInternals = {
    createCompactPatchUrlPayload,
    encodePatchUrlPayload,
    parseCompactPatchUrlPayload
};
