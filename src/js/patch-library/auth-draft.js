import { parsePatchLocation, rackPatchUrl } from '../patches/cloud-client.js';
import { chooseSignIn, emailSentNotice } from '../ui/sign-in-dialog.js';
import { DRAFT_KEY, readSessionItem, removeSessionItem, snapshot, writeSessionItem } from './helpers.js';

export async function initializeCloud(library) {
    library.cloudLoading = true;
    try {
        library.config = await library.cloud.configuration();
        if (library.config.enabled) await library.refreshSession({ refreshView: false });
    } finally { library.cloudLoading = false; }
    library.updateAccount();
    if (library.view === 'public' && library.startupPublicGeneration === library.renderGeneration &&
        (!library.user || library.serverPublicGeneration === library.renderGeneration)) {
        if (library.config.enabled || library.config.unavailable) {
            // The initial visit already started the anonymous read while discovering the account.
            if (!library.listLoading.public) {
                library.render({ previewImages: library.captureCloudPreviews() });
                if (library.config.imagesEnabled && !library.listErrors.public) {
                    void library.fillCloudPreviews(library.publicPatches, library.listAbort.signal);
                }
            }
            return;
        }
        library.displayingPublicPage = false;
        library.setListPage('public', null);
        library.listLoading.public = false;
        library.listErrors.public = null;
        library.serverCatalogueLocation = null;
        library.publicCatalogue.invalidate();
    }
    if (library.view !== 'rack') library.show(library.view, { preserveFocus: true });
}

export async function refreshSession(library, { refreshView = true } = {}) {
    const request = ++library.sessionRequest;
    const account = library.accountGeneration;
    try {
        const { user } = await library.cloud.me();
        if (request !== library.sessionRequest || account !== library.accountGeneration) return;
        const changed = (library.user?.id || null) !== (user?.id || null);
        const renamed = !changed && library.user?.name !== user?.name;
        // The first session response and the startup patch GET use the same browser credentials.
        // Later account transitions invalidate reads and cached user-specific controls.
        const firstSession = library.cloudLoading && !library.sessionKnown && !library.user;
        library.sessionKnown = true;
        if (changed && !firstSession) {
            library.clearViewerLists();
            library.displayingPublicPage = false;
            library.publicCatalogue?.invalidate();
            library.closeProfile?.();
            library.closeAgentSave?.('account-changed', 'Your account changed. Read the rack and try again.');
            library.accountGeneration++;
            library.cloud.cancel();
            library.accountPatches = [];
            library.publicPatches = [];
            library.listPages = { public: {}, account: {} };
            library.listLoading = {};
            library.listErrors = {};
            void library.previewLoader().then(module => module.clearPatchPreviewCache?.()).catch(() => {});
            if (library.active?.source === 'cloud' && library.user) library.setActive(null, library.baseline);
        }
        library.user = user;
        library.updateAccount();
        if (refreshView && changed && library.surface && library.view !== 'rack') library.show(library.view, { preserveFocus: true });
        else if (refreshView && renamed) await library.refreshAttribution();
        if (changed && user && library.emailSignIn) {
            const pending = library.emailSignIn;
            library.emailSignIn = null;
            if (pending.generation === library.loadGeneration) {
                if (pending.intent) await library.resumeSignInIntent(pending.intent);
                else if (!library.active && !library.isDirty() && parsePatchLocation(library.window.location.hash, library.window.location.pathname)?.source === 'cloud') {
                    await library.loadLocation();
                }
            }
        }
    } catch (error) {
        if (request === library.sessionRequest && account === library.accountGeneration && error.name !== 'AbortError') {
            library.notice(error.message);
        }
    }
}

export function updateAccount(library) {
    const button = library.document.getElementById('patchAccount');
    if (button) {
        button.textContent = library.user ? 'Sign out' : 'Sign in';
        button.title = library.user ? `Signed in as ${library.user.name}` : 'Sign in to your account';
    }
    const profile = library.document.getElementById('patchProfile');
    if (profile) profile.hidden = !library.user;
    library.revealActiveTab();
    library.document.querySelectorAll('[data-profile-name]').forEach(node => {
        node.textContent = library.user ? `By ${library.user.name}` : '';
    });
}

export async function refreshAttribution(library) {
    const generation = ++library.profileGeneration;
    const account = library.accountGeneration;
    const active = library.active;
    library.displayingPublicPage = false;
    library.publicCatalogue?.invalidate();
    library.clearViewerLists();
    // Profile credits can change without a patch revision bump.
    library.cloud.discardSavedPatches?.();
    library.cloud.reconcilePatchList?.([]);
    library.listRequests.public++;
    library.listRequests.account++;
    library.accountPatches = [];
    library.publicPatches = [];
    library.listPages = { public: {}, account: {} };
    library.listLoading = {};
    library.listErrors = {};
    const requests = [];
    if (active?.source === 'cloud') {
        requests.push(library.cloud.get(active.id).then(record => {
            if (generation !== library.profileGeneration || account !== library.accountGeneration || active !== library.active) return;
            // Refresh credits only: the editor may contain unsaved content and its
            // saved revision must still detect concurrent patch edits.
            library.active = {
                ...active,
                authorName: record.authorName,
                provenance: {
                    ...active.provenance,
                    originalCreatorName: record.provenance?.originalCreatorName,
                    parentCreatorName: record.provenance?.parentCreatorName
                }
            };
            if (library.view === 'rack') library.updatePageMetadata();
        }));
    }
    if (library.view === 'public' || library.view === 'mine') {
        requests.push(library.fetchList(library.view === 'public', library.cursor, { preservePreviews: true }));
    }
    await Promise.allSettled(requests);
}

export function storeSignInDraft(library, intent) {
    // A private saved URL can initiate sign-in before the rack has an active record.
    let pendingPatchId;
    if (!library.active) {
        try {
            const { pathname, hash } = library.window.location;
            const target = parsePatchLocation(hash, pathname);
            if (target?.source === 'cloud') pendingPatchId = target.id;
        } catch { /* Drafts from invalid links can still be recovered on the rack homepage. */ }
    }
    writeSessionItem(library.window, DRAFT_KEY, JSON.stringify({
        state: library.app.host.serializePatch(),
        name: library.app.getCurrentPatchName(),
        active: library.active,
        baseline: library.baseline,
        pendingPatchId,
        intent,
        createdAt: Date.now()
    }));
}

export async function signIn(library, intent = null) {
    if (!library.config.enabled) {
        library.notice('Sign-in is unavailable. Try again later.');
        return;
    }
    const method = await chooseSignIn({
        document: library.document,
        methods: library.config.authMethods,
        google: async () => {
            library.storeSignInDraft(intent);
            library.redirecting = true;
            const callback = library.active?.source === 'cloud'
                ? rackPatchUrl(library.active.id, library.window.location.origin)
                : library.window.location.href;
            try { await library.cloud.signIn(callback); }
            catch (error) { library.redirecting = false; throw error; }
        },
        email: address => library.cloud.sendEmailLink(address)
    });
    if (method === 'email') {
        library.emailSignIn = { intent, generation: library.loadGeneration };
        library.notice(emailSentNotice);
    }
    return method;
}

export async function resumeSignInIntent(library, intent) {
    if (intent?.action === 'save') void library.openSave({ copy: intent.copy, destination: 'cloud', initialFields: intent.fields || null });
    if (intent?.action === 'like') await library.run(async () => { await library.cloud.like(intent.id, true); library.notice('Liked.'); });
}

export async function restoreDraft(library) {
    const raw = readSessionItem(library.window, DRAFT_KEY);
    if (!raw) return false;
    let draft;
    try { draft = JSON.parse(raw); }
    catch (error) {
        console.warn('Discarded unreadable sign-in draft from sessionStorage', { name: error?.name || 'Error' });
        removeSessionItem(library.window, DRAFT_KEY);
        return false;
    }
    if (Date.now() - draft.createdAt > 86400000) return false;
    let target;
    try { target = parsePatchLocation(library.window.location.hash, library.window.location.pathname); }
    catch { /* Normal route loading reports invalid links. */ }
    if (target?.source === 'cloud') {
        const draftId = draft.active?.source === 'cloud' ? draft.active.id : draft.pendingPatchId;
        // Keep other racks' drafts recoverable, including older drafts saved without a return path.
        if (draftId && draftId !== target.id) return false;
        if (!draft.active && draft.state?.modules?.length === 0 && snapshot(draft.state) === draft.baseline) {
            if (!draft.intent) { removeSessionItem(library.window, DRAFT_KEY); return false; }
            if (draftId !== target.id && draft.intent.id !== target.id) return false;
            if (!await library.loadLocation()) return false;
            removeSessionItem(library.window, DRAFT_KEY);
            const generation = library.loadGeneration;
            await library.ready;
            if (generation === library.loadGeneration && library.user && library.active?.id === target.id) {
                await library.resumeSignInIntent(draft.intent);
            }
            return true;
        }
        if (draftId !== target.id) return false;
    }
    library.replacing = true;
    try {
        await library.app.loadPatchState(draft.state, { managed: true });
    } finally {
        library.replacing = false;
    }
    library.setActive(draft.active?.source === 'cloud' ? null : draft.active, draft.baseline);
    // Claim the direct-link GET before displaying the edited rack clears speculative reads.
    const account = library.accountGeneration;
    const savedIdentity = draft.active?.source === 'cloud'
        ? library.cloud.get(draft.active.id).then(record => ({ ok: true, record }), error => ({ ok: false, error }))
        : null;
    const name = library.document.getElementById('patchName');
    if (name) name.value = draft.name;
    if (library.view === 'rack' && library.surface.dataset.serverPatch) library.show('rack');
    library.updateDocumentTitle();
    removeSessionItem(library.window, DRAFT_KEY);
    library.notice('Rack restored.');
    const restoredGeneration = library.loadGeneration;
    const restoredActive = library.active;
    void library.ready.then(async () => {
        if (restoredGeneration !== library.loadGeneration || restoredActive !== library.active || account !== library.accountGeneration) return;
        if (savedIdentity) {
            const outcome = await savedIdentity;
            if (restoredGeneration !== library.loadGeneration || account !== library.accountGeneration || restoredActive !== library.active) return;
            if (outcome.ok && outcome.record) {
                library.setActive({ ...outcome.record, source: 'cloud' }, draft.baseline);
                library.setLocation(outcome.record.id);
            } else if (!outcome.ok && outcome.error?.status !== 404 && outcome.error?.name !== 'AbortError') {
                console.warn('Could not reattach restored draft to saved cloud patch', { name: outcome.error?.name || 'Error', status: outcome.error?.status });
                library.notice('Rack restored, but the cloud patch link could not be rechecked. Save when ready.');
            }
        }
        if (!library.user || restoredGeneration !== library.loadGeneration || account !== library.accountGeneration) return;
        await library.resumeSignInIntent(draft.intent);
    });
    return true;
}

export async function signOut(library) {
    const account = library.accountGeneration;
    const accountId = library.user?.id;
    library.sessionRequest++;
    await library.cloud.signOut();
    if (account !== library.accountGeneration || accountId !== library.user?.id) return;
    library.clearViewerLists();
    library.displayingPublicPage = false;
    library.publicCatalogue?.invalidate();
    library.closeProfile?.();
    library.closeAgentSave?.('account-changed', 'You signed out. Sign in again before saving.');
    void library.previewLoader().then(module => module.clearPatchPreviewCache?.()).catch(() => {});
    library.accountGeneration++;
    library.user = null;
    library.accountPatches = [];
    library.publicPatches = [];
    library.listPages = { public: {}, account: {} };
    library.listLoading = {};
    library.listErrors = {};
    if (library.active?.source === 'cloud') library.setActive(null, snapshot({}));
    library.updateAccount();
    library.show(library.view);
    library.notice('Signed out.');
}
