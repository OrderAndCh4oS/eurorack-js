import { createDefaultParams } from './rack-state.js';
import { assertModuleParam, assertOctoConnection, validateCablePorts } from '../rack/module-contract.js';
import { controlRange, getControlDomain, inRange, legalControlValue, snapControlValue } from '../rack/control-domain.js';
import { PATCH_URL_V2_CORE_TOKENS } from './patch-url-tokens.js';
import { PATCH_LIMITS } from '../patches/limits.js';

export const PATCH_VERSION = 3;
export const COMPACT_PATCH_URL_VERSION = 2;
export const PATCH_URL_FORMAT = 'gz1';
const PATCH_COMPRESSION_FORMAT = 'gzip';
const MAX_DECOMPRESSED_PATCH_BYTES = 1024 * 1024;
const MAX_COMPACT_LOCAL_TOKENS = 65536;
const MAX_COMPACT_VALUE_DEPTH = 24;
const MAX_MIDI_MAPPINGS = 2048;
const URL_NUMBER_DECIMALS = 3;
const PATCH_STATE_FIELDS = new Set(['version', 'plugins', 'modules', 'params', 'cables', 'midiMappings']);
const LOCAL_REVISION_PLUGIN_ID = /^local-[0-7][0-9a-hjkmnp-tv-z]{25}$/;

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

function encodeUtf8(value) {
    if (typeof TextEncoder !== 'undefined') {
        return new TextEncoder().encode(value);
    }
    return Buffer.from(value, 'utf8');
}

function decodeUtf8(bytes) {
    if (typeof TextDecoder !== 'undefined') {
        return new TextDecoder().decode(bytes);
    }
    return Buffer.from(bytes).toString('utf8');
}

function bytesToBase64(bytes) {
    if (typeof Buffer !== 'undefined') {
        return Buffer.from(bytes).toString('base64');
    }

    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
        binary += String.fromCharCode(...bytes.slice(i, i + chunkSize));
    }
    return btoa(binary);
}

function encodeBytesBase64Url(bytes) {
    return bytesToBase64(bytes)
        .replaceAll('+', '-')
        .replaceAll('/', '_')
        .replace(/=+$/g, '');
}

function base64ToBytes(base64) {
    if (typeof Buffer !== 'undefined') {
        return new Uint8Array(Buffer.from(base64, 'base64'));
    }

    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
}

function decodeBytesBase64Url(value) {
    if (typeof value !== 'string' || !value || !/^[A-Za-z0-9_-]+$/.test(value)) {
        throw new Error('Invalid base64url payload');
    }
    const base64 = value
        .replaceAll('-', '+')
        .replaceAll('_', '/')
        .padEnd(Math.ceil(value.length / 4) * 4, '=');
    return base64ToBytes(base64);
}

function assertCompressionStreams() {
    if (typeof CompressionStream !== 'function' || typeof DecompressionStream !== 'function') {
        throw new Error('Shared patch links require a browser with gzip CompressionStream support');
    }
}

async function streamToArrayBuffer(stream, maxBytes = MAX_DECOMPRESSED_PATCH_BYTES) {
    if (!stream || typeof stream.getReader !== 'function') {
        const buffer = await new Response(stream).arrayBuffer();
        if (buffer.byteLength > maxBytes) throw new Error('Shared patch link payload is too large.');
        return buffer;
    }
    const reader = stream.getReader();
    const chunks = [];
    let total = 0;
    try {
        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            total += value.byteLength;
            if (total > maxBytes) {
                await reader.cancel().catch(() => {});
                throw new Error('Shared patch link payload is too large.');
            }
            chunks.push(value);
        }
    } catch (error) {
        await reader.cancel().catch(() => {});
        throw error;
    } finally {
        reader.releaseLock();
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return merged.buffer;
}

async function compressPatchPayloadToBase64Url(value) {
    assertCompressionStreams();
    let stream;
    try {
        stream = new Response(encodeUtf8(value)).body.pipeThrough(new CompressionStream(PATCH_COMPRESSION_FORMAT));
    } catch (error) {
        throw new Error(`gzip compression is not supported: ${error.message}`, { cause: error });
    }
    return encodeBytesBase64Url(new Uint8Array(await streamToArrayBuffer(stream, MAX_DECOMPRESSED_PATCH_BYTES)));
}

async function decompressPatchPayloadFromBase64Url(value) {
    assertCompressionStreams();
    let bytes;
    try {
        bytes = decodeBytesBase64Url(value);
    } catch (error) {
        throw new Error('This patch link is damaged or incomplete.', { cause: error });
    }
    let stream;
    try {
        stream = new Response(bytes).body.pipeThrough(new DecompressionStream(PATCH_COMPRESSION_FORMAT));
    } catch (error) {
        throw new Error(`gzip decompression is not supported: ${error.message}`, { cause: error });
    }
    return decodeUtf8(new Uint8Array(await streamToArrayBuffer(stream, MAX_DECOMPRESSED_PATCH_BYTES)));
}

function roundUrlNumber(value) {
    if (!Number.isFinite(value)) return value;
    const rounded = Number(value.toFixed(URL_NUMBER_DECIMALS));
    return Object.is(rounded, -0) ? 0 : rounded;
}

function createStringTable() {
    const strings = [];
    const indexes = new Map();

    return {
        strings,
        ref(value) {
            const text = String(value ?? '');
            if (!indexes.has(text)) {
                indexes.set(text, strings.length);
                strings.push(text);
            }
            return indexes.get(text);
        }
    };
}

function createTokenTable(moduleDefinitions = []) {
    const tokens = [];
    const indexes = new Map();

    function add(value) {
        const text = String(value ?? '');
        if (indexes.has(text)) return indexes.get(text);
        indexes.set(text, tokens.length);
        tokens.push(text);
        return indexes.get(text);
    }

    PATCH_URL_V2_CORE_TOKENS.forEach(add);
    moduleDefinitions.forEach(definition => {
        add(definition.id);
        const ui = definition.ui || {};
        (ui.knobs || []).forEach(knob => add(knob.param));
        (ui.switches || []).forEach(sw => add(sw.param));
        (ui.buttons || []).forEach(button => add(button.param));
        (ui.actions || []).forEach(action => add(action.param));
        (ui.inputs || []).forEach(input => add(input.port));
        (ui.outputs || []).forEach(output => add(output.port));
    });

    return { tokens, indexes };
}

function getModuleDefinitions({ moduleDefinitions = null, registry = null } = {}) {
    if (Array.isArray(moduleDefinitions)) return moduleDefinitions;
    if (typeof registry?.getAllDefinitions === 'function') return registry.getAllDefinitions();
    return [];
}

function createReferenceTables(options = {}) {
    const definitions = getModuleDefinitions(options);
    const extensionDefinitions = typeof options.registry?.getPluginForModule === 'function'
        ? definitions.filter(definition => {
            const pluginId = options.registry.getPluginForModule(definition.id);
            // Browser-local revisions are not installed until a patch is opened
            // after reload. Encode their types/ports/params in the URL's own
            // string table, without changing legacy trusted-plugin token indexes.
            return pluginId !== 'core' && !LOCAL_REVISION_PLUGIN_ID.test(pluginId);
        })
        : [];
    const staticTable = createTokenTable(extensionDefinitions);
    const localTable = createStringTable();

    return {
        staticTokens: staticTable.tokens,
        localTokens: localTable.strings,
        ref(value) {
            const text = String(value ?? '');
            if (staticTable.indexes.has(text)) return staticTable.indexes.get(text);
            return -(localTable.ref(text) + 1);
        },
        resolve(ref) {
            if (!Number.isInteger(ref)) throw new Error('Shared patch link has an invalid token reference');
            if (ref >= 0) {
                if (ref >= staticTable.tokens.length) throw new Error('Shared patch link references an unknown token');
                return staticTable.tokens[ref];
            }
            const localIndex = -ref - 1;
            if (localIndex >= localTable.strings.length) throw new Error('Shared patch link references an unknown local token');
            return localTable.strings[localIndex];
        }
    };
}

function isCanonicalInstanceId(id, type, count) {
    return id === `${type}_${count}`;
}

function roundUrlNumberValue(value) {
    if (typeof value === 'number') return roundUrlNumber(value);
    if (Array.isArray(value)) return value.map(roundUrlNumberValue);
    if (value && typeof value === 'object') {
        return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, roundUrlNumberValue(item)]));
    }
    return value;
}

function getDefaultParamsForModule(type, definitionsById) {
    const definition = definitionsById.get(type);
    return definition ? createDefaultParams(definition) : {};
}

function createDefinitionsById(options = {}) {
    return new Map(getModuleDefinitions(options).map(definition => [definition.id, definition]));
}

function valuesEqualForUrl(value, defaultValue) {
    return JSON.stringify(roundUrlNumberValue(value)) === JSON.stringify(roundUrlNumberValue(defaultValue));
}

function encodeCompactValue(value, ref) {
    if (typeof value === 'number') return roundUrlNumber(value);
    if (typeof value === 'string') return [0, ref(value)];
    if (Array.isArray(value)) return [1, value.map(item => encodeCompactValue(item, ref))];
    if (value && typeof value === 'object') {
        return [2, Object.entries(value).map(([key, item]) => [ref(key), encodeCompactValue(item, ref)])];
    }
    return value;
}

function decodeCompactValue(value, resolve, depth = 0) {
    if (depth > MAX_COMPACT_VALUE_DEPTH) throw new Error('Shared patch link nesting is too deep');
    if (!Array.isArray(value)) return value;

    const [type, payload] = value;
    if (type === 0) return resolve(payload);
    if (type === 1) {
        if (!Array.isArray(payload)) throw new Error('Shared patch link array payload is invalid');
        return payload.map(item => decodeCompactValue(item, resolve, depth + 1));
    }
    if (type === 2) {
        if (!Array.isArray(payload)) throw new Error('Shared patch link object payload is invalid');
        return Object.fromEntries(payload.map(entry => {
            if (!Array.isArray(entry) || entry.length < 2) throw new Error('Shared patch link object entry is invalid');
            return [resolve(entry[0]), decodeCompactValue(entry[1], resolve, depth + 1)];
        }));
    }

    return value.map(item => decodeCompactValue(item, resolve, depth + 1));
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
    const rawState = rawPatchOrState?.state || rawPatchOrState;
    const state = rawState;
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
    const references = createReferenceTables(options);
    const definitionsById = createDefinitionsById(options);
    const moduleIndexById = new Map(state.modules.map((mod, index) => [mod.id, index]));
    const typeCounts = Object.create(null);
    const modules = state.modules.map((mod, position) => {
        typeCounts[mod.type] = (typeCounts[mod.type] || 0) + 1;
        const row = mod.row || 1;
        const index = mod.index ?? position;
        const isCanonical = isCanonicalInstanceId(mod.id, mod.type, typeCounts[mod.type]);
        const tuple = [references.ref(mod.type)];
        if (row !== 1 || index !== position || !isCanonical) {
            tuple.push(row, index);
        }
        if (!isCanonical) {
            tuple.push(references.ref(mod.id));
        }
        return tuple;
    });
    const params = Object.entries(state.params || {})
        .filter(([, moduleParams]) => Object.keys(moduleParams || {}).length > 0)
        .map(([moduleId, moduleParams]) => {
            const mod = state.modules[moduleIndexById.get(moduleId)];
            const defaults = getDefaultParamsForModule(mod?.type, definitionsById);
            const entries = Object.entries(moduleParams)
                .filter(([param, value]) => !valuesEqualForUrl(value, defaults[param]))
                .map(([param, value]) => [
                    references.ref(param),
                    encodeCompactValue(value, references.ref)
                ]);
            return [moduleIndexById.get(moduleId), entries];
        })
        .filter(([moduleIndex, entries]) => Number.isInteger(moduleIndex) && entries.length > 0);
    const cables = (state.cables || []).map(cable => [
        moduleIndexById.get(cable.fromModule),
        references.ref(cable.fromPort),
        moduleIndexById.get(cable.toModule),
        references.ref(cable.toPort)
    ]).filter(cable => Number.isInteger(cable[0]) && Number.isInteger(cable[2]));
    const midiMappings = Object.entries(state.midiMappings || {}).map(([key, value]) => {
        if (value?.moduleId && value?.paramId && moduleIndexById.has(value.moduleId)) {
            const extras = Object.entries(value)
                .filter(([extraKey]) => extraKey !== 'moduleId' && extraKey !== 'paramId');
            if (extras.length === 0) {
                return [references.ref(key), moduleIndexById.get(value.moduleId), references.ref(value.paramId)];
            }
        }
        return [
            references.ref(key),
            encodeCompactValue(value, references.ref)
        ];
    });
    const pluginDependencies = Object.entries(state.plugins).map(([pluginId, version]) => [
        references.ref(pluginId),
        version
    ]);
    const payload = [
        COMPACT_PATCH_URL_VERSION,
        references.localTokens,
        [references.ref(name), modules, params, cables, midiMappings, pluginDependencies]
    ];

    return payload;
}

async function encodePatchUrlPayload(payload) {
    return `${PATCH_URL_FORMAT}.${await compressPatchPayloadToBase64Url(JSON.stringify(payload))}`;
}

export async function createPatchUrlHash(patch, options = {}) {
    const payload = createCompactPatchUrlPayload(patch, options);
    return `patch=${await encodePatchUrlPayload(payload)}`;
}

function parseCompactPatchUrlPayload(payload, options = {}) {
    const { moduleOrder = [] } = options;
    if (!Array.isArray(payload) || payload[0] !== COMPACT_PATCH_URL_VERSION) {
        throw new Error('Unsupported compact patch URL payload');
    }

    const [, localTokens = [], body = []] = payload;
    if (!Array.isArray(localTokens) || localTokens.length > MAX_COMPACT_LOCAL_TOKENS || !Array.isArray(body)) {
        throw new Error('Unsupported compact patch URL payload');
    }
    const references = createReferenceTables(options);
    references.localTokens.length = 0;
    for (const token of localTokens) {
        if (typeof token !== 'string') throw new Error('Shared patch link token table is invalid');
        references.localTokens.push(token);
    }
    const [nameRef, modules = [], params = [], cables = [], midiMappings = [], pluginDependencies = []] = body;
    if (!Array.isArray(modules) || !Array.isArray(params) || !Array.isArray(cables) ||
        !Array.isArray(midiMappings) || !Array.isArray(pluginDependencies)) {
        throw new Error('Unsupported compact patch URL payload');
    }
    const typeCounts = Object.create(null);
    const reconstructedModules = modules.map((mod, position) => {
        if (!Array.isArray(mod) || mod.length < 1) throw new Error('Shared patch link has an invalid module entry');
        const type = references.resolve(mod[0]);
        typeCounts[type] = (typeCounts[type] || 0) + 1;
        const hasLayout = mod.length >= 3;
        const idRef = mod.length >= 4 ? mod[3] : null;
        return {
            id: idRef === null ? `${type}_${typeCounts[type]}` : references.resolve(idRef),
            type,
            row: hasLayout ? mod[1] : 1,
            index: hasLayout ? mod[2] : position
        };
    });

    const resolveModuleId = (moduleRef, kind) => {
        const mod = Number.isInteger(moduleRef) ? reconstructedModules[moduleRef] : null;
        if (!mod) throw new Error(`Shared patch link ${kind} references an unknown module`);
        return mod.id;
    };

    return {
        name: (references.resolve(nameRef) || 'Shared Patch').trim() || 'Shared Patch',
        factory: false,
        state: normalizePatch({
            version: PATCH_VERSION,
            plugins: Object.fromEntries(pluginDependencies.map(dep => {
                if (!Array.isArray(dep) || dep.length < 2) throw new Error('Shared patch link has an invalid plugin entry');
                return [references.resolve(dep[0]), dep[1]];
            })),
            modules: reconstructedModules,
            params: Object.fromEntries(params.map(entry => {
                if (!Array.isArray(entry) || !Array.isArray(entry[1])) throw new Error('Shared patch link has an invalid parameter entry');
                return [
                    resolveModuleId(entry[0], 'parameter'),
                    Object.fromEntries(entry[1].map(pair => {
                        if (!Array.isArray(pair) || pair.length < 2) throw new Error('Shared patch link has an invalid parameter pair');
                        return [references.resolve(pair[0]), decodeCompactValue(pair[1], references.resolve)];
                    }))
                ];
            })),
            cables: cables.map(cable => {
                if (!Array.isArray(cable) || cable.length < 4) throw new Error('Shared patch link has an invalid cable entry');
                return {
                    fromModule: resolveModuleId(cable[0], 'cable source'),
                    fromPort: references.resolve(cable[1]),
                    toModule: resolveModuleId(cable[2], 'cable destination'),
                    toPort: references.resolve(cable[3])
                };
            }),
            midiMappings: Object.fromEntries(midiMappings.map(mapping => {
                if (!Array.isArray(mapping) || mapping.length < 2) throw new Error('Shared patch link has an invalid MIDI mapping');
                const key = references.resolve(mapping[0]);
                if (mapping.length === 3) {
                    return [key, {
                        moduleId: resolveModuleId(mapping[1], 'MIDI mapping'),
                        paramId: references.resolve(mapping[2])
                    }];
                }
                return [
                    key,
                    decodeCompactValue(mapping[1], references.resolve)
                ];
            })),
        // Decode local dependencies before loading their saved revisions. The
        // caller must strictly normalize again after preparing those plugins.
        }, options.deferPluginValidation ? { ...options, registry: null } : options)
    };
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
