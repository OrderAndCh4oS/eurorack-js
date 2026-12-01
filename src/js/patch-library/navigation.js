import { parsePatchLocation, savedPatchUrl } from '../patches/cloud-client.js';
import { isFirstPublicPage } from '../patches/public-catalogue.js';
import { parseCatalogueLocation, catalogueUrl } from '../patches/catalogue-state.js';
import { patchHead, catalogueHead } from '../patches/page-metadata.js';
import { isIntroductionDemoLocation, playableHead, playablePatchAt, testPatchAt } from '../patches/playable-demos.js';
import { contentView } from '../ui/content-views.js';
import { LIBRARY_VIEWS } from './helpers.js';

const playableCards = typeof __EURORACK_DEMO_CARDS__ === 'undefined' ? {} : __EURORACK_DEMO_CARDS__;

export function bindLibraryEvents(library) {
    const history = library.window.history;
    library.document.addEventListener('theme-mode-change', () => { if (LIBRARY_VIEWS[library.view]) library.render(); });
    const strip = library.document.querySelector('.patch-nav-strip');
    if (strip && library.window.ResizeObserver) new library.window.ResizeObserver(() => revealActiveTab(library)).observe(strip);
    library.document.getElementById('newPatch')?.addEventListener('click', () => library.run(() => library.newPatch()));

    library.document.addEventListener('click', event => {
        const link = event.target.closest('a[href]');
        if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || link.target || link.hasAttribute('download')) return;
        const url = new URL(link.href, library.window.location.href);
        if (url.origin !== library.window.location.origin) return;
        if (link.dataset.patchView) {
            event.preventDefault();
            library.navigate(link.dataset.patchView);
            return;
        }
        if (contentView(url)) {
            event.preventDefault();
            library.openContent(url);
            return;
        }
        const fromContent = contentView(library.window.location) && link.closest('#contentView');
        if (!fromContent && !link.closest('#playerPatchChoices, #patchLibrary')) return;
        if (!library.config.enabled && !library.cloudLoading && library.surface.dataset.serverCatalogue === 'public' && link.closest('#patchLibrary')) return;
        if (url.pathname === '/' && !url.hash && !url.search) {
            event.preventDefault();
            library.navigate('rack');
        } else if (parseCatalogueLocation(url)) {
            event.preventDefault();
            library.writeLocation(url.href);
            library.applyCatalogueLocation();
        } else if (isIntroductionDemoLocation(url)) {
            // Load the built-in demo through the same flow as Test patches,
            // preserving the live rack until unsaved changes are resolved.
            event.preventDefault();
            void library.run(() => library.openIntroductionDemo());
        } else if (url.pathname.startsWith('/patches/') && !url.search && !url.hash) {
            event.preventDefault();
            void library.run(() => {
                const target = parsePatchLocation('', url.pathname);
                const card = link.closest('[data-patch-id]');
                if (card?.dataset.patchId === target.id && card.dataset.patchRevision) target.revision = Number(card.dataset.patchRevision);
                return library.open(target);
            });
        } else {
            const patch = testPatchAt(url);
            if (patch) {
                event.preventDefault();
                void library.run(() => library.open({ ...patch, source: 'test', key: patch.name }));
            }
        }
    });

    library.content.surface?.addEventListener('submit', event => {
        const form = event.target;
        if (event.defaultPrevented || form.method !== 'get' || form.target) return;
        const url = new URL(form.action);
        if (url.origin !== library.window.location.origin || !parseCatalogueLocation(url)) return;
        event.preventDefault();
        url.search = new URLSearchParams(new library.window.FormData(form)).toString();
        library.writeLocation(url.href);
        library.applyCatalogueLocation();
    });

    library.document.getElementById('savePatch')?.addEventListener('click', () => { void library.openSave(); });
    library.document.getElementById('savePatchCopy')?.addEventListener('click', () => { void library.openSave({ copy: true }); });
    library.document.getElementById('savedPatchLink')?.addEventListener('click', () => library.run(() => library.share(library.active)));
    library.document.getElementById('savedPatchDetails')?.addEventListener('click', () => {
        if (library.active?.source !== 'cloud') return;
        const url = new URL(savedPatchUrl(library.active.id, library.window.location.origin));
        url.searchParams.set('view', 'details');
        library.window.location.assign(url.href);
    });
    library.document.getElementById('patchAccount')?.addEventListener('click', () => library.run(() => library.user ? library.signOut() : library.signIn()));
    library.document.getElementById('patchProfile')?.addEventListener('click', () => library.run(() => library.openProfile()));
    for (const event of ['input', 'change', 'pointerup', 'keyup']) {
        library.document.addEventListener(event, () => queueMicrotask(() => library.updateActiveLabel()));
    }

    const locationChanged = () => {
        const previousIndex = library.historyIndex;
        library.historyIndex = history.state?.rackHistoryIndex;
        if (library.handledLocation === library.window.location.href) return;
        const destination = library.window.location.href;
        const previous = library.view === 'rack'
            ? library.rackLocation
            : ['docs', 'introduction'].includes(library.view)
                ? library.contentLocation
                : library.catalogueLocations[library.view];
        library.handledLocation = destination;
        void library.run(() => library.loadLocation()).then(loaded => {
            if (loaded || !previous || library.window.location.href !== destination) return;
            // A cancelled Back/Forward must leave both entries available for a later visit.
            const delta = previousIndex - library.historyIndex;
            if (Number.isInteger(delta) && delta !== 0) {
                library.handledLocation = previous;
                history.go(delta);
            } else library.writeLocation(previous, 'replace');
        });
    };
    library.window.addEventListener('hashchange', locationChanged);
    library.window.addEventListener('popstate', locationChanged);
    library.window.addEventListener('beforeunload', event => { if (!library.redirecting && library.isDirty()) { event.preventDefault(); event.returnValue = ''; } });
    library.window.addEventListener('pagehide', () => {
        if (library.emailSignIn && library.emailSignIn.generation === library.loadGeneration) library.storeSignInDraft(library.emailSignIn.intent);
    });
    library.window.addEventListener('pageshow', event => {
        if (!event.persisted || !(isFirstPublicPage(library.catalogueState()) || library.view === 'mine')) return;
        // A restored document retains its old account. Show only the public
        // projection until the new session selects a single fresh list read.
        const session = library.config.enabled && !library.cloudLoading ? library.refreshSession({ refreshView: false }) : null;
        library.restoredSession = session;
        void library.fetchList(library.view === 'public', library.cursor, { session });
    });
    library.window.addEventListener('focus', () => { if (library.config.enabled && !library.restoredSession) void library.refreshSession(); });
}

export function revealActiveTab(library) {
    const tab = library.document.querySelector('.patch-view-tabs [aria-current="page"], .patch-site-links [aria-current="page"]');
    if (!tab) return;
    const strip = library.app.inPlayerView ? tab.closest('.patch-nav-strip') : tab.parentElement;
    const bounds = strip.getBoundingClientRect();
    const item = tab.getBoundingClientRect();
    // Move only the horizontal tab strip, preserving the rack and gallery scroll positions.
    if (item.left < bounds.left) strip.scrollLeft -= bounds.left - item.left;
    else if (item.right > bounds.right) strip.scrollLeft += item.right - bounds.right;
}

export function updatePageMetadata(library) {
    if (LIBRARY_VIEWS[library.view]) {
        library.content.setRackMetadata(catalogueHead(library.catalogueState(), library.siteOrigin));
        return;
    }
    const location = new URL(library.rackLocation);
    const path = location.pathname;
    if (path.startsWith('/patches/')) {
        const id = path.split('/')[2];
        const record = library.active?.source === 'cloud' && library.active.id === id ? library.active : null;
        library.content.setRackMetadata(patchHead(record, library.siteOrigin, id));
    } else {
        const demo = playablePatchAt(location);
        const file = demo && playableCards[demo.name];
        library.content.setRackMetadata(file ? playableHead(demo, file, library.siteOrigin) : undefined);
    }
}

export function updateDocumentTitle(library) {
    if (library.view === 'rack' && library.surface?.dataset.serverPatch && !library.active) return;
    if (['docs', 'introduction'].includes(library.view)) {
        library.document.title = library.content.title || `${library.view === 'docs' ? 'Docs' : 'Introduction'} · Eurorack`;
        return;
    }
    const name = library.view === 'rack' ? library.app.getCurrentPatchName('') : LIBRARY_VIEWS[library.view][0];
    const isEmptyRack = library.view === 'rack' && !name && !library.active && library.app.state?.modules.size === 0;
    const title = isEmptyRack && library.content.homeTitle ? library.content.homeTitle : `${name || 'Untitled'} · Eurorack`;
    if (library.document.title !== title) library.document.title = title;
}

export function writeLocation(library, url, mode = 'push') {
    const history = library.window.history;
    if (library.window.location.href !== url) {
        const index = history.state?.rackHistoryIndex ?? 0;
        if (mode === 'replace') history.replaceState({ ...history.state, rackHistoryIndex: index }, '', url);
        else history.pushState({ rackHistoryIndex: index + 1 }, '', url);
    }
    library.handledLocation = library.window.location.href;
    library.historyIndex = history.state?.rackHistoryIndex;
}

export function navigateLibrary(library, view) {
    if (view === library.view && !library.surface.dataset.serverPatch) return;
    if (library.view === 'rack' && !library.surface.dataset.serverPatch) library.rackLocation = library.window.location.href;
    if (view === 'rack') {
        library.loadGeneration++;
        library.writeLocation(library.rackLocation);
        library.show('rack');
        return;
    }
    library.writeLocation(library.catalogueLocations[view] || catalogueUrl({ view }, library.window.location.origin));
    library.applyCatalogueLocation();
}

export function openContentView(library, url) {
    if (library.view === 'rack' && !library.surface.dataset.serverPatch) library.rackLocation = library.window.location.href;
    library.writeLocation(url.href);
    library.applyContentLocation();
}

export function applyContentLocation(library) {
    const view = contentView(library.window.location);
    if (!view) return false;
    library.loadGeneration++;
    library.contentLocation = library.window.location.href;
    library.show(view);
    return true;
}

export function navigateCatalogue(library, changes) {
    const filtersChanged = ['query', 'category', 'sort', 'period'].some(key => Object.hasOwn(changes, key));
    const state = { ...library.catalogueState(), ...(filtersChanged ? { cursor: null, localCursor: null } : {}), ...changes };
    if (state.sort !== 'popular') state.period = 'all';
    library.writeLocation(catalogueUrl(state, library.window.location.origin));
    library.applyCatalogueLocation();
}

export function applyCatalogueLocation(library) {
    const state = parseCatalogueLocation(library.window.location);
    if (!state) return false;
    library.loadGeneration++;
    Object.assign(library, state);
    library.category = state.category || '';
    library.searchDraft = state.query;
    const url = catalogueUrl(state, library.window.location.origin);
    library.writeLocation(url, 'replace');
    library.catalogueLocations[state.view] = url;
    library.show(state.view);
    library.surface.scrollTop = 0;
    return true;
}

export function showLibraryView(library, view, { preserveFocus = false } = {}) {
    const nextPreloadLocation = ['public', 'mine'].includes(view) ? library.window.location.href : null;
    if (!nextPreloadLocation || nextPreloadLocation !== library.patchPreloadLocation) library.cloud.discardPreloadedPatch?.();
    library.patchPreloadLocation = nextPreloadLocation;
    library.previewStatus = '';
    library.view = view;
    library.renderGeneration++;
    library.observer?.disconnect();
    library.previewAbort?.abort();
    library.listAbort?.abort();
    const firstPublicPage = library.publicCatalogue && isFirstPublicPage(library.catalogueState());
    if (!firstPublicPage) {
        library.displayingPublicPage = false;
        // Opening a card shows the rack before committing its new URL.
        if (view !== 'rack' || !parseCatalogueLocation(library.window.location)) library.publicCatalogue?.preload?.();
    }
    if (LIBRARY_VIEWS[view]) library.lastCatalogueView = view;
    const isContent = view === 'docs' || view === 'introduction';
    if (!isContent) {
        library.content.hide();
        library.updatePageMetadata();
    }
    delete library.surface.dataset.serverPatch;
    const opening = library.document.getElementById('savedPatchLoadStatus');
    if (opening) {
        opening.remove();
        library.app.updateTransport();
    }
    library.updateDocumentTitle();
    library.document.body.classList.toggle('patch-library-open', view !== 'rack');
    const rack = library.document.getElementById('rackView') || library.document.querySelector('.app-container');
    if (rack) rack.hidden = view !== 'rack';
    if (library.app.cableSvg) library.app.cableSvg.style.visibility = view === 'rack' ? '' : 'hidden';
    library.surface.hidden = view === 'rack' || isContent;
    library.document.querySelectorAll('[data-patch-view], [data-content-view]').forEach(button => {
        if ((button.dataset.patchView || button.dataset.contentView) === view) button.setAttribute('aria-current', 'page');
        else button.removeAttribute('aria-current');
        const href = button.dataset.patchView === 'rack' ? library.rackLocation : library.catalogueLocations[button.dataset.patchView];
        if (href) button.href = href;
    });
    library.revealActiveTab();
    if (isContent) { void library.content.show(library.window.location); return; }
    if (view === 'rack') {
        requestAnimationFrame(() => library.app.inPlayerView ? library.app.player?.fit() : library.app.renderAllCables());
        return;
    }
    if (view === 'public') {
        // The direct HTML response already contains public rows. Wait for
        // the account to select the correct validator for this visit.
        const serverPage = firstPublicPage && library.cloudLoading && library.serverCatalogueLocation === library.window.location.href;
        if (serverPage) library.serverPublicGeneration = library.renderGeneration;
        void library.fetchList(true, library.cursor, { preserveFocus, session: serverPage ? library.ready : null });
    } else if (view === 'mine' && library.user && !library.cloudLoading) {
        void library.fetchList(false, library.cursor, { preserveFocus });
    } else {
        library.render({ preserveFocus });
    }
}
