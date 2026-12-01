import { TEST_PATCHES } from '../config/test-patches.js';
import { buildDemoEntries, MODULE_DEMOS } from '../config/module-demos.js';
import { CATEGORY_LABELS, CATEGORY_ORDER } from '../rack/module-manifest.js';
import { RackState } from '../app/rack-state.js';
import { CloudClient, newRequestId, parsePatchLocation, savedPatchUrl, rackPatchUrl, uploadThemedPreview } from '../patches/cloud-client.js';
import { setupPatchCardPreload } from '../patches/patch-card-preload.js';
import { isFirstPublicPage } from '../patches/public-catalogue.js';
import { LocalPatchStore } from '../patches/local-patch-store.js';
import { parseCatalogueLocation, catalogueUrl, paginateLocalPatches, updateNewestPage } from '../patches/catalogue-state.js';
import { patchHead, catalogueHead } from '../patches/page-metadata.js';
import { isIntroductionDemoLocation, playableHead, playablePatchAt, testPatchAt } from '../patches/playable-demos.js';
import { ContentViews, contentView } from './content-views.js';
import { openProfileDialog } from './profile-dialog.js';
import { chooseSignIn, emailSentNotice } from './sign-in-dialog.js';

export const DRAFT_KEY = 'eurorack-login-draft-v1';
export { isIntroductionDemoLocation, testPatchAt } from '../patches/playable-demos.js';
const playableCards = typeof __EURORACK_DEMO_CARDS__ === 'undefined' ? {} : __EURORACK_DEMO_CARDS__;

const demoEntries = buildDemoEntries(TEST_PATCHES);
const LIBRARY_VIEWS = {
    mine: ['My patches', 'Saved in this browser or your account.'],
    public: ['Public patches', 'Shared patches to play and copy.'],
    tests: ['Module demos', 'Explore the built-in modules with a listening guide, a panel reference and a patch you can play.']
};
const snapshot = state => JSON.stringify(state);
const clone = value => JSON.parse(JSON.stringify(value));
const needsPreviewWork = record => !record.images?.dark?.thumbnail || record.needsPreviewCheck;
const sourceLabel = record => ({ test: 'Test patch', demo: 'Demo patch', local: 'This browser', cloud: record.visibility === 'public' ? 'Public' : 'Private' }[record.source] || 'Unsaved rack');
const listKey = options => JSON.stringify([options.publicOnly, options.cursor, options.query, options.sort, options.period]);
const defaultList = publicOnly => ({ publicOnly, cursor: null, query: '', ...(publicOnly ? { sort: 'newest', period: 'all' } : {}) });

const MAX_PREVIEW_BACKFILL_ATTEMPTS = 6;
const plural = (count, singular, many = `${singular}s`) => `${count} ${count === 1 ? singular : many}`;

// Browser sessionStorage may throw SecurityError or QuotaExceededError in restricted contexts.
function readSessionItem(win, key) {
    try { return win?.sessionStorage?.getItem(key) ?? null; }
    catch { return null; }
}
function writeSessionItem(win, key, value) {
    try { win?.sessionStorage?.setItem(key, value); return true; }
    catch (error) {
        console.warn('Could not save draft to sessionStorage', { name: error?.name || 'Error' });
        return false;
    }
}
function removeSessionItem(win, key) {
    try { win?.sessionStorage?.removeItem(key); }
    catch { /* Storage unavailable. */ }
}

function element(document, tag, text, className) {
    const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (className) node.className = className; return node;
}

export class PatchLibrary {
    constructor({ app, cloud = new CloudClient(), publicCatalogue = null, local = new LocalPatchStore(), createId = newRequestId, previewLoader = () => import('../patches/patch-preview.js') }) {
        this.app = app; this.document = app.document; this.window = this.document.defaultView;
        this.cloud = cloud; this.local = local; this.createId = createId; this.previewLoader = previewLoader;
        this.publicCatalogue = publicCatalogue;
        this.viewerPages = new Map(); this.viewerReads = new Map();
        this.active = null; this.baseline = snapshot(app.host.serializePatch()); this.view = 'rack';
        this.config = { enabled: false }; this.user = null; this.accountGeneration = 0; this.loadGeneration = 0; this.renderGeneration = 0;
        this.sessionRequest = 0; this.profileGeneration = 0;
        this.accountPatches = []; this.publicPatches = []; this.query = ''; this.replacing = false; this.listRequests = { public: 0, account: 0 };
        this.sort = 'newest'; this.period = 'all'; this.cursor = null; this.localCursor = null;
        this.listPages = { public: {}, account: {} }; this.listLoading = {}; this.listErrors = {};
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
                event.preventDefault(); this.navigate(link.dataset.patchView); return;
            }
            if (contentView(url)) {
                event.preventDefault(); this.openContent(url); return;
            }
            const fromContent = contentView(this.window.location) && link.closest('#contentView');
            if (!fromContent && !link.closest('#playerPatchChoices, #patchLibrary')) return;
            if (!this.config.enabled && !this.cloudLoading && this.surface.dataset.serverCatalogue === 'public' && link.closest('#patchLibrary')) return;
            if (url.pathname === '/' && !url.hash && !url.search) {
                event.preventDefault(); this.navigate('rack');
            } else if (parseCatalogueLocation(url)) {
                event.preventDefault(); this.writeLocation(url.href); this.applyCatalogueLocation();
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
    async initializeCloud() {
        this.cloudLoading = true;
        try {
            this.config = await this.cloud.configuration();
            if (this.config.enabled) await this.refreshSession({ refreshView: false });
        } finally { this.cloudLoading = false; }
        this.updateAccount();
        if (this.view === 'public' && this.startupPublicGeneration === this.renderGeneration &&
            (!this.user || this.serverPublicGeneration === this.renderGeneration)) {
            if (this.config.enabled || this.config.unavailable) {
                // The initial visit already started the anonymous read while discovering the account.
                if (!this.listLoading.public) {
                    this.render({ previewImages: this.captureCloudPreviews() });
                    if (this.config.imagesEnabled && !this.listErrors.public) void this.fillCloudPreviews(this.publicPatches, this.listAbort.signal);
                }
                return;
            }
            this.displayingPublicPage = false;
            this.setListPage('public', null); this.listLoading.public = false; this.listErrors.public = null;
            this.serverCatalogueLocation = null;
            this.publicCatalogue.invalidate();
        }
        if (this.view !== 'rack') this.show(this.view, { preserveFocus: true });
    }
    async refreshSession({ refreshView = true } = {}) {
        const request = ++this.sessionRequest, account = this.accountGeneration;
        try {
            const { user } = await this.cloud.me();
            if (request !== this.sessionRequest || account !== this.accountGeneration) return;
            const changed = (this.user?.id || null) !== (user?.id || null);
            const renamed = !changed && this.user?.name !== user?.name;
            // The first session response and the startup patch GET use the same browser credentials.
            // Later account transitions invalidate reads and cached user-specific controls.
            const firstSession = this.cloudLoading && !this.sessionKnown && !this.user;
            this.sessionKnown = true;
            if (changed && !firstSession) {
                this.clearViewerLists();
                this.displayingPublicPage = false;
                this.publicCatalogue?.invalidate();
                this.closeProfile?.();
                this.accountGeneration++; this.cloud.cancel(); this.accountPatches = []; this.publicPatches = [];
                this.listPages = { public: {}, account: {} }; this.listLoading = {}; this.listErrors = {};
                void this.previewLoader().then(module => module.clearPatchPreviewCache?.()).catch(() => {});
                if (this.active?.source === 'cloud' && this.user) this.setActive(null, this.baseline);
            }
            this.user = user; this.updateAccount();
            if (refreshView && changed && this.surface && this.view !== 'rack') this.show(this.view, { preserveFocus: true });
            else if (refreshView && renamed) await this.refreshAttribution();
            if (changed && user && this.emailSignIn) {
                const pending = this.emailSignIn;
                this.emailSignIn = null;
                if (pending.generation === this.loadGeneration) {
                    if (pending.intent) await this.resumeSignInIntent(pending.intent);
                    else if (!this.active && !this.isDirty() && parsePatchLocation(this.window.location.hash, this.window.location.pathname)?.source === 'cloud') await this.loadLocation();
                }
            }
        } catch (error) { if (request === this.sessionRequest && account === this.accountGeneration && error.name !== 'AbortError') this.notice(error.message); }
    }
    updateAccount() {
        const button = this.document.getElementById('patchAccount');
        if (button) {
            button.textContent = this.user ? 'Sign out' : 'Sign in'; button.title = this.user ? `Signed in as ${this.user.name}` : 'Sign in to your account';
        }
        const profile = this.document.getElementById('patchProfile'); if (profile) profile.hidden = !this.user;
        this.revealActiveTab();
        this.document.querySelectorAll('[data-profile-name]').forEach(node => { node.textContent = this.user ? `By ${this.user.name}` : ''; });
    }
    revealActiveTab() {
        const tab = this.document.querySelector('.patch-view-tabs [aria-current="page"], .patch-site-links [aria-current="page"]');
        if (!tab) return;
        const strip = this.app.inPlayerView
            ? tab.closest('.patch-nav-strip') : tab.parentElement;
        const bounds = strip.getBoundingClientRect(), item = tab.getBoundingClientRect();
        // Move only the horizontal tab strip, preserving the rack and gallery scroll positions.
        if (item.left < bounds.left) strip.scrollLeft -= bounds.left - item.left;
        else if (item.right > bounds.right) strip.scrollLeft += item.right - bounds.right;
    }
    async refreshAttribution() {
        const generation = ++this.profileGeneration, account = this.accountGeneration, active = this.active;
        this.displayingPublicPage = false;
        this.publicCatalogue?.invalidate();
        this.clearViewerLists();
        // Profile credits can change without a patch revision bump.
        this.cloud.discardSavedPatches?.();
        this.cloud.reconcilePatchList?.([]);
        this.listRequests.public++; this.listRequests.account++;
        this.accountPatches = []; this.publicPatches = [];
        this.listPages = { public: {}, account: {} }; this.listLoading = {}; this.listErrors = {};
        const requests = [];
        if (active?.source === 'cloud') requests.push(this.cloud.get(active.id).then(record => {
            if (generation !== this.profileGeneration || account !== this.accountGeneration || active !== this.active) return;
            // Refresh credits only: the editor may contain unsaved content and its
            // saved revision must still detect concurrent patch edits.
            this.active = { ...active, authorName: record.authorName, provenance: { ...active.provenance,
                originalCreatorName: record.provenance?.originalCreatorName, parentCreatorName: record.provenance?.parentCreatorName } };
            if (this.view === 'rack') this.updatePageMetadata();
        }));
        if (this.view === 'public' || this.view === 'mine') requests.push(this.fetchList(this.view === 'public', this.cursor, { preservePreviews: true }));
        await Promise.allSettled(requests);
    }
    openProfile() { return openProfileDialog(this); }
    isDirty(state = this.app.host.serializePatch()) { return snapshot(state) !== this.baseline; }
    setActive(record, baseline = snapshot(this.app.host.serializePatch())) {
        this.active = record; this.baseline = baseline;
        const input = this.document.getElementById('patchName'); if (input && record?.name) input.value = record.name;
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
        const share = this.document.getElementById('savedPatchLink'); if (share) share.hidden = this.active?.source !== 'cloud';
        const details = this.document.getElementById('savedPatchDetails'); if (details) details.hidden = this.active?.source !== 'cloud';
    }
    notice(message, actions = []) {
        const node = this.document.getElementById('patchNotice'); if (!node) return;
        const opener = this.document.activeElement;
        node.replaceChildren(element(this.document, 'p', message)); node.hidden = false;
        for (const [label, action] of actions) node.append(this.button(label, () => this.run(action)));
        node.append(this.button('Dismiss', () => {
            const focusedInside = node.contains(this.document.activeElement);
            node.hidden = true;
            if (focusedInside && opener?.isConnected && opener !== this.document.body && typeof opener.focus === 'function') opener.focus();
        }));
    }
    async run(action) {
        try { return await action(); } catch (error) {
            if (error.name !== 'AbortError') {
                const actions = this.app.state?.modules?.size ? [['Export rack', () => this.app.exportCurrentPatchToFile()]] : [];
                this.notice(error?.message || 'The action could not be completed. Try again.', actions);
            }
            return false;
        }
    }
    button(label, handler, className) {
        const button = element(this.document, 'button', label, className); button.type = 'button';
        button.addEventListener('click', handler); return button;
    }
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
            this.writeLocation(this.rackLocation); this.show('rack'); return;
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
        this.writeLocation(url, 'replace'); this.catalogueLocations[state.view] = url;
        this.show(state.view); this.surface.scrollTop = 0;
        return true;
    }
    show(view, { preserveFocus = false } = {}) {
        const nextPreloadLocation = ['public', 'mine'].includes(view) ? this.window.location.href : null;
        if (!nextPreloadLocation || nextPreloadLocation !== this.patchPreloadLocation) this.cloud.discardPreloadedPatch?.();
        this.patchPreloadLocation = nextPreloadLocation;
        this.previewStatus = '';
        this.view = view; this.renderGeneration++; this.observer?.disconnect(); this.previewAbort?.abort();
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
            if ((button.dataset.patchView || button.dataset.contentView) === view) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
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
        }
        else if (view === 'mine' && this.user && !this.cloudLoading) void this.fetchList(false, this.cursor, { preserveFocus });
        else this.render({ preserveFocus });
    }
    render({ preserveFocus = true, previewImages } = {}) {
        if (!this.surface || !LIBRARY_VIEWS[this.view]) return;
        if (this.serverCatalogueLocation === this.window.location.href && this.surface.dataset.serverCatalogue === this.view) {
            // The server form can already be in use while the instrument is starting.
            const query = this.surface.querySelector('input[name="q"]');
            if (query && query.value !== query.defaultValue) this.searchDraft = query.value;
            preserveFocus = true;
            if (this.view === 'public' && !this.displayingPublicPage && (this.cloudLoading || this.listLoading.public || this.listErrors.public || !this.config.enabled)) {
                this.surface.setAttribute('aria-busy', String(!!(this.cloudLoading || this.listLoading.public)));
                return;
            }
        }
        this.serverCatalogueLocation = null;
        delete this.surface.dataset.serverCatalogue;
        const focused = preserveFocus && this.surface.contains(this.document.activeElement) ? this.document.activeElement : null;
        const focusName = ['q', 'category', 'sort', 'period'].includes(focused?.name) ? focused.name : null;
        const searchDraft = focusName === 'q' ? { value: focused.value, start: focused.selectionStart, end: focused.selectionEnd } : null;
        this.observer?.disconnect(); this.previewAbort?.abort(); this.previewAbort = new AbortController(); this.surface.replaceChildren();
        const [title, intro] = LIBRARY_VIEWS[this.view];
        const header = element(this.document, 'header', undefined, 'patch-library-header');
        const heading = element(this.document, 'div'); heading.append(element(this.document, 'h1', title), element(this.document, 'p', intro, 'patch-library-intro')); header.append(heading);
        const controls = element(this.document, 'div', undefined, 'patch-library-controls');
        const form = element(this.document, 'form', undefined, 'patch-library-search'); const input = element(this.document, 'input'); input.type = 'search'; input.name = 'q'; input.maxLength = 100; input.placeholder = `Search ${title.toLowerCase()}`; input.setAttribute('aria-label', input.placeholder); input.value = this.searchDraft ?? this.query;
        input.addEventListener('input', () => { this.searchDraft = input.value; });
        const button = element(this.document, 'button', 'Search'); button.type = 'submit'; form.append(input, button);
        form.addEventListener('submit', event => { event.preventDefault(); this.navigateCatalogue({ query: input.value.trim().slice(0, 100) }); }); controls.append(form);
        if (this.view === 'public' || this.view === 'tests') {
            const filters = element(this.document, 'div', undefined, 'patch-library-filters');
            const select = (labelText, name, options, value) => {
                const label = element(this.document, 'label', labelText); const field = element(this.document, 'select'); field.name = name;
                for (const [key, text] of options) { const option = element(this.document, 'option', text); option.value = key; field.append(option); }
                field.value = value; label.append(field); filters.append(label);
                field.addEventListener('change', () => this.navigateCatalogue({ [name]: field.value }));
            };
            if (this.view === 'tests') {
                const available = new Set(MODULE_DEMOS.map(guide => this.app.host.registry?.get(guide.id)?.category));
                const options = CATEGORY_ORDER.filter(key => available.has(key)).map(key => [key, CATEGORY_LABELS[key]]);
                select('Module family', 'category', [['', 'All families'], ...options], this.category || '');
            } else {
                select('Sort by', 'sort', [['newest', 'Newest'], ['popular', 'Most popular']], this.sort);
                if (this.sort === 'popular') select('Time period', 'period', [['all', 'All time'], ['day', 'Past day'], ['week', 'Past week'], ['month', 'Past month'], ['year', 'Past year']], this.period);
            }
            controls.append(filters);
        }
        header.append(controls);
        this.surface.append(header);
        if (this.view === 'tests') {
            const records = this.category ? demoEntries.filter(record => record.guide && this.app.host.registry?.get(record.guide.id)?.category === this.category) : demoEntries;
            this.localSection('Guides and demo patches', records, 'tests', 'cursor');
        }
        if (this.view === 'mine') {
            try { this.localSection('This browser', this.local.list(), 'local', 'localCursor'); }
            catch (error) { this.section('This browser', [], error.message); }
            this.cloudSection('My account', 'account', this.user ? this.query ? 'No matching patches.' : 'No patches saved to your account.' : this.config.enabled ? 'Sign in to save patches across devices.' : 'Account saving is unavailable. Try again later.', previewImages);
        }
        if (this.view === 'public') this.cloudSection('Shared racks', 'public', this.config.enabled || this.displayingPublicPage ? this.query ? 'No matching patches.' : 'No public patches yet.' : 'Public patches are unavailable. Try again later.', previewImages);
        this.surface.setAttribute('aria-busy', String(!!((this.cloudLoading && ['public', 'mine'].includes(this.view)) || this.listLoading[this.view === 'public' ? 'public' : this.view === 'mine' ? 'account' : 'tests'])));
        const footer = element(this.document, 'footer', undefined, 'patch-library-footer');
        const legal = element(this.document, 'nav'); legal.setAttribute('aria-label', 'Legal');
        legal.append(element(this.document, 'span', 'Eurorack · A modular synthesizer in your browser', 'footer-about'));
        for (const [path, label] of [['/privacy-policy', 'Privacy'], ['/terms-of-service', 'Terms']]) {
            const link = element(this.document, 'a', label); link.href = path; link.target = '_blank'; link.rel = 'noopener noreferrer'; legal.append(link);
        }
        footer.append(legal); this.surface.append(footer);
        if (focusName) {
            const field = this.surface.querySelector(`[name="${focusName}"]`);
            if (field && searchDraft) { field.value = searchDraft.value; field.setSelectionRange(searchDraft.start, searchDraft.end); }
            field?.focus({ preventScroll: true });
        }
    }
    localSection(title, records, kind, cursorKey) {
        try {
            const page = paginateLocalPatches(records, { query: this.query, category: kind === 'tests' ? this.category : '', cursor: this[cursorKey], kind });
            this.section(title, page.patches, this.query ? 'No matching patches.' : kind === 'local' ? 'No patches saved in this browser.' : 'No patches found.', page, cursorKey);
            if (kind === 'local' && page.patches.length) void this.cacheLocalListPreviews(page.patches, this.previewAbort.signal);
        } catch (error) {
            const section = this.section(title, [], error.message);
            if (error.code === 'invalid_cursor') section.append(this.pageLink('First page', cursorKey, null));
        }
    }
    async cacheLocalListPreviews(records, signal) {
        const preview = await this.previewLoader().catch(() => null);
        if (!preview) return;
        for (const record of records) {
            if (signal.aborted) return;
            try { await preview.cacheLocalPatchPreviews(record.state); }
            catch { /* A patch that cannot render should not hold up the page. */ }
        }
    }
    cloudSection(title, list, empty, previewImages) {
        const error = this.listErrors[list];
        const loading = !(list === 'public' && this.displayingPublicPage) && (this.cloudLoading || this.listLoading[list]);
        const section = this.section(title, this[`${list}Patches`], error ? 'Could not load patches. Try again.' : loading ? 'Loading patches…' : empty, this.listPages[list], 'cursor', previewImages);
        const status = element(this.document, 'p', this.previewStatus || '', 'patch-preview-status');
        status.setAttribute('role', 'status'); status.hidden = !this.previewStatus;
        // Repair progress is announced without moving the gallery readers are browsing.
        section.append(status);
        if (error) {
            if (this[`${list}Patches`].length) {
                const stale = element(this.document, 'p', list === 'public' ? 'Showing the saved public list. Could not refresh patches.' : 'Showing your saved list. Could not refresh patches.');
                stale.setAttribute('role', 'status'); status.after(stale);
            }
            section.append(this.button('Try again', () => this.fetchList(list === 'public')));
            if (this.cursor) section.append(this.pageLink('First page', 'cursor', null));
        } else if (this.cursor && !loading && !this[`${list}Patches`].length && (list === 'public' || this.user)) {
            section.append(this.pageLink('First page', 'cursor', null));
        }
    }
    pageLink(label, cursorKey, cursor, relation) {
        const link = element(this.document, 'a', label, 'patch-button');
        if (relation) link.rel = relation;
        link.href = catalogueUrl({ ...this.catalogueState(), [cursorKey]: cursor }, this.window.location.origin);
        link.addEventListener('click', event => {
            if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            event.preventDefault(); this.navigateCatalogue({ [cursorKey]: cursor });
        });
        return link;
    }
    section(title, records, empty, page = {}, cursorKey = 'cursor', previewImages) {
        const section = element(this.document, 'section', undefined, 'patch-library-section'); section.append(element(this.document, 'h2', `${title}${records.length ? ` · ${records.length}` : ''}`));
        if (!records.length) section.append(element(this.document, 'p', empty, 'patch-empty'));
        else { const grid = element(this.document, 'div', undefined, 'patch-grid'); records.forEach(record => grid.append(this.entry(record, previewImages))); section.append(grid); }
        if (page.previousCursor || page.nextCursor) {
            const navigation = element(this.document, 'nav', undefined, 'patch-pagination'); navigation.setAttribute('aria-label', `${title} pages`);
            if (page.previousCursor) navigation.append(this.pageLink('Previous', cursorKey, page.previousCursor, 'prev'));
            if (page.nextCursor) navigation.append(this.pageLink('Next', cursorKey, page.nextCursor, 'next'));
            section.append(navigation);
        }
        this.surface.append(section); return section;
    }
    entry(record, previewImages) {
        const card = element(this.document, 'article', undefined, 'patch-entry'); card.dataset.patchName = record.name; card.dataset.patchSource = record.source; if (record.id) card.dataset.patchId = record.id;
        if (record.revision) card.dataset.patchRevision = record.revision;
        if (record.guide) card.dataset.moduleGuide = record.guide.id;
        if (record.visibility) card.dataset.patchVisibility = record.visibility;
        const href = record.guide ? `/docs/modules/${record.guide.id}`
            : record.source === 'cloud' && record.visibility === 'public' ? `/patches/${encodeURIComponent(record.id)}` : null;
        const frame = element(this.document, href ? 'a' : 'div', undefined, 'patch-preview-frame');
        if (href) {
            frame.href = href;
            frame.setAttribute('aria-label', record.guide ? `Read the ${record.guide.title} guide` : `Open ${record.name} in rack`);
            frame.tabIndex = -1; // The title is the keyboard link to the same destination.
        }
        frame.append(element(this.document, 'span', 'Rack preview', 'patch-preview-placeholder'));
        if (record.images?.thumbnail) this.showCloudPreview(frame, record, previewImages?.get(record.id));
        else if (record.state) this.observePreview(frame, record);
        card.append(frame);
        const caption = element(this.document, 'div', undefined, 'patch-entry-caption'); const meta = element(this.document, 'div', undefined, 'patch-entry-meta');
        const category = record.guide && this.app.host.registry?.get(record.guide.id)?.category;
        meta.append(element(this.document, 'span', CATEGORY_LABELS[category] || sourceLabel(record)), element(this.document, 'span', plural(record.moduleCount ?? record.state?.modules?.length ?? 0, 'module')));
        const title = element(this.document, 'h3');
        if (href) {
            const link = element(this.document, 'a', record.guide?.title || record.name);
            link.href = href;
            title.append(link);
        } else title.textContent = record.name;
        caption.append(meta, title);
        if (record.authorName) caption.append(element(this.document, 'p', `${record.canEdit ? 'By you' : `By ${record.authorName}`}`));
        const description = record.guide?.intro || record.description;
        if (description) caption.append(element(this.document, 'p', description));
        if (this.view === 'public' && this.sort === 'popular' && this.period !== 'all' && Number.isInteger(record.popularityCount)) {
            caption.append(element(this.document, 'p', `${plural(record.popularityCount, 'thumbs-up')} in the past ${this.period}.`, 'patch-popularity'));
        }
        if (record.provenance?.parentId) {
            caption.append(element(this.document, 'p', `Original by ${record.provenance.originalCreatorName}${record.source === 'local' ? ' (imported credit)' : ''}`));
            if (record.provenance.parentAvailable && record.source === 'cloud') { const link = element(this.document, 'a', 'Source patch'); link.href = `/patches/${encodeURIComponent(record.provenance.parentId)}`; caption.append(link); }
        }
        card.append(caption);
        const actions = element(this.document, 'div', undefined, 'patch-entry-actions');
        actions.append(this.button('Open in rack', () => this.run(() => this.open(record)), 'primary'), this.button('Save a copy', () => this.run(() => this.openSave({ copy: true, record, fromEditor: false })), 'patch-manage'));
        if (record.source === 'cloud') {
            actions.append(this.button('Copy URL', () => this.run(() => this.share(record))));
            if (record.visibility === 'public') {
                const like = this.button(`Thumbs up · ${record.likeCount || 0}`, () => this.run(async () => {
                    if (!this.user) return this.signIn({ action: 'like', id: record.id });
                    like.disabled = true;
                    try { Object.assign(record, await this.cloud.like(record.id, !record.likedByMe)); like.textContent = `Thumbs up · ${record.likeCount}`; like.setAttribute('aria-pressed', String(record.likedByMe)); }
                    finally { like.disabled = false; }
                }));
                like.setAttribute('aria-pressed', String(!!record.likedByMe));
                like.disabled = !!record.canEdit || !!record.awaitingPermissions || !!(this.displayingPublicPage && (this.cloudLoading || this.restoredSession || this.config.unavailable || this.user || this.listErrors.public));
                actions.append(like);
            }
            if (record.canEdit) actions.append(this.button(record.visibility === 'public' ? 'Make private' : 'Make public', () => this.run(() => this.toggleVisibility(record)), 'patch-manage'));
        }
        if (record.source === 'local') actions.append(this.button('Export JSON', () => this.exportRecord(record), 'patch-manage'));
        if (record.source === 'local' && this.user) actions.append(this.button('Save to account', () => this.run(() => this.openSave({ record, fromEditor: false, destination: 'cloud' })), 'patch-manage'));
        if (record.source === 'local' || record.canEdit) actions.append(this.button('Delete', () => this.run(() => this.remove(record)), 'patch-manage'));
        card.append(actions); return card;
    }
    showCloudPreview(frame, record, previous) {
        const images = this.app.themeMode === 'dark' ? record.images.dark ?? record.images : record.images;
        const reuse = previous?.url === images.thumbnail && previous.visibility === record.visibility;
        const img = reuse ? previous.image : frame.querySelector('img') || element(this.document, 'img');
        img.alt = `Rack for ${record.name}`; img.loading = 'lazy'; img.decoding = 'async';
        const signal = this.previewAbort.signal;
        const sources = [images.thumbnail, images.thumbnail];
        if (images.thumbnail !== record.images.thumbnail) sources.push(record.images.thumbnail);
        let attempt = 0;
        const failed = () => {
            if (signal.aborted || !frame.isConnected || img.parentNode !== frame) return;
            const next = sources[++attempt];
            if (!next) {
                frame.replaceChildren(element(this.document, 'span', 'Preview unavailable', 'patch-preview-placeholder'));
                return;
            }
            const timer = this.window.setTimeout(() => {
                if (!signal.aborted && img.parentNode === frame && img.onerror === failed) img.src = next;
            }, 750);
            signal.addEventListener('abort', () => this.window.clearTimeout(timer), { once: true });
        };
        img.onerror = failed;
        if (img.getAttribute('src') !== images.thumbnail) img.src = images.thumbnail;
        if (img.hasAttribute('data-dark-srcset')) {
            // The live card's src now matches the current palette, including in dark mode.
            img.removeAttribute('srcset'); delete img.dataset.darkSrcset; delete img.dataset.lightSrcset;
        }
        if (img.parentNode !== frame) frame.replaceChildren(img);
    }
    setPreviewStatus(message) {
        this.previewStatus = message;
        const status = this.surface.querySelector('.patch-preview-status');
        if (status) { status.textContent = message; status.hidden = !message; }
    }
    async fillCloudPreviews(records, signal, retryDelay = 2000, attempt = 0) {
        if (signal.aborted || !records.some(needsPreviewWork)) return;
        this.setPreviewStatus(records.some(record => !record.images?.dark?.thumbnail) ? 'Generating missing patch previews…' : 'Checking patch previews…');
        const pending = [];
        for (const record of records) {
            if (signal.aborted) return;
            if (!needsPreviewWork(record)) continue;
            try {
                const result = await this.cloud.ensurePreviews(record.id, signal);
                if (signal.aborted) return;
                if (result.pending) { pending.push(record); continue; }
                if (result.revision !== record.revision) continue;
                Object.assign(record, { images: result.images, previewId: result.previewId });
                delete record.needsPreviewCheck;
                const card = this.surface.querySelector(`[data-patch-source="cloud"][data-patch-id="${record.id}"]`);
                const frame = card?.querySelector('.patch-preview-frame');
                if (frame) this.showCloudPreview(frame, record);
            } catch (error) {
                if (error?.name !== 'AbortError') {
                    console.warn('Could not backfill cloud patch preview', { name: error?.name || 'Error', status: error?.status });
                }
                // A temporary failure on one rack should not hold up the rest of the page.
                if (!signal.aborted && attempt === 0 && (error.name === 'TypeError' || error.status >= 500)) pending.push(record);
            }
        }
        if (signal.aborted) return;
        if (pending.length && attempt + 1 < MAX_PREVIEW_BACKFILL_ATTEMPTS) {
            const timer = this.window.setTimeout(() => {
                void this.fillCloudPreviews(pending, signal, Math.min(10000, retryDelay * 2), attempt + 1);
            }, retryDelay);
            signal.addEventListener('abort', () => this.window.clearTimeout(timer), { once: true });
        } else {
            const page = this.view === 'public' ? this.publicPatches : this.accountPatches;
            this.setPreviewStatus(page.some(needsPreviewWork) ? 'Some previews are unavailable. This page will retry on your next visit.' : '');
        }
    }
    observePreview(frame, record) {
        const signal = this.previewAbort.signal;
        const mode = this.app.themeMode || 'light';
        const render = async () => {
            try {
                const preview = await this.previewLoader();
                if (!frame.isConnected || signal.aborted) return;
                const unavailable = () => { if (frame.isConnected && !signal.aborted) frame.replaceChildren(element(this.document, 'span', 'Preview unavailable', 'patch-preview-placeholder')); };
                const show = (url, dimensions, retry) => {
                    if (!frame.isConnected || signal.aborted) return;
                    const img = element(this.document, 'img'); img.alt = `Rack for ${record.name}`; img.loading = 'lazy'; img.decoding = 'async';
                    if (dimensions) { img.width = dimensions.width; img.height = dimensions.height; }
                    img.onerror = retry || unavailable; img.src = url; frame.replaceChildren(img);
                };
                const capture = async () => {
                    const url = await preview.getPatchPreviewObjectUrl(record.state, { ...preview.PATCH_THUMBNAIL_OPTIONS, mode, signal, persistent: record.source === 'local' || record.source === 'test' });
                    show(url);
                };
                const staticPreview = record.source === 'test' && await preview.getTestPatchPreview?.(record.state, record.key || record.name, mode);
                if (staticPreview) show(staticPreview.url, staticPreview, () => { void capture().catch(unavailable); });
                else await capture();
            } catch { if (frame.isConnected && !signal.aborted) frame.replaceChildren(element(this.document, 'span', 'Preview unavailable', 'patch-preview-placeholder')); }
        };
        if (this.window.IntersectionObserver) {
            if (!this.observer) this.observer = new this.window.IntersectionObserver(entries => { for (const entry of entries) if (entry.isIntersecting) { this.observer.unobserve(entry.target); entry.target.renderPreview(); } }, { root: this.surface, rootMargin: '180px' });
            frame.renderPreview = render; this.observer.observe(frame);
        } else { frame.firstChild.textContent = 'Preview unavailable'; }
    }
    captureCloudPreviews() {
        const previews = new Map();
        for (const card of this.surface.querySelectorAll('.patch-entry[data-patch-source="cloud"]')) {
            const image = card.querySelector('.patch-preview-frame img');
            if (!image || (image.complete && !image.naturalWidth)) continue;
            const visibility = card.dataset.patchVisibility || this.surface.dataset.serverCatalogue;
            const url = image.getAttribute('srcset') || image.getAttribute('src');
            previews.set(card.dataset.patchId, { image, url, visibility });
        }
        return previews;
    }
    setListPage(list, page) {
        this[`${list}Patches`] = page ? page.patches.map(record => ({ ...record, source: 'cloud' })) : [];
        this.listPages[list] = page ? { nextCursor: page.nextCursor, previousCursor: page.previousCursor } : {};
    }
    clearViewerLists() {
        for (const read of this.viewerReads.values()) read.controller.abort();
        this.viewerReads.clear(); this.viewerPages.clear();
    }
    warmSavedThumbnail(record) {
        const thumbnail = row => (this.app.themeMode === 'dark' && row.images?.dark?.thumbnail) || row.images?.thumbnail;
        const url = thumbnail(record);
        if (!url?.startsWith('/patches/' + record.id + '/images/')) return;
        if (record.visibility === 'public' && this.publicCatalogue?.peek()?.patches.some(row => row.id === record.id && thumbnail(row) === url)) return;
        const shown = [...this.surface.querySelectorAll('.patch-preview-frame img')].some(img =>
            img.getAttribute('src') === url && (!this.surface.hidden || (img.complete && img.naturalWidth)));
        if (!shown) {
            const image = new this.window.Image();
            image.fetchPriority = 'low'; image.decoding = 'async'; image.src = url;
        }
    }
    rememberViewerPage(options, page) {
        const key = listKey(options);
        this.viewerPages.delete(key);
        if (this.viewerPages.size >= 16) this.viewerPages.delete(this.viewerPages.keys().next().value);
        this.viewerPages.set(key, { options, page, userId: this.user.id });
    }
    readViewerPage(options, controller = new AbortController()) {
        const key = listKey(options), userId = this.user.id;
        const previous = this.viewerReads.get(key);
        if (previous?.userId === userId && !previous.controller.signal.aborted) return previous.promise;
        const read = { controller, userId };
        const current = () => this.viewerReads.get(key) === read && this.user?.id === userId && !controller.signal.aborted;
        read.promise = this.cloud.list(options, { signal: controller.signal }).then(page => {
            if (current()) this.rememberViewerPage(options, page);
            return page;
        }).catch(error => {
            if (current() && [401, 403].includes(error.status)) this.clearViewerLists();
            else if (current() && [404, 410].includes(error.status)) this.viewerPages.delete(key);
            throw error;
        }).finally(() => { if (this.viewerReads.get(key) === read) this.viewerReads.delete(key); });
        this.viewerReads.set(key, read);
        return read.promise;
    }
    applySavedToLists(id, record) {
        if (!this.user) return;
        // Results requested before the acknowledgement must never reinstate the old revision.
        this.listRequests.public++; this.listRequests.account++;
        for (const read of this.viewerReads.values()) read.controller.abort();
        this.viewerReads.clear();
        const summary = record && { ...record };
        if (summary) {
            summary.moduleCount ??= summary.state?.modules.length;
            delete summary.state; delete summary.stateHash;
            this.warmSavedThumbnail(summary);
        }
        for (const publicOnly of [false, true]) {
            const options = defaultList(publicOnly);
            if (!this.viewerPages.has(listKey(options)) && summary && (!publicOnly || summary.visibility === 'public')) {
                const shared = publicOnly && this.publicCatalogue?.peek();
                const patches = shared ? shared.patches.map(row => ({ ...row, awaitingPermissions: true })) : [];
                this.rememberViewerPage(options, { ...shared, patches });
            }
        }
        for (const entry of this.viewerPages.values()) {
            if (entry.userId !== this.user.id) continue;
            const { options, page } = entry;
            const matches = summary && (!options.publicOnly || summary.visibility === 'public') &&
                `${summary.name} ${summary.description || ''} ${summary.authorName || ''}`.toLowerCase().includes(options.query.toLowerCase());
            if (!options.cursor && options.sort !== 'popular') {
                entry.page = updateNewestPage(page, id, matches ? summary : null);
            } else if (page.patches.some(row => row.id === id)) {
                // The server owns ranked membership and cursor boundaries.
                // Only a known row's metadata (and its existing score) can be updated here.
                entry.page = matches ? { ...page, patches: page.patches.map(row => row.id === id
                    ? { ...summary, ...(row.popularityCount === undefined ? {} : { popularityCount: row.popularityCount }) } : row) }
                    : { patches: page.patches.filter(row => row.id !== id), nextCursor: null, previousCursor: null };
            }
        }
        // Also fill My patches when the save happened in the rack. A visit
        // while this is running joins the same request and shows the saved row immediately.
        void this.readViewerPage(defaultList(false)).catch(() => {});
    }
    async fetchList(publicOnly, cursor = this.cursor, { preserveFocus = true, preservePreviews = false, session = null } = {}) {
        const catalogue = publicOnly && isFirstPublicPage({ ...this.catalogueState(), cursor }) && this.publicCatalogue;
        const cloudReady = this.config.enabled && !this.cloudLoading;
        if (!cloudReady && !(catalogue && (this.cloudLoading || this.config.unavailable))) return this.render({ preserveFocus });
        if (!publicOnly && !this.user && !session) return this.render({ preserveFocus });
        this.listAbort?.abort(); const controller = this.listAbort = new AbortController();
        this.previewStatus = '';
        const generation = this.renderGeneration;
        let account = this.accountGeneration;
        const list = publicOnly ? 'public' : 'account'; const request = ++this.listRequests[list];
        const current = () => generation === this.renderGeneration && account === this.accountGeneration && request === this.listRequests[list];
        if (catalogue && this.cloudLoading) this.startupPublicGeneration = generation;
        const options = { publicOnly, cursor, query: this.query, ...(publicOnly ? { sort: this.sort, period: this.period } : {}) };
        const entry = !session && this.user && this.viewerPages.get(listKey(options));
        const viewerPage = entry && entry.userId === this.user.id && entry.page;
        const cached = viewerPage || (catalogue && catalogue.peek());
        const previews = (preservePreviews || cached || this.surface.dataset.serverCatalogue === 'public') ? this.captureCloudPreviews() : undefined;
        this.displayingPublicPage = !!cached && !viewerPage;
        this.setListPage(list, cached);
        this.listErrors[list] = null; this.listLoading[list] = true; this.render({ preserveFocus, previewImages: previews });
        try {
            if (session) {
                await session;
                if (this.restoredSession === session) this.restoredSession = null;
                if (generation !== this.renderGeneration || request !== this.listRequests[list]) {
                    if (account !== this.accountGeneration && LIBRARY_VIEWS[this.view]) this.show(this.view, { preserveFocus: true });
                    return;
                }
                account = this.accountGeneration;
            }
            if (!publicOnly && !this.user) return;
            const anonymous = catalogue && !this.user;
            const result = anonymous ? await catalogue.firstPage()
                : this.user ? await this.readViewerPage(options, controller) : await this.cloud.list(options, { signal: controller.signal });
            if (!current()) return;
            this.cloud.reconcilePatchList?.(result.patches);
            this.setListPage(list, result);
            this.displayingPublicPage = !!anonymous;
            if (catalogue && !anonymous) catalogue.warmImages(result);
        } catch (error) {
            if (current() && (catalogue || error.name !== 'AbortError')) {
                this.listErrors[list] = error;
                const denied = [401, 403, 404, 410].includes(error.status);
                if (denied || (catalogue && !cached)) {
                    if (denied && catalogue) catalogue.invalidate();
                    this.setListPage(list, null);
                    this.displayingPublicPage = false;
                    this.serverCatalogueLocation = null;
                }
            }
        }
        finally {
            if (current()) {
                this.listLoading[list] = false;
                const livePreviews = cached || this.surface.dataset.serverCatalogue ? this.captureCloudPreviews() : previews;
                this.render({ previewImages: livePreviews });
                if (this.config.imagesEnabled && !this.cloudLoading && !this.listErrors[list]) void this.fillCloudPreviews(this[`${list}Patches`], controller.signal);
            }
        }
    }
    async confirmReplace({ signal, startingNew = false } = {}) {
        if (signal?.aborted) return false;
        const state = this.app.host.serializePatch();
        const dirty = this.isDirty(state);
        if (!dirty) {
            if (!startingNew) return true;
            const name = this.document.getElementById('patchName')?.value.trim();
            if (!this.active && !state.modules.length && !name) return true;
        }
        const answer = await this.choose(dirty ? 'Unsaved rack changes' : 'Start a new patch?',
            startingNew ? 'Save this rack before starting a new patch?' : 'Save this rack before opening another patch?',
            [['cancel', 'Cancel'], ['discard', 'Discard changes'], ['save', 'Save']], { signal });
        if (answer === 'discard') return true;
        if (answer === 'save') { const saved = await this.openSave(); return saved && !this.isDirty(); }
        return false;
    }
    async replaceState(state, record = null, { skipPrompt = false, beforeApply = null, edit = false, signal, startingNew = false } = {}) {
        if (this.replacing) throw new Error('A patch is still opening.');
        this.replacing = true; const request = ++this.loadGeneration; const account = this.accountGeneration;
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
        const request = ++this.loadGeneration, account = this.accountGeneration;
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
        if (href === this.rackLocation && this.view !== 'rack') { this.loadGeneration++; this.show('rack'); return true; }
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
        this.loadGeneration++; this.rackLocation = href; this.show('rack'); return true;
    }
    choose(title, message, choices, { signal } = {}) {
        if (signal?.aborted) return Promise.resolve('cancel');
        return new Promise(resolve => {
            const opener = this.document.activeElement;
            const dialog = element(this.document, 'dialog', undefined, 'patch-dialog'); const heading = element(this.document, 'h2', title); heading.id = 'patch-choice-title'; dialog.setAttribute('aria-labelledby', heading.id);
            const onAbort = () => finish('cancel');
            const finish = value => {
                signal?.removeEventListener('abort', onAbort);
                dialog.close?.(); dialog.remove();
                if (opener?.isConnected && typeof opener.focus === 'function') opener.focus();
                resolve(value);
            };
            signal?.addEventListener('abort', onAbort, { once: true });
            const actions = element(this.document, 'div', undefined, 'patch-dialog-actions'); choices.forEach(([value, label]) => actions.append(this.button(label, () => finish(value), value === 'save' ? 'primary' : '')));
            dialog.append(heading, element(this.document, 'p', message), actions); dialog.addEventListener('cancel', event => { event.preventDefault(); finish('cancel'); }); this.document.body.append(dialog); dialog.showModal();
        });
    }
    async openSave({ copy = false, record = this.active, fromEditor = true, destination, publish = false, stateOverride, initialFields = null } = {}) {
        const generation = this.accountGeneration; const loadGeneration = this.loadGeneration; const accountId = this.user?.id;
        const assertAccount = () => { if (generation !== this.accountGeneration || accountId !== this.user?.id) throw new Error('Your account changed. Close this window and save again.'); };
        if (!fromEditor && record?.source === 'cloud' && !record.state) record = { ...await this.cloud.get(record.id), source: 'cloud' };
        if (generation !== this.accountGeneration) return false;
        const state = clone(stateOverride || (fromEditor ? this.app.host.serializePatch() : record.state));
        copy = copy || ['test', 'demo'].includes(record?.source) || (record?.source === 'cloud' && !record.canEdit) || (destination === 'cloud' && record?.source === 'local' && !!record.provenance?.parentId);
        const originalName = fromEditor ? this.app.getCurrentPatchName() : record?.name;
        const suggested = initialFields?.name || `${originalName || 'Untitled'}${copy ? ' (copy)' : ''}`;
        return new Promise(resolve => {
            const opener = this.document.activeElement;
            const dialog = element(this.document, 'dialog', undefined, 'patch-dialog'); const form = element(this.document, 'form');
            const title = element(this.document, 'h2', publish ? 'Save and publish' : copy ? 'Save a copy' : 'Save patch'); title.id = 'patch-save-title'; dialog.setAttribute('aria-labelledby', title.id);
            const field = (labelText, node) => { node.setAttribute('aria-label', labelText); const label = element(this.document, 'label', labelText); label.append(node); form.append(label); return node; };
            form.append(title);
            const name = field('Patch name', element(this.document, 'input')); name.name = 'name'; name.required = true; name.maxLength = 128; name.value = suggested;
            const target = field('Save to', element(this.document, 'select')); target.name = 'destination';
            for (const [value, text] of [['local', 'This browser'], ['cloud', 'My account']]) { const option = element(this.document, 'option', text); option.value = value; option.disabled = value === 'cloud' && !this.user; target.append(option); }
            target.value = destination || (this.user && record?.source === 'cloud' ? 'cloud' : 'local');
            const visibility = field('Visibility', element(this.document, 'select')); visibility.name = 'visibility';
            for (const value of ['private', 'public']) { const option = element(this.document, 'option', value === 'private' ? 'Private — only you' : 'Public — anyone can view'); option.value = value; visibility.append(option); }
            visibility.value = copy ? 'private' : publish ? 'public' : initialFields?.visibility || record?.visibility || 'private'; visibility.disabled = copy;
            const description = field('Description (optional)', element(this.document, 'textarea')); description.name = 'description'; description.maxLength = 1000; description.value = initialFields?.description ?? record?.description ?? '';
            const author = element(this.document, 'p', this.user ? `By ${this.user.name}` : '', 'patch-save-author'); author.dataset.profileName = ''; form.append(author);
            const help = element(this.document, 'p', '', 'patch-save-help'); help.dataset.saveHelp = ''; form.append(help);
            const clearRecoveryActions = () => {
                form.querySelector('[data-preview-fallback]')?.remove();
                form.querySelector('[data-conflict]')?.remove();
            };
            const updateFields = () => { const cloud = target.value === 'cloud'; visibility.parentElement.hidden = !cloud; description.parentElement.hidden = !cloud; author.hidden = !cloud;
                help.textContent = cloud ? copy ? 'Copies start private. Save again before publishing. The original creator stays credited.' : visibility.value === 'public' ? 'Anyone can open and copy this patch.' : 'Only you can open this patch.' : 'Saved in this browser only.'; };
            target.addEventListener('change', () => { clearRecoveryActions(); updateFields(); }); visibility.addEventListener('change', updateFields); updateFields();
            if (!this.user && this.config.enabled) form.append(this.button('Sign in to save to your account', () => this.run(async () => {
                const draftFields = { name: name.value.trim(), description: description.value.trim(), visibility: copy ? 'private' : visibility.value };
                if (await this.signIn({ action: 'save', copy, fields: draftFields }) === 'email') finish(false);
            })));
            const error = element(this.document, 'p', '', 'patch-dialog-error'); error.hidden = true; error.setAttribute('role', 'alert'); form.append(error);
            const actions = element(this.document, 'div', undefined, 'patch-dialog-actions'); let saving = false;
            const finish = result => {
                if (saving) return;
                dialog.close?.(); dialog.remove();
                if (opener?.isConnected && typeof opener.focus === 'function') opener.focus();
                resolve(result);
            };
            const cancel = this.button('Cancel', () => finish(false)); const submit = element(this.document, 'button', publish ? 'Save and publish' : copy ? 'Save copy' : 'Save', 'primary'); submit.type = 'submit'; actions.append(cancel, submit); form.append(actions); dialog.append(form);
            dialog.addEventListener('cancel', event => { event.preventDefault(); finish(false); });
            let attempt;
            let saveWithoutPreview = false;
            form.addEventListener('submit', async event => {
                event.preventDefault(); if (saving) return; saving = true; submit.disabled = true; cancel.disabled = true; error.hidden = true;
                clearRecoveryActions();
                const fields = { name: name.value.trim(), description: description.value.trim(), visibility: copy ? 'private' : visibility.value };
                try {
                    let saved;
                    let previewUnavailable = false;
                    if (target.value === 'local') {
                        submit.textContent = 'Creating previews…';
                        const updateLocal = !copy && record?.source === 'local';
                        const provenance = record?.source === 'cloud' ? {
                            ...record.provenance, parentId: record.id, parentRevision: record.revision,
                            parentCreatorName: record.authorName, rootId: record.provenance?.rootId || record.id,
                            originalCreatorName: record.provenance?.originalCreatorName || record.authorName
                        } : record?.provenance;
                        const result = await this.local.saveWithPreviews({
                            ...fields, state, provenance, id: updateLocal && record.id || await this.createId()
                        }, { key: updateLocal ? record.key : undefined, copy: !updateLocal }, this.previewLoader);
                        saved = result.patch;
                        previewUnavailable = !result.previewsReady;
                    } else {
                        assertAccount();
                        if (!this.user) throw new Error('Sign in to save to your account.');
                        // Reject before capture: the separate preview frame cannot load
                        // development plugins, and account storage only accepts core.
                        if (Object.keys(state.plugins).some(plugin => plugin !== 'core')) {
                            throw new Error('Only built-in modules can be saved to an account. Submit tested modules through a GitHub pull request.');
                        }
                        const fingerprint = snapshot(fields);
                        if (!attempt || attempt.fingerprint !== fingerprint) attempt = { fingerprint, requestId: await this.createId() };
                        let forkSource = copy && record?.source === 'cloud' ? record : null;
                        if (record?.source === 'local' && record.provenance?.parentId) {
                            forkSource = attempt.forkSource || await this.cloud.get(record.provenance.parentId); assertAccount(); attempt.forkSource = forkSource;
                        }
                        const isFork = !!forkSource;
                        const body = { ...fields, state, requestId: attempt.requestId, copy };
                        const reuseForkPreview = forkSource?.images?.dark && snapshot(forkSource.state) === snapshot(state);
                        const skipPrivatePreview = saveWithoutPreview && fields.visibility === 'private';
                        if (this.config.imagesEnabled && !skipPrivatePreview && !attempt.previewId && !reuseForkPreview) {
                            submit.textContent = 'Creating previews…';
                            try {
                                const preview = await this.previewLoader();
                                assertAccount();
                                attempt.previewId = (await uploadThemedPreview(this.cloud, state, preview, assertAccount)).id;
                                assertAccount();
                            } catch (previewError) {
                                assertAccount();
                                attempt.previewFailed = true;
                                if (previewError.code !== 'preview-timeout' || fields.visibility !== 'private') throw previewError;
                                saveWithoutPreview = true;
                            }
                        }
                        previewUnavailable = saveWithoutPreview && fields.visibility === 'private';
                        if (attempt.previewId) body.previewId = attempt.previewId;
                        submit.textContent = 'Saving…';
                        assertAccount();
                        if (isFork) saved = await this.cloud.copy(forkSource.id, { ...body, visibility: 'private', expectedRevision: forkSource.revision });
                        else if (!copy && record?.source === 'cloud' && record.canEdit) saved = await this.cloud.update(record.id, { ...body, expectedRevision: record.revision });
                        else saved = await this.cloud.create(body);
                        assertAccount();
                        saved = { ...saved, source: 'cloud' };
                    }
                    if (saved.source === 'cloud') this.applySavedToLists(saved.id, saved);
                    if (fromEditor && loadGeneration === this.loadGeneration) { this.setActive(saved, snapshot(state)); this.setLocation(saved.source === 'cloud' ? saved.id : null); }
                    else if (saved.source === 'cloud' && this.active?.source === 'cloud' && saved.id === this.active.id) this.setActive(saved, this.baseline);
                    if (saved.source === 'cloud' && ['mine', 'public'].includes(this.view)) this.show(this.view);
                    if (saved.source === 'local' && this.view === 'mine') this.render({ previewImages: this.captureCloudPreviews() });
                    let notice = saved.source === 'cloud'
                        ? (saved.visibility === 'public' ? 'Published.' : 'Saved privately.') : 'Saved in this browser.';
                    if (previewUnavailable && !saved.previewId) notice += ' Preview unavailable.';
                    this.notice(notice, fromEditor ? [] : [['Open copy', () => this.open(saved)]]);
                    saving = false; finish(true);
                } catch (failure) {
                    error.textContent = failure?.message || 'Could not save this patch. Try again.'; error.hidden = false;
                    if (attempt?.previewFailed && !form.querySelector('[data-preview-fallback]')) {
                        const fallback = this.button('Save privately without preview', () => {
                            visibility.value = 'private'; updateFields(); saveWithoutPreview = true; form.requestSubmit();
                        }); fallback.dataset.previewFallback = ''; form.append(fallback);
                    }
                    if (failure.status === 409 && !form.querySelector('[data-conflict]')) {
                        const conflict = element(this.document, 'div'); conflict.dataset.conflict = '';
                        conflict.append(this.button('Save a copy', () => this.run(async () => {
                            const latest = record?.source === 'cloud' ? { ...await this.cloud.get(record.id), source: 'cloud' } : record; assertAccount();
                            saving = false; finish(false); void this.openSave({ copy: true, record: latest, fromEditor, stateOverride: state });
                        })), this.button('Load saved version', () => { saving = false; finish(false); void this.run(() => this.open(record)); })); form.append(conflict);
                    }
                } finally {
                    saving = false; submit.disabled = false; cancel.disabled = false; submit.textContent = publish ? 'Save and publish' : copy ? 'Save copy' : 'Save';
                    if (dialog.isConnected && !error.hidden) name.focus();
                }
            });
            this.document.body.append(dialog); dialog.showModal(); name.focus(); name.select();
        });
    }
    async toggleVisibility(record) {
        const account = this.accountGeneration;
        if (record.visibility === 'private' && (!record.previewId || record.requiresSaveBeforePublish || (record.provenance?.parentId && !record.savedAfterCopyAt))) return this.openSave({ record, fromEditor: false, destination: 'cloud', publish: true });
        const next = record.visibility === 'public' ? 'private' : 'public';
        if (next === 'public' && await this.choose('Make public?', 'Anyone can open and copy this patch.', [['cancel', 'Cancel'], ['publish', 'Make public']]) !== 'publish') return false;
        const saved = { ...await this.cloud.visibility(record.id, { expectedRevision: record.revision, visibility: next }), source: 'cloud' };
        if (account !== this.accountGeneration) return false;
        this.applySavedToLists(saved.id, saved);
        if (this.active?.id === record.id) this.setActive(saved, this.baseline);
        this.notice(next === 'public' ? 'Made public.' : 'Made private.'); this.show(this.view); return true;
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
        this.show(this.view); return true;
    }
    exportRecord(record) {
        const blob = new Blob([JSON.stringify({ schema: 'eurorack-js/patch-export', version: 1, patchVersion: 3, patch: record }, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob); const link = element(this.document, 'a'); link.href = url; link.download = `${record.name.replace(/[^a-z0-9_-]/gi, '-') || 'patch'}.json`; this.document.body.append(link); link.click(); link.remove(); URL.revokeObjectURL(url);
    }
    async share(record) {
        await this.app.writeClipboardText(savedPatchUrl(record.id, this.window.location.origin));
        this.notice('Link copied.');
    }
    storeSignInDraft(intent) {
        // A private saved URL can initiate sign-in before the rack has an active record.
        let pendingPatchId;
        if (!this.active) {
            try {
                const { pathname, hash } = this.window.location;
                const target = parsePatchLocation(hash, pathname);
                if (target?.source === 'cloud') pendingPatchId = target.id;
            } catch { /* Drafts from invalid links can still be recovered on the rack homepage. */ }
        }
        writeSessionItem(this.window, DRAFT_KEY, JSON.stringify({ state: this.app.host.serializePatch(), name: this.app.getCurrentPatchName(), active: this.active, baseline: this.baseline, pendingPatchId, intent, createdAt: Date.now() }));
    }
    async signIn(intent = null) {
        if (!this.config.enabled) { this.notice('Sign-in is unavailable. Try again later.'); return; }
        const method = await chooseSignIn({ document: this.document, methods: this.config.authMethods,
            google: async () => {
                this.storeSignInDraft(intent);
                this.redirecting = true;
                const callback = this.active?.source === 'cloud' ? rackPatchUrl(this.active.id, this.window.location.origin) : this.window.location.href;
                try { await this.cloud.signIn(callback); } catch (error) { this.redirecting = false; throw error; }
            },
            email: address => this.cloud.sendEmailLink(address)
        });
        if (method === 'email') {
            this.emailSignIn = { intent, generation: this.loadGeneration };
            this.notice(emailSentNotice);
        }
        return method;
    }
    async resumeSignInIntent(intent) {
        if (intent?.action === 'save') void this.openSave({ copy: intent.copy, destination: 'cloud', initialFields: intent.fields || null });
        if (intent?.action === 'like') await this.run(async () => { await this.cloud.like(intent.id, true); this.notice('Liked.'); });
    }
    async restoreDraft() {
        const raw = readSessionItem(this.window, DRAFT_KEY); if (!raw) return false;
        let draft;
        try { draft = JSON.parse(raw); }
        catch (error) {
            console.warn('Discarded unreadable sign-in draft from sessionStorage', { name: error?.name || 'Error' });
            removeSessionItem(this.window, DRAFT_KEY);
            return false;
        }
        if (Date.now() - draft.createdAt > 86400000) return false;
        let target;
        try { target = parsePatchLocation(this.window.location.hash, this.window.location.pathname); } catch { /* Normal route loading reports invalid links. */ }
        if (target?.source === 'cloud') {
            const draftId = draft.active?.source === 'cloud' ? draft.active.id : draft.pendingPatchId;
            // Keep other racks' drafts recoverable, including older drafts saved without a return path.
            if (draftId && draftId !== target.id) return false;
            if (!draft.active && draft.state?.modules?.length === 0 && snapshot(draft.state) === draft.baseline) {
                if (!draft.intent) { removeSessionItem(this.window, DRAFT_KEY); return false; }
                if (draftId !== target.id && draft.intent.id !== target.id) return false;
                if (!await this.loadLocation()) return false;
                removeSessionItem(this.window, DRAFT_KEY);
                const generation = this.loadGeneration;
                await this.ready;
                if (generation === this.loadGeneration && this.user && this.active?.id === target.id) await this.resumeSignInIntent(draft.intent);
                return true;
            }
            if (draftId !== target.id) return false;
        }
        this.replacing = true;
        try {
            await this.app.loadPatchState(draft.state, { managed: true });
        } finally {
            this.replacing = false;
        }
        this.setActive(draft.active?.source === 'cloud' ? null : draft.active, draft.baseline);
        // Claim the direct-link GET before displaying the edited rack clears speculative reads.
        const account = this.accountGeneration;
        const savedIdentity = draft.active?.source === 'cloud'
            ? this.cloud.get(draft.active.id).then(record => ({ ok: true, record }), error => ({ ok: false, error }))
            : null;
        const name = this.document.getElementById('patchName'); if (name) name.value = draft.name;
        if (this.view === 'rack' && this.surface.dataset.serverPatch) this.show('rack');
        this.updateDocumentTitle();
        removeSessionItem(this.window, DRAFT_KEY);
        this.notice('Rack restored.');
        const restoredGeneration = this.loadGeneration; const restoredActive = this.active;
        void this.ready.then(async () => {
            if (restoredGeneration !== this.loadGeneration || restoredActive !== this.active || account !== this.accountGeneration) return;
            if (savedIdentity) {
                const outcome = await savedIdentity;
                if (restoredGeneration !== this.loadGeneration || account !== this.accountGeneration || restoredActive !== this.active) return;
                if (outcome.ok && outcome.record) {
                    this.setActive({ ...outcome.record, source: 'cloud' }, draft.baseline);
                    this.setLocation(outcome.record.id);
                } else if (!outcome.ok && outcome.error?.status !== 404 && outcome.error?.name !== 'AbortError') {
                    console.warn('Could not reattach restored draft to saved cloud patch', { name: outcome.error?.name || 'Error', status: outcome.error?.status });
                    this.notice('Rack restored, but the cloud patch link could not be rechecked. Save when ready.');
                }
            }
            if (!this.user || restoredGeneration !== this.loadGeneration || account !== this.accountGeneration) return;
            await this.resumeSignInIntent(draft.intent);
        });
        return true;
    }
    async signOut() {
        const account = this.accountGeneration, accountId = this.user?.id;
        this.sessionRequest++;
        await this.cloud.signOut();
        if (account !== this.accountGeneration || accountId !== this.user?.id) return;
        this.clearViewerLists();
        this.displayingPublicPage = false;
        this.publicCatalogue?.invalidate();
        this.closeProfile?.();
        void this.previewLoader().then(module => module.clearPatchPreviewCache?.()).catch(() => {});
        this.accountGeneration++; this.user = null; this.accountPatches = []; this.publicPatches = [];
        this.listPages = { public: {}, account: {} }; this.listLoading = {}; this.listErrors = {};
        if (this.active?.source === 'cloud') this.setActive(null, snapshot({}));
        this.updateAccount(); this.show(this.view); this.notice('Signed out.');
    }
}
