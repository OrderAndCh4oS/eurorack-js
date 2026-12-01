import { RackState } from '../app/rack-state.js';
import { parsePatchLocation, savedPatchUrl } from '../patches/cloud-client.js';
import { isIntroductionDemoLocation, testPatchAt } from '../patches/playable-demos.js';
import { element, snapshot } from './helpers.js';

export async function confirmReplace(library, { signal, startingNew = false } = {}) {
    if (signal?.aborted) return false;
    const state = library.app.host.serializePatch();
    const dirty = library.isDirty(state);
    if (!dirty) {
        if (!startingNew) return true;
        const name = library.document.getElementById('patchName')?.value.trim();
        if (!library.active && !state.modules.length && !name) return true;
    }
    const answer = await library.choose(
        dirty ? 'Unsaved rack changes' : 'Start a new patch?',
        startingNew ? 'Save this rack before starting a new patch?' : 'Save this rack before opening another patch?',
        [['cancel', 'Cancel'], ['discard', 'Discard changes'], ['save', 'Save']],
        { signal }
    );
    if (answer === 'discard') return true;
    if (answer === 'save') {
        const saved = await library.openSave();
        return saved && !library.isDirty();
    }
    return false;
}

export async function replaceState(library, state, record = null, { skipPrompt = false, beforeApply = null, edit = false, signal, startingNew = false } = {}) {
    if (library.replacing) throw new Error('A patch is still opening.');
    library.replacing = true;
    const request = ++library.loadGeneration;
    const account = library.accountGeneration;
    try {
        if (!skipPrompt && !await library.confirmReplace({ signal, startingNew })) return false;
        if (record?.source === 'cloud' && account !== library.accountGeneration) return false;
        await library.app.loadPatchState(state, { managed: true, beforeApply, signal });
        const name = startingNew && library.document.getElementById('patchName');
        if (name) name.value = '';
        // Code applies are edits to the open patch, just like changing modules by hand.
        // Keep its saved identity/baseline so these changes remain unsaved and credited.
        if (edit) library.updateActiveLabel();
        else library.setActive(record?.source === 'cloud' && account !== library.accountGeneration ? null : record);
        if (request === library.loadGeneration) library.show('rack');
        return true;
    } finally { library.replacing = false; }
}

export async function newPatch(library) {
    const history = library.view === 'rack' ? 'replace' : 'push';
    const empty = new RackState().serializePatch(library.app.host.registry);
    if (!await library.replaceState(empty, null, { startingNew: true })) return false;
    library.setLocation(null, history);
    return true;
}

export async function openPatch(library, record, { updateLocation = true, history = library.view === 'rack' ? 'replace' : 'push' } = {}) {
    if (library.replacing) throw new Error('A patch is still opening.');
    const request = ++library.loadGeneration;
    const account = library.accountGeneration;
    let loaded = record;
    if (record.source === 'cloud') {
        try {
            const opening = library.cloud.get(record.id, record.revision);
            library.cloud.discardPreloadedPatch?.();
            loaded = { ...await opening, source: 'cloud' };
        } catch (error) {
            if (request !== library.loadGeneration || account !== library.accountGeneration) return false;
            throw error;
        }
    } else library.cloud.discardPreloadedPatch?.();
    if (request !== library.loadGeneration || account !== library.accountGeneration) return false;
    const success = await library.replaceState(loaded.state, loaded);
    if (success && updateLocation) {
        if (loaded.source === 'test' || loaded.source === 'demo') {
            const url = new URL('/', library.window.location.origin);
            url.searchParams.set(loaded.source, loaded.key || loaded.name);
            library.setRackLocation(url.href, history);
        } else library.setLocation(loaded.source === 'cloud' ? loaded.id : null, history);
    }
    return success;
}

export function setPatchLocation(library, id, history = 'replace') {
    const url = new URL(id ? savedPatchUrl(id, library.window.location.origin) : '/', library.window.location.origin);
    library.setRackLocation(url.href, history);
}

export function setRackLocation(library, url, history = 'replace') {
    library.rackLocation = url;
    const tab = library.document.querySelector('a[data-patch-view="rack"]');
    if (tab) tab.href = url;
    if (library.view === 'rack') {
        library.writeLocation(url, history);
        library.publicCatalogue?.preload?.();
        library.updatePageMetadata();
    }
}

export async function openIntroductionDemo(library, options = {}) {
    const request = ++library.loadGeneration;
    const { default: patch } = await import('../config/patches/demo-introduction.js');
    if (request !== library.loadGeneration) return false;
    return library.open({ ...patch, source: 'demo', key: 'introduction' }, options);
}

export async function loadLocation(library) {
    if (library.applyContentLocation()) return true;
    if (library.applyCatalogueLocation()) return true;
    const href = library.window.location.href;
    if (href === library.rackLocation && library.view !== 'rack') {
        library.loadGeneration++;
        library.show('rack');
        return true;
    }
    if (isIntroductionDemoLocation(library.window.location)) return library.openIntroductionDemo({ history: 'replace' });
    const testPatch = testPatchAt(library.window.location);
    if (testPatch) return library.open({ ...testPatch, source: 'test', key: testPatch.name }, { history: 'replace' });
    const location = parsePatchLocation(library.window.location.hash, library.window.location.pathname);
    if (location?.source === 'cloud') {
        try {
            return await library.open(location, { history: 'replace' });
        } catch (error) {
            if (href !== library.window.location.href) return false;
            const status = library.document.getElementById('savedPatchLoadStatus');
            if (!status || library.surface.dataset.serverPatch !== location.id) throw error;
            status.hidden = false;
            status.textContent = error.status === 404 ? 'Patch unavailable. ' : 'Could not open this patch. ';
            const retry = element(library.document, 'a', 'Reload rack');
            retry.href = href;
            status.append(retry);
            if (error.status === 404) {
                await library.ready; // Only the recovery action depends on sign-in availability.
                if (retry.isConnected && href === library.window.location.href && library.surface.dataset.serverPatch === location.id && !library.user && library.config.authEnabled) {
                    retry.before(library.button('Sign in', () => library.run(() => library.signIn())), ' ');
                }
            }
            return false;
        }
    }
    if (location?.source === 'local') {
        const record = library.local.list().find(patch => patch.id === location.id);
        if (!record) throw new Error('This patch is not saved in this browser.');
        const success = await library.open(record, { updateLocation: false });
        if (success) library.rackLocation = href;
        return success;
    }
    if (location?.source === 'snapshot') {
        const success = await library.app.loadPatchFromUrlHash();
        if (success) library.rackLocation = href;
        return success;
    }
    library.loadGeneration++;
    library.rackLocation = href;
    library.show('rack');
    return true;
}

export async function togglePatchVisibility(library, record) {
    const account = library.accountGeneration;
    if (record.visibility === 'private' && (!record.previewId || record.requiresSaveBeforePublish || (record.provenance?.parentId && !record.savedAfterCopyAt))) {
        return library.openSave({ record, fromEditor: false, destination: 'cloud', publish: true });
    }
    const next = record.visibility === 'public' ? 'private' : 'public';
    if (next === 'public' && await library.choose('Make public?', 'Anyone can open and copy this patch.', [['cancel', 'Cancel'], ['publish', 'Make public']]) !== 'publish') return false;
    const saved = { ...await library.cloud.visibility(record.id, { expectedRevision: record.revision, visibility: next }), source: 'cloud' };
    if (account !== library.accountGeneration) return false;
    library.applySavedToLists(saved.id, saved);
    if (library.active?.id === record.id) library.setActive(saved, library.baseline);
    library.notice(next === 'public' ? 'Made public.' : 'Made private.');
    library.show(library.view);
    return true;
}

export async function removePatch(library, record) {
    const account = library.accountGeneration;
    if (await library.choose('Delete patch?', `Delete “${record.name}”? This cannot be undone.`, [['cancel', 'Cancel'], ['delete', 'Delete']]) !== 'delete') return false;
    if (record.source === 'cloud') {
        await library.cloud.remove(record.id, record.revision);
        if (account !== library.accountGeneration) return false;
        library.applySavedToLists(record.id, null);
    } else library.local.remove(record.key);
    if (library.active?.source === record.source && (record.source === 'cloud' ? library.active.id === record.id : library.active.key === record.key)) library.setActive(null, snapshot({}));
    library.show(library.view);
    return true;
}

export async function sharePatch(library, record) {
    await library.app.writeClipboardText(savedPatchUrl(record.id, library.window.location.origin));
    library.notice('Link copied.');
}
