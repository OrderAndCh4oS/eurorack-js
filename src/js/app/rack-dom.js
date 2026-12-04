import { CATEGORY_LABELS, CATEGORY_ORDER, pluginRegistry } from '../index.js';
import { cleanupRenderedModule, renderModule as renderModulePanel, syncParamToModuleUI } from '../ui/renderer.js';
import { openSpacerPicker } from '../ui/spacer-picker.js';
import { getModuleColorToken } from '../utils/color.js';

export function getRowNumberFromElement(rowEl) {
    const row = parseInt(rowEl?.dataset?.row || rowEl?.id?.match(/^rack-row-(\d+)$/)?.[1], 10);
    return Number.isFinite(row) ? row : null;
}

export function getRackRowElements(app) {
    const rows = {};
    const containerRows = app.rackContainer
        ? [...app.rackContainer.querySelectorAll('[id^="rack-row-"]')]
        : [];
    const elements = containerRows.length
        ? containerRows
        : [...app.document.querySelectorAll('[id^="rack-row-"]')];

    elements.forEach(rowEl => {
        const row = app.getRowNumberFromElement(rowEl);
        if (!row) return;
        rowEl.classList.add('rack', 'rack-row');
        rowEl.dataset.row = row;
        rows[row] = rowEl;
    });

    return rows;
}

export function createRackRowElement(app, row) {
    const rowEl = app.document.createElement('div');
    rowEl.className = 'rack rack-row';
    rowEl.id = `rack-row-${row}`;
    rowEl.dataset.row = row;
    rowEl.setAttribute('aria-label', `Rack row ${row}`);
    return rowEl;
}

export function syncRowElements(app) {
    if (!app.rackContainer) {
        app.rows = app.getRackRowElements();
        return;
    }

    const wantedRows = new Set(app.state.getRowNumbers());
    [...app.rackContainer.querySelectorAll('[id^="rack-row-"]')].forEach(rowEl => {
        const row = app.getRowNumberFromElement(rowEl);
        if (row && !wantedRows.has(row)) rowEl.remove();
    });

    const parent = app.document.getElementById('rackPanels') || app.rackContainer;
    const footer = parent === app.rackContainer ? parent.querySelector('.rack-bottom-bar, .cable-hints, .app-footer') : null;
    app.state.getRowNumbers().forEach(row => {
        let rowEl = app.rackContainer.querySelector(`#rack-row-${row}`);
        if (!rowEl) {
            rowEl = app.document.getElementById(`rack-row-${row}`) || app.createRackRowElement(row);
        }
        rowEl.classList.add('rack', 'rack-row');
        rowEl.dataset.row = row;
        if (rowEl.parentNode !== parent) {
            parent.insertBefore(rowEl, footer);
        }
    });

    app.rows = app.getRackRowElements();
}

export function populateSidebar(app) {
    const sidebar = app.document.getElementById('sidebar');
    sidebar.innerHTML = '';

    const grouped = {};
    CATEGORY_ORDER.forEach(category => { grouped[category] = []; });

    pluginRegistry.getAllDefinitions().forEach(def => {
        const category = CATEGORY_ORDER.includes(def.category) ? def.category : 'other';
        grouped[category].push(def);
    });

    CATEGORY_ORDER.forEach(category => {
        const defs = grouped[category];
        if (!defs?.length) return;

        const heading = app.document.createElement('div');
        heading.className = 'sidebar-category';
        heading.textContent = CATEGORY_LABELS[category] || category;
        sidebar.appendChild(heading);

        defs.forEach(def => {
            const item = app.document.createElement('button');
            item.type = 'button';
            const colorToken = getModuleColorToken(def.color);
            item.className = ['sidebar-module', colorToken].filter(Boolean).join(' ');
            item.dataset.moduleType = def.id;
            const swatch = app.document.createElement('span');
            swatch.className = 'sidebar-module-color';
            swatch.setAttribute('aria-hidden', 'true');
            const name = app.document.createElement('span');
            name.className = 'sidebar-module-name';
            name.textContent = def.name;
            const hp = app.document.createElement('span');
            hp.className = 'sidebar-module-hp';
            hp.textContent = `${def.role === 'spacer' ? '1–' + app.state.maxHPPerRow : def.hp}hp`;
            item.append(swatch, name, hp);
            item.addEventListener('click', () => def.role === 'spacer' ? openSpacerPicker(app) : app.addModule(def.id));
            sidebar.appendChild(item);
        });
    });
}

export function markEmptyRows(app) {
    app.syncRowElements();
    app.state.getRowNumbers().forEach(row => {
        app.rows[row]?.classList.toggle('empty', app.state.getRow(row).length === 0);
    });
    app.player?.fit();
    app.updateTransport();
    app.connectMidiIfNeeded();
}

export function addRackRow(app) {
    const row = app.state.addRow();
    app.markEmptyRows();
    app.renderAllCables();
    return row;
}

export function removeRackRow(app, row = null) {
    const rowNumbers = app.state.getRowNumbers();
    const targetRow = row ?? rowNumbers[rowNumbers.length - 1];
    if (!targetRow) return false;

    const moduleCount = app.state.getRow(targetRow).length;
    if (moduleCount > 0) {
        const ok = app.document.defaultView?.confirm?.(
            `Remove rack row ${targetRow} and ${moduleCount} module${moduleCount === 1 ? '' : 's'}?`
        ) ?? true;
        if (!ok) return false;
    }

    try {
        app.host.removeRow(targetRow);
    } catch (error) {
        console.warn('Could not remove rack row', { targetRow, name: error?.name || 'Error', message: error?.message });
        return false;
    }

    app.engine = app.host.engine;
    app.rerenderRack();
    app.patchLibrary?.updateActiveLabel();
    return true;
}

export function addModule(app, type, options = {}) {
    const { throwOnError = false, ...hostOptions } = options;
    let moduleState;
    try {
        moduleState = app.host.addModule(type, hostOptions);
    } catch (error) {
        console.warn('Could not add module', { type, name: error?.name || 'Error', message: error?.message });
        if (throwOnError) throw error;
        app.patchLibrary?.notice?.(error.message || 'Could not add this module to the rack.');
        return null;
    }

    try {
        app.renderModule(moduleState.id);
    } catch (error) {
        console.warn('Could not render module', { type, id: moduleState.id, name: error?.name || 'Error', message: error?.message });
        cleanupRenderedModule(moduleState.element);
        moduleState.element?.remove();
        app.host.removeModule(moduleState.id);
        if (throwOnError) throw error;
        app.patchLibrary?.notice?.(error.message || 'Could not render this module on the rack.');
        return null;
    }
    app.markEmptyRows();
    app.engine = app.host.engine;
    if (type === 'spacer') app.renderAllCables();
    return moduleState.id;
}

export async function pasteModules(app, fragment, destination) {
    await app.localModuleRuntime.preparePatch(fragment);
    let mounting = false;
    const mountPanels = ({ modules, cables }) => {
        mounting = true;
        app.markEmptyRows();
        for (const module of modules) {
            if (!module.element?.isConnected) app.renderModule(module.id);
        }
        app.renderStateCables(cables);
        app.renderAllCables();
    };
    try {
        const { modules } = await app.host.pasteModules(fragment, { ...destination, onApplied: mountPanels });
        if (modules.length) app.patchLibrary?.updateActiveLabel();
        return modules;
    } catch (error) {
        if (mounting) app.rerenderRack();
        throw error;
    }
}

export function mountModulePanel(app, id) {
    const moduleState = app.state.getModule(id);
    const definition = pluginRegistry.get(moduleState.type);
    const dsp = app.getDSP(id);
    const element = renderModulePanel(definition, id, {
        dsp,
        getModule: () => app.state.getModule(id),
        onRuntimeCommand: (command, transfer) => app.host.applyRuntimeCommand(id, command, transfer, moduleState),
        onParamChange: (moduleId, param, value) => {
            // A retiring panel may release a held control after the rack has loaded a different instance.
            if (app.state.getModule(moduleId) === moduleState) app.setParam(moduleId, param, value);
        }
    });

    element.dataset.instanceId = id;
    element.dataset.row = moduleState.row;
    const label = element.querySelector('.module-label');
    label.tabIndex = 0;
    label.setAttribute('role', 'button');
    label.setAttribute('aria-label', `Select ${definition.name}`);
    label.setAttribute('aria-pressed', 'false');
    if (definition.role === 'spacer') {
        label.setAttribute('aria-keyshortcuts', 'Shift+F10');
        const edit = event => {
            if (app.inPlayerView) return;
            event.preventDefault();
            if (event.type === 'contextmenu') label.focus({ preventScroll: true });
            openSpacerPicker(app, moduleState);
        };
        element.addEventListener('contextmenu', edit);
        element.addEventListener('keydown', event => {
            if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) edit(event);
        });
        element.querySelector('.spacer-legend').addEventListener('click', edit);
    }

    const removeBtn = app.document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'remove-btn';
    removeBtn.textContent = 'x';
    removeBtn.setAttribute('aria-label', `Remove ${definition.name}`);
    removeBtn.addEventListener('click', event => {
        event.stopPropagation();
        app.removeModule(id);
    });
    element.appendChild(removeBtn);
    element.addEventListener('mousedown', event => app.handleModuleMouseDown(event));

    moduleState.element = element;
    if (!app.rows[moduleState.row]) app.syncRowElements();
    const rowEl = app.rows[moduleState.row];
    if (!rowEl) return;
    const rowIds = app.state.getRow(moduleState.row);
    const position = rowIds.indexOf(id);
    const beforeId = rowIds.slice(position + 1).find(next => app.state.getModule(next)?.element?.parentNode === rowEl);
    const beforeEl = app.state.getModule(beforeId)?.element ?? null;
    rowEl.insertBefore(element, beforeEl);
    app.applyParamsToDOM(id);
}

export function rerenderRack(app) {
    app.cancelCableDrag();
    app.cancelModuleDrag();
    app.selection.clear();
    app.clearVisualCables();
    Object.values(app.rows).forEach(row => {
        row.querySelectorAll('.module:not(.drop-indicator)').forEach(el => {
            cleanupRenderedModule(el);
            el.remove();
        });
    });

    app.syncRowElements();
    app.state.getRowNumbers().forEach(row => {
        app.state.getRow(row).forEach(id => app.renderModule(id));
    });

    app.markEmptyRows();
    app.renderStateCables();
    app.updateMidiMappedIndicators();
    app.engine = app.host.engine;
    app.rackDebugger?.scheduleRefresh();
}

export function removeModule(app, id) {
    const mod = app.state.getModule(id);
    if (!mod) return;

    if (id === app.draggedModule || app.pendingModuleDrag?.element === mod.element) app.cancelModuleDrag();
    app.selection.remove(id);
    const hadMidiMapping = Object.values(app.state.midiMappings || {}).some(mapping => mapping?.moduleId === id);
    if (app.midiManager?.learningModuleId === id) {
        app.midiManager.cancelLearning();
        app.document.querySelectorAll('.midi-learning').forEach(control => control.classList.remove('midi-learning'));
    }
    cleanupRenderedModule(mod.element);
    mod.element?.remove();
    app.host.removeModule(id);
    app.updateMidiMappedIndicators();
    if (hadMidiMapping) app.host.emit({ type: 'midi-mappings-changed' });
    app.visualCables
        .filter(cable => cable.fromModule === id || cable.toModule === id)
        .forEach(cable => cable.pathEl?.remove());
    app.visualCables = app.visualCables.filter(cable => cable.fromModule !== id && cable.toModule !== id);
    app.markConnectedJacks();
    app.markEmptyRows();
    app.engine = app.host.engine;
    app.renderAllCables();
}

export function applyParamsToDOM(app, moduleId) {
    const module = app.state.getModule(moduleId);
    Object.entries(module?.params || {}).forEach(([param, value]) => {
        syncParamToModuleUI(module.element || app.document, moduleId, param, value);
    });
}
