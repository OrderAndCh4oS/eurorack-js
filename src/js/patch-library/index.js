import { CloudClient, newRequestId } from '../patches/cloud-client.js';
import { setupPatchCardPreload } from '../patches/patch-card-preload.js';
import { LocalPatchStore } from '../patches/local-patch-store.js';
import { parseCatalogueLocation, catalogueUrl } from '../patches/catalogue-state.js';
import { playablePatchAt } from '../site/playable-demos.js';
import { ContentViews } from '../ui/content-views.js';
import { openProfileDialog } from '../ui/profile-dialog.js';
import { DRAFT_KEY, element, snapshot, sourceLabel } from './helpers.js';
import {
    cacheLocalListPreviews,
    captureCloudPreviews,
    fillCloudPreviews,
    observePreview,
    setPreviewStatus,
    showCloudPreview,
    warmSavedThumbnail
} from './previews.js';
import {
    createPageLink,
    renderCatalogueView,
    renderCloudSection,
    renderLocalSection,
    renderPatchCard,
    renderSection
} from './catalogue-view.js';
import { exportPatchRecord, openChoiceDialog, openSaveDialog, requestAccountSaveDialog } from './save-dialog.js';
import {
    applySavedToLists,
    clearViewerLists,
    fetchList,
    readViewerPage,
    rememberViewerPage,
    setListPage
} from './viewer-lists.js';
import {
    initializeCloud,
    refreshAttribution,
    refreshSession,
    restoreDraft,
    resumeSignInIntent,
    signIn,
    signOut,
    storeSignInDraft,
    updateAccount
} from './auth-draft.js';
import {
    applyCatalogueLocation,
    applyContentLocation,
    bindLibraryEvents,
    navigateCatalogue,
    navigateLibrary,
    openContentView,
    revealActiveTab,
    showLibraryView,
    updateDocumentTitle,
    updatePageMetadata,
    writeLocation
} from './navigation.js';
import {
    confirmReplace,
    loadLocation,
    newPatch,
    openIntroductionDemo,
    openPatch,
    removePatch,
    replaceState,
    setPatchLocation,
    setRackLocation,
    sharePatch,
    togglePatchVisibility
} from './patch-actions.js';

export { DRAFT_KEY };
export { isIntroductionDemoLocation, testPatchAt } from '../site/playable-demos.js';

export class PatchLibrary {
    constructor({ app, cloud = new CloudClient(), publicCatalogue = null, local = new LocalPatchStore(), createId = newRequestId, previewLoader = () => import('../previews/patch-preview.js') }) {
        this.app = app;
        this.document = app.document;
        this.window = this.document.defaultView;
        this.cloud = cloud;
        this.local = local;
        this.createId = createId;
        this.previewLoader = previewLoader;
        this.publicCatalogue = publicCatalogue;
        this.viewerPages = new Map();
        this.viewerReads = new Map();
        this.active = null;
        this.baseline = snapshot(app.host.serializePatch());
        this.view = 'rack';
        this.config = { enabled: false };
        this.user = null;
        this.accountGeneration = 0;
        this.loadGeneration = 0;
        this.renderGeneration = 0;
        this.sessionRequest = 0;
        this.profileGeneration = 0;
        this.accountPatches = [];
        this.publicPatches = [];
        this.query = '';
        this.replacing = false;
        this.listRequests = { public: 0, account: 0 };
        this.sort = 'newest';
        this.period = 'all';
        this.cursor = null;
        this.localCursor = null;
        this.listPages = { public: {}, account: {} };
        this.listLoading = {};
        this.listErrors = {};
        this.catalogueLocations = {};
        this.siteOrigin = this.document.head.querySelector('meta[name="application-origin"]')?.content || this.window.location.origin;
        this.content = new ContentViews({ document: this.document, surface: this.document.getElementById('contentView') });
        this.contentLocation = null;
        // A direct link to a prerendered file opens the same patch as its
        // canonical query URL. Vercel normally keeps the query URL visible.
        if (this.window.location.pathname.startsWith('/playable-demos/')) {
            const canonical = this.document.querySelector('link[rel="canonical"]')?.href;
            if (canonical && playablePatchAt(new URL(canonical))) {
                this.window.history.replaceState(this.window.history.state, '', '/' + new URL(canonical).search + this.window.location.hash);
            }
        }
        this.handledLocation = this.window.location.href;
        this.rackLocation = parseCatalogueLocation(this.window.location) ? new URL('/', this.window.location.origin).href : this.window.location.href;
    }

    init() {
        this.surface = this.document.getElementById('patchLibrary');
        if (!this.surface) return this;
        const history = this.window.history;
        this.historyIndex = history.state?.rackHistoryIndex ?? 0;
        if (history.state?.rackHistoryIndex === undefined) history.replaceState({ ...history.state, rackHistoryIndex: this.historyIndex }, '');
        // The server can describe a saved patch before this browser has opened it.
        if (this.surface.dataset.serverPatch) this.rackLocation = new URL('/', this.window.location.origin).href;
        if (this.surface.dataset.serverCatalogue) {
            const state = parseCatalogueLocation(this.window.location);
            if (state?.view === this.surface.dataset.serverCatalogue) this.serverCatalogueLocation = catalogueUrl(state, this.window.location.origin);
        }
        this.patchPreloadLocation = this.serverCatalogueLocation;
        setupPatchCardPreload(this.surface, this.cloud);
        bindLibraryEvents(this);
        this.updateActiveLabel();
        this.ready = this.initializeCloud();
        if (parseCatalogueLocation(this.window.location)) this.applyCatalogueLocation();
        return this;
    }

    // Account, session and pre-auth draft flows
    initializeCloud() { return initializeCloud(this); }
    refreshSession(options) { return refreshSession(this, options); }
    updateAccount() { return updateAccount(this); }
    refreshAttribution() { return refreshAttribution(this); }
    openProfile() { return openProfileDialog(this); }
    storeSignInDraft(intent) { return storeSignInDraft(this, intent); }
    signIn(intent) { return signIn(this, intent); }
    resumeSignInIntent(intent) { return resumeSignInIntent(this, intent); }
    restoreDraft() { return restoreDraft(this); }
    signOut() { return signOut(this); }

    // Active patch state, labels and notices
    isDirty(state = this.app.host.serializePatch()) { return snapshot(state) !== this.baseline; }

    setActive(record, baseline = snapshot(this.app.host.serializePatch())) {
        this.active = record;
        this.baseline = baseline;
        const input = this.document.getElementById('patchName');
        if (input && record?.name) input.value = record.name;
        this.updateActiveLabel();
        if (this.view === 'rack') this.updatePageMetadata();
    }

    updateActiveLabel() {
        const playerName = this.document.getElementById('playerPatchName');
        if (playerName) playerName.textContent = this.app.getCurrentPatchName(this.app.state.modules.size ? 'Untitled' : '');
        this.updateDocumentTitle();
        const label = this.document.getElementById('activePatchLabel');
        if (label) label.textContent = `${this.active?.name || 'Untitled'} · ${this.active ? sourceLabel(this.active) : 'Unsaved rack'}${this.isDirty() ? ' · Edited' : ''}`;
        const share = this.document.getElementById('savedPatchLink');
        if (share) share.hidden = this.active?.source !== 'cloud';
        const details = this.document.getElementById('savedPatchDetails');
        if (details) details.hidden = this.active?.source !== 'cloud';
    }

    notice(message, actions = []) {
        const node = this.document.getElementById('patchNotice');
        if (!node) return;
        const opener = this.document.activeElement;
        node.replaceChildren(element(this.document, 'p', message));
        node.hidden = false;
        for (const [label, action] of actions) node.append(this.button(label, () => this.run(action)));
        node.append(this.button('Dismiss', () => {
            const focusedInside = node.contains(this.document.activeElement);
            node.hidden = true;
            if (focusedInside && opener?.isConnected && opener !== this.document.body && typeof opener.focus === 'function') opener.focus();
        }));
    }

    async run(action) {
        try { return await action(); }
        catch (error) {
            if (error.name !== 'AbortError') {
                const actions = this.app.state?.modules?.size ? [['Export rack', () => this.app.exportCurrentPatchToFile()]] : [];
                this.notice(error?.message || 'The action could not be completed. Try again.', actions);
            }
            return false;
        }
    }

    button(label, handler, className) {
        const button = element(this.document, 'button', label, className);
        button.type = 'button';
        button.addEventListener('click', handler);
        return button;
    }

    // View and history routing
    catalogueState() {
        return { view: this.view, query: this.query, category: this.category, sort: this.sort, period: this.period, cursor: this.cursor, localCursor: this.localCursor };
    }

    revealActiveTab() { return revealActiveTab(this); }
    updatePageMetadata() { return updatePageMetadata(this); }
    updateDocumentTitle() { return updateDocumentTitle(this); }
    writeLocation(url, mode) { return writeLocation(this, url, mode); }
    navigate(view) { return navigateLibrary(this, view); }
    openContent(url) { return openContentView(this, url); }
    applyContentLocation() { return applyContentLocation(this); }
    navigateCatalogue(changes) { return navigateCatalogue(this, changes); }
    applyCatalogueLocation() { return applyCatalogueLocation(this); }
    show(view, options) { return showLibraryView(this, view, options); }

    // Catalogue DOM rendering
    render(options) { return renderCatalogueView(this, options); }
    localSection(title, records, kind, cursorKey) { return renderLocalSection(this, title, records, kind, cursorKey); }
    cloudSection(title, list, empty, previewImages) { return renderCloudSection(this, title, list, empty, previewImages); }
    pageLink(label, cursorKey, cursor, relation) { return createPageLink(this, label, cursorKey, cursor, relation); }
    section(title, records, empty, page, cursorKey, previewImages) { return renderSection(this, title, records, empty, page, cursorKey, previewImages); }
    entry(record, previewImages) { return renderPatchCard(this, record, previewImages); }

    // Previews
    cacheLocalListPreviews(records, signal) { return cacheLocalListPreviews(this, records, signal); }
    showCloudPreview(frame, record, previous) { return showCloudPreview(this, frame, record, previous); }
    setPreviewStatus(message) { return setPreviewStatus(this, message); }
    fillCloudPreviews(records, signal, retryDelay, attempt) { return fillCloudPreviews(this, records, signal, retryDelay, attempt); }
    observePreview(frame, record) { return observePreview(this, frame, record); }
    captureCloudPreviews() { return captureCloudPreviews(this); }
    warmSavedThumbnail(record) { return warmSavedThumbnail(this, record); }

    // Viewer list cache and fetching
    setListPage(list, page) { return setListPage(this, list, page); }
    clearViewerLists() { return clearViewerLists(this); }
    rememberViewerPage(options, page) { return rememberViewerPage(this, options, page); }
    readViewerPage(options, controller) { return readViewerPage(this, options, controller); }
    applySavedToLists(id, record) { return applySavedToLists(this, id, record); }
    fetchList(publicOnly, cursor, options) { return fetchList(this, publicOnly, cursor, options); }

    // Patch loading, saving, visibility and deletion
    confirmReplace(options) { return confirmReplace(this, options); }
    replaceState(state, record, options) { return replaceState(this, state, record, options); }
    newPatch() { return newPatch(this); }
    open(record, options) { return openPatch(this, record, options); }
    setLocation(id, history) { return setPatchLocation(this, id, history); }
    setRackLocation(url, history) { return setRackLocation(this, url, history); }
    openIntroductionDemo(options) { return openIntroductionDemo(this, options); }
    loadLocation() { return loadLocation(this); }
    choose(title, message, choices, options) { return openChoiceDialog(this, title, message, choices, options); }
    openSave(options) { return openSaveDialog(this, options); }
    requestAccountSave(options) { return requestAccountSaveDialog(this, options); }
    exportRecord(record) { return exportPatchRecord(this, record); }
    toggleVisibility(record) { return togglePatchVisibility(this, record); }
    remove(record) { return removePatch(this, record); }
    share(record) { return sharePatch(this, record); }
}
