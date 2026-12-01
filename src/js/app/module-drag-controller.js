import { pluginRegistry } from '../index.js';

export const DRAG_THRESHOLD_PX = 4;
export const PANEL_CONTROLS = '.jack, .knob, [data-param], button, input, select, textarea, a, canvas, [contenteditable], [role="slider"], [role="button"]:not(.module-label)';

export function handleModuleMouseDown(app, event) {
    if (app.inPlayerView) return;
    if (event.button !== 0 && !(event.ctrlKey && event.button === 2)) return;
    if (event.target.closest(PANEL_CONTROLS)) return;

    const moduleEl = event.target.closest('.module');
    if (!moduleEl) return;
    event.preventDefault();
    event.stopPropagation();
    app.selection.select(moduleEl.dataset.instanceId, event);
    moduleEl.querySelector('.module-label')?.focus({ preventScroll: true });
    if (!event.shiftKey && !event.ctrlKey && !event.metaKey) {
        app.pendingModuleDrag = { element: moduleEl, x: event.clientX, y: event.clientY };
    }
}

export function startModuleDrag(app, moduleEl) {
    if (!moduleEl.isConnected) return;
    app.draggedModule = moduleEl.dataset.instanceId;
    app.draggedModuleEl = moduleEl;
    app.dropIndicator = moduleEl.cloneNode(true);
    app.dropIndicator.className = 'module drop-indicator';
    app.dropIndicator.id = '';
    app.dropIndicator.style.width = `${moduleEl.offsetWidth}px`;
    app.dropIndicator.querySelectorAll('.remove-btn').forEach(el => el.remove());
    moduleEl.parentNode.insertBefore(app.dropIndicator, moduleEl);
    moduleEl.classList.add('dragging');
}

export function findDropPosition(app, rowEl, clientX) {
    const modules = [...rowEl.querySelectorAll('.module:not(.drop-indicator)')]
        .filter(el => el.dataset.instanceId !== app.draggedModule);
    const beforeEl = modules.find(el => {
        const rect = el.getBoundingClientRect();
        return clientX < rect.left + rect.width / 2;
    });
    return beforeEl || null;
}

export function handleModuleDragMove(app, event) {
    const targetRow = Object.values(app.rows).find(row => {
        const rect = row.getBoundingClientRect();
        return event.clientY >= rect.top && event.clientY <= rect.bottom;
    });
    if (!targetRow || !app.dropIndicator) return;

    const beforeEl = app.findDropPosition(targetRow, event.clientX);
    if (beforeEl) targetRow.insertBefore(app.dropIndicator, beforeEl);
    else targetRow.appendChild(app.dropIndicator);
    app.renderAllCables();
}

export function handleModuleDragEnd(app) {
    if (app.dropIndicator?.parentNode && app.dropIndicator.nextElementSibling !== app.draggedModuleEl) {
        const row = app.getRowNumberFromElement(app.dropIndicator.parentNode);
        const beforeEl = app.dropIndicator.nextElementSibling;
        const beforeId = beforeEl?.dataset?.instanceId;
        const rowIds = app.state.getRow(row).filter(id => id !== app.draggedModule);
        const index = beforeId ? rowIds.indexOf(beforeId) : rowIds.length;

        try {
            app.state.moveModule(app.draggedModule, pluginRegistry, { row, index });
            app.dropIndicator.parentNode.insertBefore(app.draggedModuleEl, app.dropIndicator);
            app.draggedModuleEl.dataset.row = row;
            app.syncEngineModules();
            app.patchLibrary?.updateActiveLabel();
        } catch (error) {
            console.warn('Could not move module', { moduleId: app.draggedModule, name: error?.name || 'Error', message: error?.message });
        }
    }

    app.finishModuleDrag();
}

export function cancelModuleDrag(app) {
    app.pendingModuleDrag = null;
    if (!app.draggedModule) return;
    app.finishModuleDrag();
}

export function finishModuleDrag(app) {
    app.draggedModuleEl?.classList.remove('dragging');
    app.dropIndicator?.remove();
    app.dropIndicator = null;
    app.draggedModule = null;
    app.draggedModuleEl = null;
    app.markEmptyRows();
    app.renderAllCables();
}
