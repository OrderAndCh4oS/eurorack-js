import { RackState } from '../app/rack-state.js';
import { CloudClient, newRequestId, parsePatchLocation, savedPatchUrl } from '../patches/cloud-client.js';
import { setupPatchCardPreload } from '../patches/patch-card-preload.js';
import { isFirstPublicPage } from '../patches/public-catalogue.js';
import { LocalPatchStore } from '../patches/local-patch-store.js';
import { parseCatalogueLocation, catalogueUrl } from '../patches/catalogue-state.js';
import { patchHead, catalogueHead } from '../patches/page-metadata.js';
import { isIntroductionDemoLocation, playableHead, playablePatchAt, testPatchAt } from '../patches/playable-demos.js';
import { ContentViews, contentView } from '../ui/content-views.js';
import { openProfileDialog } from '../ui/profile-dialog.js';
import { DRAFT_KEY, LIBRARY_VIEWS, element, snapshot, sourceLabel } from './helpers.js';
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
import { exportPatchRecord, openChoiceDialog, openSaveDialog } from './save-dialog.js';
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

export { DRAFT_KEY };
export { isIntroductionDemoLocation, testPatchAt } from '../patches/playable-demos.js';

const playableCards = typeof __EURORACK_DEMO_CARDS__ === 'undefined' ? {} : __EURORACK_DEMO_CARDS__;

export class PatchLibrary {
    constructor({ app, cloud = new CloudClient(), publicCatalogue = null, local = new LocalPatchStore(), createId = newRequestId, previewLoader = () => import('../patches/patch-preview.js') }) {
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
        // Startup already loads this URL. History may revisit the same location
        // without requesting a different rack (including while a tool is running).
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
        this.document.addEventListener('theme-mode-change', () => { if (LIBRARY_VIEWS[this.view]) this.render(); });
        const strip = this.document.querySelector('.patch-nav-strip');
        if (strip && this.window.ResizeObserver) new this.window.ResizeObserver(() => this.revealActiveTab()).observe(strip);
        this.document.getElementById('newPatch')?.addEventListener('click', () => this.run(() => this.newPatch()));
        this.document.addEventListener('click', event => {
            const link = event.target.closest('a[href]');
            if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || link.target || link.hasAttribute('download')) return;
            const url = new URL(link.href, this.window.location.href);
            if (url.origin !== this.window.location.origin) return;
            if (link.dataset.patchView) {
                event.preventDefault();
                this.navigate(link.dataset.patchView);
                return;
            }
            if (contentView(url)) {
                event.preventDefault();
                this.openContent(url);
                return;
            }
            const fromContent = contentView(this.window.location) && link.closest('#contentView');
            if (!fromContent && !link.closest('#playerPatchChoices, #patchLibrary')) return;
            if (!this.config.enabled && !this.cloudLoading && this.surface.dataset.serverCatalogue === 'public' && link.closest('#patchLibrary')) return;
            if (url.pathname === '/' && !url.hash && !url.search) {
                event.preventDefault();
                this.navigate('rack');
            } else if (parseCatalogueLocation(url)) {
                event.preventDefault();
                this.writeLocation(url.href);
                this.applyCatalogueLocation();
            } else if (isIntroductionDemoLocation(url)) {
                // Load the built-in demo through the same flow as Test patches,
                // preserving the live rack until unsaved changes are resolved.
                event.preventDefault();
                void this.run(() => this.openIntroductionDemo());
            } else if (url.pathname.startsWith('/patches/') && !url.search && !url.hash) {
                event.preventDefault();
                void this.run(() => {
                    const target = parsePatchLocation('', url.pathname);
                    const card = link.closest('[data-patch-id]');
                    if (card?.dataset.patchId === target.id && card.dataset.patchRevision) target.revision = Number(card.dataset.patchRevision);
                    return this.open(target);
                });
            } else {
                const patch = testPatchAt(url);
                if (patch) {
                    event.preventDefault();
                    void this.run(() => this.open({ ...patch, source: 'test', key: patch.name }));
                }
            }
        });
        this.content.surface?.addEventListener('submit', event => {
            const form = event.target;
            if (event.defaultPrevented || form.method !== 'get' || form.target) return;
            const url = new URL(form.action);
            if (url.origin !== this.window.location.origin || !parseCatalogueLocation(url)) return;
            event.preventDefault();
            url.search = new URLSearchParams(new this.window.FormData(form)).toString();
            this.writeLocation(url.href);
            this.applyCatalogueLocation();
        });
        this.document.getElementById('savePatch')?.addEventListener('click', () => { void this.openSave(); });
        this.document.getElementById('savePatchCopy')?.addEventListener('click', () => { void this.openSave({ copy: true }); });
        this.document.getElementById('savedPatchLink')?.addEventListener('click', () => this.run(() => this.share(this.active)));
        this.document.getElementById('savedPatchDetails')?.addEventListener('click', () => {
            if (this.active?.source !== 'cloud') return;
            const url = new URL(savedPatchUrl(this.active.id, this.window.location.origin));
            url.searchParams.set('view', 'details');
            this.window.location.assign(url.href);
        });
        this.document.getElementById('patchAccount')?.addEventListener('click', () => this.run(() => this.user ? this.signOut() : this.signIn()));
        this.document.getElementById('patchProfile')?.addEventListener('click', () => this.run(() => this.openProfile()));
        for (const event of ['input', 'change', 'pointerup', 'keyup']) this.document.addEventListener(event, () => queueMicrotask(() => this.updateActiveLabel()));
        const locationChanged = () => {
            const previousIndex = this.historyIndex;
            this.historyIndex = history.state?.rackHistoryIndex;
            if (this.handledLocation === this.window.location.href) return;
            const destination = this.window.location.href;
            const previous = this.view === 'rack' ? this.rackLocation : ['docs', 'introduction'].includes(this.view) ? this.contentLocation : this.catalogueLocations[this.view];
            this.handledLocation = destination;
            void this.run(() => this.loadLocation()).then(loaded => {
                if (loaded || !previous || this.window.location.href !== destination) return;
                // A cancelled Back/Forward must leave both entries available for a later visit.
                const delta = previousIndex - this.historyIndex;
                if (Number.isInteger(delta) && delta !== 0) {
                    this.handledLocation = previous;
                    history.go(delta);
                } else this.writeLocation(previous, 'replace');
            });
        };
        this.window.addEventListener('hashchange', locationChanged);
        this.window.addEventListener('popstate', locationChanged);
        this.window.addEventListener('beforeunload', event => { if (!this.redirecting && this.isDirty()) { event.preventDefault(); event.returnValue = ''; } });
        this.window.addEventListener('pagehide', () => {
            if (this.emailSignIn && this.emailSignIn.generation === this.loadGeneration) this.storeSignInDraft(this.emailSignIn.intent);
        });
        this.window.addEventListener('pageshow', event => {
            if (!event.persisted || !(isFirstPublicPage(this.catalogueState()) || this.view === 'mine')) return;
            // A restored document retains its old account. Show only the public
            // projection until the new session selects a single fresh list read.
            const session = this.config.enabled && !this.cloudLoading ? this.refreshSession({ refreshView: false }) : null;
            this.restoredSession = session;
            void this.fetchList(this.view === 'public', this.cursor, { session });
        });
        this.window.addEventListener('focus', () => { if (this.config.enabled && !this.restoredSession) void this.refreshSession(); });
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

    // Navigation chrome, labels and notices
    revealActiveTab() {
        const tab = this.document.querySelector('.patch-view-tabs [aria-current="page"], .patch-site-links [aria-current="page"]');
        if (!tab) return;
        const strip = this.app.inPlayerView ? tab.closest('.patch-nav-strip') : tab.parentElement;
        const bounds = strip.getBoundingClientRect();
        const item = tab.getBoundingClientRect();
        // Move only the horizontal tab strip, preserving the rack and gallery scroll positions.
        if (item.left < bounds.left) strip.scrollLeft -= bounds.left - item.left;
        else if (item.right > bounds.right) strip.scrollLeft += item.right - bounds.right;
    }

    isDirty(state = this.app.host.serializePatch()) { return snapshot(state) !== this.baseline; }

    setActive(record, baseline = snapshot(this.app.host.serializePatch())) {
        this.active = record;
        this.baseline = baseline;
        const input = this.document.getElementById('patchName');
        if (input && record?.name) input.value = record.name;
        this.updateActiveLabel();
        if (this.view === 'rack') this.updatePageMetadata();
    }

    updatePageMetadata() {
        if (LIBRARY_VIEWS[this.view]) {
            this.content.setRackMetadata(catalogueHead(this.catalogueState(), this.siteOrigin));
            return;
        }
        const location = new URL(this.rackLocation);
        const path = location.pathname;
        if (path.startsWith('/patches/')) {
            const id = path.split('/')[2];
            const record = this.active?.source === 'cloud' && this.active.id === id ? this.active : null;
            this.content.setRackMetadata(patchHead(record, this.siteOrigin, id));
        } else {
            const demo = playablePatchAt(location);
            const file = demo && playableCards[demo.name];
            this.content.setRackMetadata(file ? playableHead(demo, file, this.siteOrigin) : undefined);
        }
    }

    updateDocumentTitle() {
        if (this.view === 'rack' && this.surface?.dataset.serverPatch && !this.active) return;
        if (['docs', 'introduction'].includes(this.view)) {
            this.document.title = this.content.title || `${this.view === 'docs' ? 'Docs' : 'Introduction'} · Eurorack`;
            return;
        }
        const name = this.view === 'rack' ? this.app.getCurrentPatchName('') : LIBRARY_VIEWS[this.view][0];
        const isEmptyRack = this.view === 'rack' && !name && !this.active && this.app.state?.modules.size === 0;
        const title = isEmptyRack && this.content.homeTitle ? this.content.homeTitle : `${name || 'Untitled'} · Eurorack`;
        if (this.document.title !== title) this.document.title = title;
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

    writeLocation(url, mode = 'push') {
        const history = this.window.history;
        if (this.window.location.href !== url) {
            const index = history.state?.rackHistoryIndex ?? 0;
            if (mode === 'replace') history.replaceState({ ...history.state, rackHistoryIndex: index }, '', url);
            else history.pushState({ rackHistoryIndex: index + 1 }, '', url);
        }
        this.handledLocation = this.window.location.href;
        this.historyIndex = history.state?.rackHistoryIndex;
    }

    navigate(view) {
        if (view === this.view && !this.surface.dataset.serverPatch) return;
        if (this.view === 'rack' && !this.surface.dataset.serverPatch) this.rackLocation = this.window.location.href;
        if (view === 'rack') {
            this.loadGeneration++;
            this.writeLocation(this.rackLocation);
            this.show('rack');
            return;
        }
        this.writeLocation(this.catalogueLocations[view] || catalogueUrl({ view }, this.window.location.origin));
        this.applyCatalogueLocation();
    }

    openContent(url) {
        if (this.view === 'rack' && !this.surface.dataset.serverPatch) this.rackLocation = this.window.location.href;
        this.writeLocation(url.href);
        this.applyContentLocation();
    }

    applyContentLocation() {
        const view = contentView(this.window.location);
        if (!view) return false;
        this.loadGeneration++;
        this.contentLocation = this.window.location.href;
        this.show(view);
        return true;
    }

    navigateCatalogue(changes) {
        const filtersChanged = ['query', 'category', 'sort', 'period'].some(key => Object.hasOwn(changes, key));
        const state = { ...this.catalogueState(), ...(filtersChanged ? { cursor: null, localCursor: null } : {}), ...changes };
        if (state.sort !== 'popular') state.period = 'all';
        this.writeLocation(catalogueUrl(state, this.window.location.origin));
        this.applyCatalogueLocation();
    }

    applyCatalogueLocation() {
        const state = parseCatalogueLocation(this.window.location);
        if (!state) return false;
        this.loadGeneration++;
        Object.assign(this, state);
        this.category = state.category || '';
        this.searchDraft = state.query;
        const url = catalogueUrl(state, this.window.location.origin);
        this.writeLocation(url, 'replace');
        this.catalogueLocations[state.view] = url;
        this.show(state.view);
        this.surface.scrollTop = 0;
        return true;
    }

    show(view, { preserveFocus = false } = {}) {
        const nextPreloadLocation = ['public', 'mine'].includes(view) ? this.window.location.href : null;
        if (!nextPreloadLocation || nextPreloadLocation !== this.patchPreloadLocation) this.cloud.discardPreloadedPatch?.();
        this.patchPreloadLocation = nextPreloadLocation;
        this.previewStatus = '';
        this.view = view;
        this.renderGeneration++;
        this.observer?.disconnect();
        this.previewAbort?.abort();
        this.listAbort?.abort();
        const firstPublicPage = this.publicCatalogue && isFirstPublicPage(this.catalogueState());
        if (!firstPublicPage) {
            this.displayingPublicPage = false;
            // Opening a card shows the rack before committing its new URL.
            if (view !== 'rack' || !parseCatalogueLocation(this.window.location)) this.publicCatalogue?.preload?.();
        }
        if (LIBRARY_VIEWS[view]) this.lastCatalogueView = view;
        const isContent = view === 'docs' || view === 'introduction';
        if (!isContent) {
            this.content.hide();
            this.updatePageMetadata();
        }
        delete this.surface.dataset.serverPatch;
        const opening = this.document.getElementById('savedPatchLoadStatus');
        if (opening) {
            opening.remove();
            this.app.updateTransport();
        }
        this.updateDocumentTitle();
        this.document.body.classList.toggle('patch-library-open', view !== 'rack');
        const rack = this.document.getElementById('rackView') || this.document.querySelector('.app-container');
        if (rack) rack.hidden = view !== 'rack';
        if (this.app.cableSvg) this.app.cableSvg.style.visibility = view === 'rack' ? '' : 'hidden';
        this.surface.hidden = view === 'rack' || isContent;
        this.document.querySelectorAll('[data-patch-view], [data-content-view]').forEach(button => {
            if ((button.dataset.patchView || button.dataset.contentView) === view) button.setAttribute('aria-current', 'page');
            else button.removeAttribute('aria-current');
            const href = button.dataset.patchView === 'rack' ? this.rackLocation : this.catalogueLocations[button.dataset.patchView];
            if (href) button.href = href;
        });
        this.revealActiveTab();
        if (isContent) { void this.content.show(this.window.location); return; }
        if (view === 'rack') {
            requestAnimationFrame(() => this.app.inPlayerView ? this.app.player?.fit() : this.app.renderAllCables());
            return;
        }
        if (view === 'public') {
            // The direct HTML response already contains public rows. Wait for
            // the account to select the correct validator for this visit.
            const serverPage = firstPublicPage && this.cloudLoading && this.serverCatalogueLocation === this.window.location.href;
            if (serverPage) this.serverPublicGeneration = this.renderGeneration;
            void this.fetchList(true, this.cursor, { preserveFocus, session: serverPage ? this.ready : null });
        } else if (view === 'mine' && this.user && !this.cloudLoading) {
            void this.fetchList(false, this.cursor, { preserveFocus });
        } else {
            this.render({ preserveFocus });
        }
    }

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
    async confirmReplace({ signal, startingNew = false } = {}) {
        if (signal?.aborted) return false;
        const state = this.app.host.serializePatch();
        const dirty = this.isDirty(state);
        if (!dirty) {
            if (!startingNew) return true;
            const name = this.document.getElementById('patchName')?.value.trim();
            if (!this.active && !state.modules.length && !name) return true;
        }
        const answer = await this.choose(
            dirty ? 'Unsaved rack changes' : 'Start a new patch?',
            startingNew ? 'Save this rack before starting a new patch?' : 'Save this rack before opening another patch?',
            [['cancel', 'Cancel'], ['discard', 'Discard changes'], ['save', 'Save']],
            { signal }
        );
        if (answer === 'discard') return true;
        if (answer === 'save') {
            const saved = await this.openSave();
            return saved && !this.isDirty();
        }
        return false;
    }

    async replaceState(state, record = null, { skipPrompt = false, beforeApply = null, edit = false, signal, startingNew = false } = {}) {
        if (this.replacing) throw new Error('A patch is still opening.');
        this.replacing = true;
        const request = ++this.loadGeneration;
        const account = this.accountGeneration;
        try {
            if (!skipPrompt && !await this.confirmReplace({ signal, startingNew })) return false;
            if (record?.source === 'cloud' && account !== this.accountGeneration) return false;
            await this.app.loadPatchState(state, { managed: true, beforeApply, signal });
            const name = startingNew && this.document.getElementById('patchName');
            if (name) name.value = '';
            // Code applies are edits to the open patch, just like changing modules by hand.
            // Keep its saved identity/baseline so these changes remain unsaved and credited.
            if (edit) this.updateActiveLabel();
            else this.setActive(record?.source === 'cloud' && account !== this.accountGeneration ? null : record);
            if (request === this.loadGeneration) this.show('rack');
            return true;
        } finally { this.replacing = false; }
    }

    async newPatch() {
        const history = this.view === 'rack' ? 'replace' : 'push';
        const empty = new RackState().serializePatch(this.app.host.registry);
        if (!await this.replaceState(empty, null, { startingNew: true })) return false;
        this.setLocation(null, history);
        return true;
    }

    async open(record, { updateLocation = true, history = this.view === 'rack' ? 'replace' : 'push' } = {}) {
        if (this.replacing) throw new Error('A patch is still opening.');
        const request = ++this.loadGeneration;
        const account = this.accountGeneration;
        let loaded = record;
        if (record.source === 'cloud') {
            try {
                const opening = this.cloud.get(record.id, record.revision);
                this.cloud.discardPreloadedPatch?.();
                loaded = { ...await opening, source: 'cloud' };
            } catch (error) {
                if (request !== this.loadGeneration || account !== this.accountGeneration) return false;
                throw error;
            }
        } else this.cloud.discardPreloadedPatch?.();
        if (request !== this.loadGeneration || account !== this.accountGeneration) return false;
        const success = await this.replaceState(loaded.state, loaded);
        if (success && updateLocation) {
            if (loaded.source === 'test' || loaded.source === 'demo') {
                const url = new URL('/', this.window.location.origin);
                url.searchParams.set(loaded.source, loaded.key || loaded.name);
                this.setRackLocation(url.href, history);
            } else this.setLocation(loaded.source === 'cloud' ? loaded.id : null, history);
        }
        return success;
    }

    setLocation(id, history = 'replace') {
        const url = new URL(id ? savedPatchUrl(id, this.window.location.origin) : '/', this.window.location.origin);
        this.setRackLocation(url.href, history);
    }

    setRackLocation(url, history = 'replace') {
        this.rackLocation = url;
        const tab = this.document.querySelector('a[data-patch-view="rack"]');
        if (tab) tab.href = url;
        if (this.view === 'rack') {
            this.writeLocation(url, history);
            this.publicCatalogue?.preload?.();
            this.updatePageMetadata();
        }
    }

    async openIntroductionDemo(options = {}) {
        const request = ++this.loadGeneration;
        const { default: patch } = await import('../config/patches/demo-introduction.js');
        if (request !== this.loadGeneration) return false;
        return this.open({ ...patch, source: 'demo', key: 'introduction' }, options);
    }

    async loadLocation() {
        if (this.applyContentLocation()) return true;
        if (this.applyCatalogueLocation()) return true;
        const href = this.window.location.href;
        if (href === this.rackLocation && this.view !== 'rack') {
            this.loadGeneration++;
            this.show('rack');
            return true;
        }
        if (isIntroductionDemoLocation(this.window.location)) return this.openIntroductionDemo({ history: 'replace' });
        const testPatch = testPatchAt(this.window.location);
        if (testPatch) return this.open({ ...testPatch, source: 'test', key: testPatch.name }, { history: 'replace' });
        const location = parsePatchLocation(this.window.location.hash, this.window.location.pathname);
        if (location?.source === 'cloud') {
            try {
                return await this.open(location, { history: 'replace' });
            } catch (error) {
                if (href !== this.window.location.href) return false;
                const status = this.document.getElementById('savedPatchLoadStatus');
                if (!status || this.surface.dataset.serverPatch !== location.id) throw error;
                status.hidden = false;
                status.textContent = error.status === 404 ? 'Patch unavailable. ' : 'Could not open this patch. ';
                const retry = element(this.document, 'a', 'Reload rack');
                retry.href = href;
                status.append(retry);
                if (error.status === 404) {
                    await this.ready; // Only the recovery action depends on sign-in availability.
                    if (retry.isConnected && href === this.window.location.href && this.surface.dataset.serverPatch === location.id && !this.user && this.config.authEnabled) {
                        retry.before(this.button('Sign in', () => this.run(() => this.signIn())), ' ');
                    }
                }
                return false;
            }
        }
        if (location?.source === 'local') {
            const record = this.local.list().find(patch => patch.id === location.id);
            if (!record) throw new Error('This patch is not saved in this browser.');
            const success = await this.open(record, { updateLocation: false });
            if (success) this.rackLocation = href;
            return success;
        }
        if (location?.source === 'snapshot') {
            const success = await this.app.loadPatchFromUrlHash();
            if (success) this.rackLocation = href;
            return success;
        }
        this.loadGeneration++;
        this.rackLocation = href;
        this.show('rack');
        return true;
    }

    choose(title, message, choices, options) { return openChoiceDialog(this, title, message, choices, options); }
    openSave(options) { return openSaveDialog(this, options); }
    exportRecord(record) { return exportPatchRecord(this, record); }

    async toggleVisibility(record) {
        const account = this.accountGeneration;
        if (record.visibility === 'private' && (!record.previewId || record.requiresSaveBeforePublish || (record.provenance?.parentId && !record.savedAfterCopyAt))) {
            return this.openSave({ record, fromEditor: false, destination: 'cloud', publish: true });
        }
        const next = record.visibility === 'public' ? 'private' : 'public';
        if (next === 'public' && await this.choose('Make public?', 'Anyone can open and copy this patch.', [['cancel', 'Cancel'], ['publish', 'Make public']]) !== 'publish') return false;
        const saved = { ...await this.cloud.visibility(record.id, { expectedRevision: record.revision, visibility: next }), source: 'cloud' };
        if (account !== this.accountGeneration) return false;
        this.applySavedToLists(saved.id, saved);
        if (this.active?.id === record.id) this.setActive(saved, this.baseline);
        this.notice(next === 'public' ? 'Made public.' : 'Made private.');
        this.show(this.view);
        return true;
    }

    async remove(record) {
        const account = this.accountGeneration;
        if (await this.choose('Delete patch?', `Delete “${record.name}”? This cannot be undone.`, [['cancel', 'Cancel'], ['delete', 'Delete']]) !== 'delete') return false;
        if (record.source === 'cloud') {
            await this.cloud.remove(record.id, record.revision);
            if (account !== this.accountGeneration) return false;
            this.applySavedToLists(record.id, null);
        } else this.local.remove(record.key);
        if (this.active?.source === record.source && (record.source === 'cloud' ? this.active.id === record.id : this.active.key === record.key)) this.setActive(null, snapshot({}));
        this.show(this.view);
        return true;
    }

    async share(record) {
        await this.app.writeClipboardText(savedPatchUrl(record.id, this.window.location.origin));
        this.notice('Link copied.');
    }
}
