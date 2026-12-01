import { getNestedValue, setNestedValue } from '../utils/nested-access.js';
import { assertModuleParam, assertOctoConnection, getPanelHP, MAX_HP_PER_ROW, validateCablePorts } from '../rack/module-contract.js';
import { switchValues } from '../rack/control-domain.js';

export function createDefaultParams(definition) {
    const params = {};
    const ui = definition.ui || {};

    (ui.knobs || []).forEach(knob => {
        params[knob.param] = knob.default;
    });

    (ui.switches || []).forEach(sw => {
        params[sw.param] = sw.default ?? switchValues(sw)[0];
    });

    (ui.buttons || []).forEach(button => {
        params[button.param] = button.default ?? 0;
    });

    (ui.actions || []).forEach(action => {
        params[action.param] = action.default ?? 0;
    });

    (ui.state || []).forEach(state => {
        params[state.param] = clone(state.default);
    });

    return params;
}

function clone(value) {
    return JSON.parse(JSON.stringify(value));
}

function createRows(rowCount) {
    const rows = {};
    for (let row = 1; row <= rowCount; row += 1) {
        rows[row] = [];
    }
    return rows;
}

function cablesMatch(cable, match) {
    if (!match) return false;
    return cable === match || (
        cable.fromModule === match.fromModule &&
        cable.fromPort === match.fromPort &&
        cable.toModule === match.toModule &&
        cable.toPort === match.toPort
    );
}

export class RackState {
    constructor({ maxHPPerRow = MAX_HP_PER_ROW, rowCount = 2, minRows = 1 } = {}) {
        this.maxHPPerRow = maxHPPerRow;
        this.defaultRowCount = Math.max(minRows, rowCount);
        this.minRows = minRows;
        this.modules = new Map();
        this.rows = createRows(this.defaultRowCount);
        this.cables = [];
        this.midiMappings = {};
        this.instanceCounters = {};
    }

    getModule(id) {
        return this.modules.get(id) || null;
    }

    getRow(row) {
        return [...(this.rows[row] || [])];
    }

    getRowNumbers() {
        return Object.keys(this.rows)
            .map(row => parseInt(row, 10))
            .filter(Number.isFinite)
            .sort((a, b) => a - b);
    }

    getRowCount() {
        return this.getRowNumbers().length;
    }

    ensureRowCount(rowCount) {
        const nextCount = Math.max(this.minRows, rowCount);
        for (let row = 1; row <= nextCount; row += 1) {
            if (!this.rows[row]) this.rows[row] = [];
        }
    }

    getRowHP(row, registry) {
        return (this.rows[row] || []).reduce((sum, id) => {
            const mod = this.modules.get(id);
            const def = mod ? registry.get(mod.type) : null;
            return sum + getPanelHP(def, mod?.params);
        }, 0);
    }

    getRowSpace(row, registry) {
        const usedHP = this.getRowHP(row, registry);
        return { row, usedHP, freeHP: this.maxHPPerRow - usedHP };
    }

    generateInstanceId(type, reservedIds = null) {
        let counter = this.instanceCounters[type] || 0;
        let id;
        do {
            counter = Number.isSafeInteger(counter + 1) ? counter + 1 : 1;
            id = `${type}_${counter}`;
        } while (this.modules.has(id) || reservedIds?.has(id));
        this.instanceCounters[type] = counter;
        return id;
    }

    reserveInstanceId(id, type) {
        const match = id.match(new RegExp(`^${type}_(\\d+)$`));
        if (match) {
            this.instanceCounters[type] = Math.max(this.instanceCounters[type] || 0, parseInt(match[1], 10));
        } else {
            this.instanceCounters[type] = Math.max(this.instanceCounters[type] || 0, 1);
        }
    }

    findFirstFittingRow(definition, registry, params) {
        const fittingRow = this.getRowNumbers().find(row =>
            this.getRowHP(row, registry) + getPanelHP(definition, params) <= this.maxHPPerRow
        );
        if (fittingRow) return fittingRow;
        return null;
    }

    addRow() {
        const rowNumbers = this.getRowNumbers();
        const row = (rowNumbers[rowNumbers.length - 1] || 0) + 1;
        this.rows[row] = [];
        return row;
    }

    removeRow(row = null) {
        const rowNumbers = this.getRowNumbers();
        if (rowNumbers.length <= this.minRows) {
            throw new Error('Cannot remove the last rack row');
        }

        const targetRow = row ?? rowNumbers[rowNumbers.length - 1];
        if (!this.rows[targetRow]) {
            throw new Error(`Invalid rack row: ${targetRow}`);
        }

        const removedModuleIds = new Set(this.rows[targetRow]);
        removedModuleIds.forEach(id => this.modules.delete(id));
        this.cables = this.cables.filter(cable =>
            !removedModuleIds.has(cable.fromModule) && !removedModuleIds.has(cable.toModule)
        );
        for (const [key, mapping] of Object.entries(this.midiMappings)) {
            if (removedModuleIds.has(mapping?.moduleId)) delete this.midiMappings[key];
        }

        const nextRows = {};
        this.getRowNumbers().forEach(currentRow => {
            if (currentRow < targetRow) {
                nextRows[currentRow] = this.rows[currentRow];
            } else if (currentRow > targetRow) {
                const nextRow = currentRow - 1;
                nextRows[nextRow] = this.rows[currentRow];
                nextRows[nextRow].forEach(id => {
                    const mod = this.modules.get(id);
                    if (mod) mod.row = nextRow;
                });
            }
        });

        this.rows = nextRows;
        return { row: targetRow, removedModuleIds: [...removedModuleIds] };
    }

    addModule(type, registry, {
        row = null,
        index = null,
        id = null,
        params = null,
        useInsertionDefaults = false,
        releaseTransientActions = false
    } = {}) {
        const definition = registry.get(type);
        if (!definition) {
            throw new Error(`Module type "${type}" not found`);
        }
        if (params && (typeof params !== 'object' || Array.isArray(params))) {
            throw new Error(`Module "${type}" params must be an object`);
        }
        Object.entries(params || {}).forEach(([param, value]) => assertModuleParam(definition, param, value));

        const insertionDefaults = useInsertionDefaults && definition.insertionDefaults;
        const moduleParams = {
            ...createDefaultParams(definition),
            ...(insertionDefaults ? clone(insertionDefaults) : {}),
            ...params
        };
        const targetRow = row || this.findFirstFittingRow(definition, registry, moduleParams);
        if (!targetRow) {
            throw new Error(`No rack row has enough room for "${definition.name || type}". Add a row or remove a module.`);
        }
        if (!this.rows[targetRow]) {
            throw new Error(`Invalid rack row: ${targetRow}`);
        }

        if (this.getRowHP(targetRow, registry) + getPanelHP(definition, moduleParams) > this.maxHPPerRow) {
            throw new Error(`Module "${type}" does not fit in row ${targetRow}`);
        }

        const moduleId = id || this.generateInstanceId(type);
        if (this.modules.has(moduleId)) {
            throw new Error(`Module instance "${moduleId}" already exists`);
        }

        if (id) {
            this.reserveInstanceId(id, type);
        }

        const rowModules = this.rows[targetRow];
        const insertIndex = index === null || index === undefined
            ? rowModules.length
            : Math.max(0, Math.min(index, rowModules.length));

        if (releaseTransientActions) {
            (definition.ui?.actions || []).forEach(action => {
                if (action.mode === 'trigger' || action.mode === 'momentary') {
                    moduleParams[action.param] = action.default ?? 0;
                }
            });
        }

        const moduleState = {
            id: moduleId,
            type,
            row: targetRow,
            params: moduleParams
        };

        this.modules.set(moduleId, moduleState);
        rowModules.splice(insertIndex, 0, moduleId);
        return moduleState;
    }

    removeModule(id) {
        const mod = this.modules.get(id);
        if (!mod) return null;

        this.rows[mod.row] = this.rows[mod.row].filter(moduleId => moduleId !== id);
        this.modules.delete(id);
        this.cables = this.cables.filter(cable => cable.fromModule !== id && cable.toModule !== id);
        for (const [key, mapping] of Object.entries(this.midiMappings)) {
            if (mapping?.moduleId === id) delete this.midiMappings[key];
        }
        return mod;
    }

    moveModule(id, registry, { row, index = null }) {
        const mod = this.modules.get(id);
        if (!mod) {
            throw new Error(`Module instance "${id}" not found`);
        }

        const targetRow = row || mod.row;
        if (!this.rows[targetRow]) {
            throw new Error(`Invalid rack row: ${targetRow}`);
        }

        const definition = registry.get(mod.type);
        const currentRow = mod.row;
        if (targetRow !== currentRow && this.getRowHP(targetRow, registry) + getPanelHP(definition, mod.params) > this.maxHPPerRow) {
            throw new Error(`Module "${id}" does not fit in row ${targetRow}`);
        }
        this.rows[currentRow] = this.rows[currentRow].filter(moduleId => moduleId !== id);
        const rowModules = this.rows[targetRow];
        const insertIndex = index == null ? rowModules.length : Math.max(0, Math.min(index, rowModules.length));
        mod.row = targetRow;
        rowModules.splice(insertIndex, 0, id);
        return mod;
    }

    setParam(moduleId, paramPath, value) {
        const mod = this.modules.get(moduleId);
        if (!mod) return false;
        setNestedValue(mod.params, paramPath, value);
        return true;
    }

    getParam(moduleId, paramPath) {
        const mod = this.modules.get(moduleId);
        return mod ? getNestedValue(mod.params, paramPath) : undefined;
    }

    hasInputConnection(toModule, toPort, { except = null } = {}) {
        return this.cables.some(cable => (
            cable.toModule === toModule &&
            cable.toPort === toPort &&
            !cablesMatch(cable, except)
        ));
    }

    validateConnection(connection, registry = null) {
        const source = this.modules.get(connection.fromModule);
        const destination = this.modules.get(connection.toModule);
        if (!source || !destination) return false;
        if (registry) {
            validateCablePorts(connection, registry.get(source.type), registry.get(destination.type));
        } else {
            assertOctoConnection(connection, source.type, destination.type);
        }
        return true;
    }

    connect(connection, { registry = null } = {}) {
        if (!this.validateConnection(connection, registry)) return null;
        const { fromModule, fromPort, toModule, toPort } = connection;

        if (this.hasInputConnection(toModule, toPort)) return null;

        const cable = { fromModule, fromPort, toModule, toPort };
        this.cables.push(cable);
        return cable;
    }

    moveCable(match, connection, { registry = null } = {}) {
        const index = this.cables.findIndex(cable => cablesMatch(cable, match));
        if (index < 0 || !this.validateConnection(connection, registry)) return null;
        if (this.hasInputConnection(connection.toModule, connection.toPort, { except: match })) return null;

        const cable = {
            fromModule: connection.fromModule,
            fromPort: connection.fromPort,
            toModule: connection.toModule,
            toPort: connection.toPort
        };
        this.cables[index] = cable;
        return cable;
    }

    removeCable(match) {
        const before = this.cables.length;
        this.cables = this.cables.filter(cable => !cablesMatch(cable, match));
        return before !== this.cables.length;
    }

    clearCables() {
        this.cables = [];
    }

    clear({ rowCount = this.defaultRowCount } = {}) {
        this.modules.clear();
        this.rows = createRows(Math.max(this.minRows, rowCount));
        this.cables = [];
        this.midiMappings = {};
        this.instanceCounters = {};
    }

    loadPatch(patchState, registry) {
        const maxPatchRow = (patchState.modules || []).reduce((maxRow, mod) => {
            const row = Number.isInteger(mod.row) ? mod.row : 1;
            return Math.max(maxRow, row);
        }, this.defaultRowCount);
        this.clear({ rowCount: maxPatchRow });

        const orderedModules = (patchState.modules || [])
            .map((mod, position) => ({ mod, position }))
            .sort((a, b) => (a.mod.row ?? 1) - (b.mod.row ?? 1)
                || (a.mod.index ?? a.position) - (b.mod.index ?? b.position)
                || a.position - b.position);

        orderedModules.forEach(({ mod, position }) => {
            this.addModule(mod.type, registry, {
                id: mod.id,
                row: mod.row,
                index: mod.index ?? position,
                params: patchState.params?.[mod.id] || {},
                releaseTransientActions: true
            });
        });

        this.cables = (patchState.cables || []).filter(cable =>
            this.modules.has(cable.fromModule) && this.modules.has(cable.toModule)
        ).map(cable => ({ ...cable }));

        this.midiMappings = { ...(patchState.midiMappings || {}) };
    }

    serializePatch(registry = null, selection = null) {
        const modules = [];
        const paramEntries = [];
        this.getRowNumbers().forEach(row => {
            this.rows[row].forEach((id, index) => {
                if (selection && !selection.has(id)) return;
                const mod = this.modules.get(id);
                if (mod) {
                    modules.push({ id, type: mod.type, row, index });
                    paramEntries.push([id, clone(mod.params)]);
                }
            });
        });
        const cables = selection
            ? this.cables.filter(cable => selection.has(cable.fromModule) && selection.has(cable.toModule))
            : this.cables;
        const moduleTypes = modules.map(module => module.type);
        return {
            version: 3,
            plugins: registry?.getPatchDependencies?.(moduleTypes) || { core: 1 },
            modules,
            params: Object.fromEntries(paramEntries),
            cables: cables.map(cable => ({ ...cable })),
            midiMappings: selection ? {} : { ...this.midiMappings }
        };
    }
}
