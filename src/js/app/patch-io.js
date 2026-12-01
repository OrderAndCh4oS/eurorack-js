import { DEFAULT_MODULE_ORDER, pluginRegistry } from '../index.js';
import { parsePatchLocation } from '../patches/cloud-client.js';
import {
    PATCH_VERSION,
    createPatchUrlHash,
    normalizePatch,
    parsePatchUrlHash
} from './patch-format.js';

export const PATCH_EXPORT_SCHEMA = 'eurorack-js/patch-export';
export const PATCH_EXPORT_VERSION = 1;

export function stripJsonExtension(filename) {
    return (filename || '').replace(/\.json$/i, '');
}

export function normalizePatchName(name, fallback = 'Untitled') {
    const trimmed = stripJsonExtension(name).trim();
    return trimmed || fallback;
}

export function sanitizeFilename(name) {
    return normalizePatchName(name, 'eurorack-patch')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'eurorack-patch';
}

export function createCanonicalPatch(name, rawPatchOrState, {
    factory = false,
    created = null
} = {}) {
    const rawPatch = rawPatchOrState?.state ? rawPatchOrState : { state: rawPatchOrState };
    const patchName = normalizePatchName(rawPatch?.name || name);
    return {
        name: patchName,
        factory,
        created: created || rawPatch?.created || new Date().toISOString(),
        state: normalizePatch(rawPatch?.state || rawPatch),
        ...(rawPatch?.provenance ? { provenance: { ...rawPatch.provenance, verified: false } } : {})
    };
}

export function createPatchExport(patch, {
    exportedAt = new Date().toISOString()
} = {}) {
    const canonicalPatch = createCanonicalPatch(patch?.name || 'Untitled', patch, {
        factory: patch?.factory === true,
        created: patch?.created
    });
    return {
        schema: PATCH_EXPORT_SCHEMA,
        version: PATCH_EXPORT_VERSION,
        patchVersion: PATCH_VERSION,
        exportedAt,
        patch: canonicalPatch
    };
}

export function getPatchUrlOptions() {
    return {
        moduleOrder: DEFAULT_MODULE_ORDER,
        registry: pluginRegistry
    };
}

export async function updatePatchUrl(app, patch, preparedUrl = null) {
    const win = app.document.defaultView || (typeof window !== 'undefined' ? window : null);
    if (!win?.location) return '';

    const url = preparedUrl || await app.getPatchUrl(patch);
    if (app.patchLibrary) {
        app.patchLibrary.setRackLocation(url);
    } else if (win.history?.replaceState) {
        win.history.replaceState(null, '', url);
    } else {
        win.location.hash = await createPatchUrlHash(patch, app.getPatchUrlOptions());
    }
    return url;
}

export async function loadPatchFromUrlHash(app) {
    const win = app.document.defaultView || (typeof window !== 'undefined' ? window : null);
    if (!win?.location?.hash) return false;

    let patch;
    try {
        if (parsePatchLocation(win.location.hash, win.location.pathname)?.source === 'cloud') {
            return app.patchLibrary?.loadLocation() || false;
        }
        patch = await parsePatchUrlHash(win.location.hash, {
            ...app.getPatchUrlOptions(),
            deferPluginValidation: true
        });
        if (!patch) return false;
        const loaded = await app.loadPatchState(patch.state);
        const input = app.document.getElementById('patchName');
        if (!loaded) return false;
        if (input) input.value = patch.name;
        app.patchLibrary?.setActive({ source: 'snapshot', name: patch.name, state: app.host.serializePatch() });
        return loaded;
    } catch (error) {
        console.error('Could not open patch from URL hash', { name: error?.name || 'Error' });
        const message = `Could not open this patch: ${error?.message || 'The link may be damaged.'}`;
        if (app.patchLibrary?.notice) app.patchLibrary.notice(message);
        else alert(message);
        return false;
    }
}

export async function getPatchUrl(app, patch) {
    const win = app.document.defaultView || (typeof window !== 'undefined' ? window : null);
    if (!win?.location) return '';

    const nextUrl = new URL('/', win.location.href);
    nextUrl.hash = await createPatchUrlHash(patch, app.getPatchUrlOptions());
    return nextUrl.toString();
}

export function writeClipboardText(text) {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        return navigator.clipboard.writeText(text);
    }
    return Promise.reject(new Error('Clipboard API unavailable'));
}

export async function sharePatchUrl(app) {
    const name = app.getCurrentPatchName();
    const patch = createCanonicalPatch(name, app.host.serializePatch());

    let url;
    try {
        url = await app.getPatchUrl(patch);
        await app.updatePatchUrl(patch, url);
    } catch (error) {
        console.error('Could not create shared patch link', { name: error?.name || 'Error' });
        const message = `Could not create a link: ${error?.message || 'Try exporting the rack instead.'}`;
        if (app.patchLibrary?.notice) app.patchLibrary.notice(message);
        else alert(message);
        return false;
    }

    return app.writeClipboardText(url).then(() => {
        const btn = app.document.getElementById('sharePatch');
        if (!btn) return true;
        if (!btn.dataset.defaultLabel) btn.dataset.defaultLabel = btn.textContent;
        clearTimeout(app.shareFeedbackTimer);
        btn.textContent = 'Link copied.';
        app.shareFeedbackTimer = setTimeout(() => { btn.textContent = btn.dataset.defaultLabel; }, 1500);
        return true;
    }).catch(error => {
        console.warn('Could not copy shared patch link to clipboard', { name: error?.name || 'Error' });
        const message = 'The link is in your address bar, but copying it failed. Copy it from the address bar instead.';
        if (app.patchLibrary?.notice) app.patchLibrary.notice(message);
        else alert(message);
        return false;
    });
}

export function getCurrentPatchName(app, fallback = 'Untitled') {
    const inputName = app.document.getElementById('patchName')?.value.trim();
    return normalizePatchName(inputName || app.patchLibrary?.active?.name, fallback);
}

export function exportCurrentPatchToFile(app) {
    const name = app.getCurrentPatchName();
    const patch = createCanonicalPatch(name, { state: app.host.serializePatch(), provenance: app.patchLibrary?.active?.provenance });
    const json = JSON.stringify(createPatchExport(patch), null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = app.document.createElement('a');
    link.href = url;
    link.download = `${sanitizeFilename(name)}.json`;
    app.document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
}
