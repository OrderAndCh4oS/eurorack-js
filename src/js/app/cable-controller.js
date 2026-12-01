import { CABLE_COLORS } from '../config/constants.js';
import { createCablePath, getJackCenter, indexCableJacks } from '../cables/cable-manager.js';

export const CABLE_OPACITY_STORAGE_KEY = 'eurorack-cables-full-opacity';
const DRAG_THRESHOLD_PX = 4;

// Browser storage may throw SecurityError or QuotaExceededError in private or restricted contexts.
function readBrowserPreference(key, fallback = null) {
    try { return localStorage.getItem(key); }
    catch { return fallback; }
}

function writeBrowserPreference(key, value) {
    try { localStorage.setItem(key, value); }
    catch { /* Preference still applies for the current session. */ }
}

export function applySavedCableOpacity(app) {
    const fullOpacity = readBrowserPreference(CABLE_OPACITY_STORAGE_KEY, 'true') !== 'false';
    app.setCableOpacity(fullOpacity, { persist: false });
}

export function setCableOpacity(app, fullOpacity, { persist = true } = {}) {
    app.cablesFullOpacity = fullOpacity !== false;
    app.document.body.classList.toggle('cables-dimmed', !app.cablesFullOpacity);
    if (app.cableOpacityToggle) {
        app.cableOpacityToggle.classList.toggle('active', app.cablesFullOpacity);
        app.cableOpacityToggle.textContent = app.cablesFullOpacity ? 'Cables: Full' : 'Cables: Dim';
        app.cableOpacityToggle.setAttribute('aria-pressed', app.cablesFullOpacity ? 'true' : 'false');
    }
    if (persist) writeBrowserPreference(CABLE_OPACITY_STORAGE_KEY, String(app.cablesFullOpacity));
}

export function startCableDrag(app, jackEl, event) {
    const existing = app.visualCables.filter(c => c.fromEl === jackEl || c.toEl === jackEl);
    const pointerStart = { x: event.clientX, y: event.clientY };
    if (event.shiftKey || existing.length === 0) {
        app.dragState = {
            startJack: jackEl,
            startDir: jackEl.dataset.dir,
            detachedCable: null,
            detachedJack: null,
            pointerStart,
            moved: false
        };
        app.createCablePreview(CABLE_COLORS[app.colorIndex++ % CABLE_COLORS.length]);
    } else {
        let cable = existing[0];
        if (event.ctrlKey || event.metaKey) {
            if (app.lastCtrlClickJack === jackEl) {
                app.ctrlClickCycleIndex = (app.ctrlClickCycleIndex + 1) % existing.length;
            } else {
                app.lastCtrlClickJack = jackEl;
                app.ctrlClickCycleIndex = 0;
            }
            cable = existing[app.ctrlClickCycleIndex];
        }
        const anchor = cable.fromEl === jackEl ? cable.toEl : cable.fromEl;
        const color = cable.pathEl.style.stroke;
        cable.pathEl.classList.add('cable-detached');
        app.dragState = {
            startJack: anchor,
            startDir: anchor.dataset.dir,
            detachedCable: cable,
            detachedJack: jackEl,
            pointerStart,
            moved: false
        };
        app.createCablePreview(color);
    }
    app.document.body.classList.add('cable-drag-active');
    app.updateCablePreview(event);
}

export function createCablePreview(app, color) {
    app.previewPath = app.document.createElementNS('http://www.w3.org/2000/svg', 'path');
    app.previewPath.classList.add('cable', 'cable-preview');
    app.previewPath.style.stroke = color;
    app.cableSvg.appendChild(app.previewPath);
}

export function updateCablePreview(app, event) {
    if (!app.previewPath || !app.dragState) return;
    const deltaX = event.clientX - app.dragState.pointerStart.x;
    const deltaY = event.clientY - app.dragState.pointerStart.y;
    if (Math.hypot(deltaX, deltaY) >= DRAG_THRESHOLD_PX) app.dragState.moved = true;
    const start = getJackCenter(app.dragState.startJack);
    app.previewPath.setAttribute('d', createCablePath(start.x, start.y, event.clientX, event.clientY));
}

export function endCableDrag(app, targetJack) {
    const dragState = app.dragState;
    if (!dragState) return;
    const color = app.previewPath?.style.stroke;
    const { detachedCable, detachedJack, moved, startDir, startJack } = dragState;
    try {
        if (detachedCable && moved && !targetJack) {
            app.removeCable(detachedCable);
            return;
        }
        if (!targetJack || targetJack === startJack || targetJack.dataset.dir === startDir) return;
        if (detachedCable && (!moved || targetJack === detachedJack)) return;

        const fromJack = startDir === 'output' ? startJack : targetJack;
        const toJack = startDir === 'input' ? startJack : targetJack;
        if (detachedCable) app.moveCable(detachedCable, fromJack, toJack);
        else app.addCable(fromJack, toJack, { color });
    } catch (error) {
        console.warn(error.message);
    } finally {
        app.cancelCableDrag();
    }
}

export function cancelCableDrag(app) {
    app.previewPath?.remove();
    app.previewPath = null;
    app.dragState?.detachedCable?.pathEl?.classList.remove('cable-detached');
    app.dragState = null;
    app.document.body.classList.remove('cable-drag-active');
}

export function addCable(app, fromJack, toJack, { color = null, updateState = true, cableState = null } = {}) {
    const pureCable = cableState || (updateState ? app.host.connect({
        fromModule: fromJack.dataset.module,
        fromPort: fromJack.dataset.port,
        toModule: toJack.dataset.module,
        toPort: toJack.dataset.port
    }) : {
        fromModule: fromJack.dataset.module,
        fromPort: fromJack.dataset.port,
        toModule: toJack.dataset.module,
        toPort: toJack.dataset.port
    });
    if (!pureCable) return null;

    const path = app.document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.classList.add('cable');
    path.style.stroke = color || CABLE_COLORS[app.colorIndex++ % CABLE_COLORS.length];
    app.cableSvg.appendChild(path);

    const visualCable = { ...pureCable, fromEl: fromJack, toEl: toJack, pathEl: path };
    app.visualCables.push(visualCable);
    fromJack.classList.add('connected');
    toJack.classList.add('connected');
    app.renderCable(visualCable);
    return visualCable;
}

export function moveCable(app, cable, fromJack, toJack) {
    const moved = app.host.moveCable(cable, {
        fromModule: fromJack.dataset.module,
        fromPort: fromJack.dataset.port,
        toModule: toJack.dataset.module,
        toPort: toJack.dataset.port
    });
    if (!moved) return null;

    Object.assign(cable, moved, { fromEl: fromJack, toEl: toJack });
    cable.pathEl?.classList.remove('cable-detached');
    app.markConnectedJacks();
    app.renderCable(cable);
    return cable;
}

export function removeCable(app, cable) {
    app.host.disconnect(cable);
    app.removeVisualCable(cable);
    app.markConnectedJacks();
}

export function removeVisualCable(app, cable) {
    cable.pathEl?.remove();
    app.visualCables = app.visualCables.filter(item => item !== cable);
}

export async function confirmClearAllCables(app) {
    if (!app.patchLibrary) {
        app.clearAllCables();
        return;
    }
    const answer = await app.patchLibrary.choose(
        'Clear all cables?',
        'This will remove all cables from the rack. Are you sure?',
        [['cancel', 'Cancel'], ['clear', 'Clear cables']]
    );
    if (answer === 'clear') {
        app.clearAllCables();
        app.patchLibrary.updateActiveLabel();
    }
}

export function clearAllCables(app) {
    app.clearVisualCables();
    app.host.clearCables();
}

export function clearVisualCables(app) {
    app.visualCables.forEach(cable => cable.pathEl?.remove());
    app.visualCables = [];
    app.markConnectedJacks();
}

export function renderStateCables(app, cables = app.state.cables) {
    const connectedInputs = new Set(app.visualCables.map(cable => cable.toEl));
    const getJack = indexCableJacks(app.rackContainer || app.document);
    cables.forEach(cable => {
        const fromJack = getJack('output', cable.fromModule, cable.fromPort);
        const toJack = getJack('input', cable.toModule, cable.toPort);
        if (fromJack && toJack && !connectedInputs.has(toJack)) {
            app.addCable(fromJack, toJack, {
                updateState: false,
                cableState: cable
            });
        }
    });
    app.player?.fit();
}

export function renderCable(app, cable) {
    let fromEl = cable.fromEl;
    let toEl = cable.toEl;
    if (app.dropIndicator && app.draggedModule) {
        if (cable.fromModule === app.draggedModule) {
            fromEl = app.dropIndicator.querySelector(`.jack[data-port="${cable.fromPort}"]`) || fromEl;
        }
        if (cable.toModule === app.draggedModule) {
            toEl = app.dropIndicator.querySelector(`.jack[data-port="${cable.toPort}"]`) || toEl;
        }
    }
    const from = getJackCenter(fromEl);
    const to = getJackCenter(toEl);
    if (app.inPlayerView && app.player) {
        // The overview SVG shares the panels' transform, so its paths use rack-local coordinates.
        const { left, top } = app.cableSvg.getBoundingClientRect();
        const scale = app.player.scale;
        cable.pathEl.setAttribute('d', createCablePath(
            (from.x - left) / scale,
            (from.y - top) / scale,
            (to.x - left) / scale,
            (to.y - top) / scale
        ));
    } else {
        cable.pathEl.setAttribute('d', createCablePath(from.x, from.y, to.x, to.y));
    }
}

export function renderAllCables(app) {
    app.visualCables.forEach(cable => app.renderCable(cable));
}

export function markConnectedJacks(app) {
    app.document.querySelectorAll('.jack.connected').forEach(jack => jack.classList.remove('connected'));
    app.visualCables.forEach(cable => {
        cable.fromEl?.classList.add('connected');
        cable.toEl?.classList.add('connected');
    });
}
