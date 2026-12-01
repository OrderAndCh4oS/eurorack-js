import { isFirstPublicPage } from '../patches/public-catalogue.js';
import { updateNewestPage } from '../patches/catalogue-state.js';
import { LIBRARY_VIEWS, defaultList, listKey } from './helpers.js';

export function setListPage(library, list, page) {
    library[`${list}Patches`] = page ? page.patches.map(record => ({ ...record, source: 'cloud' })) : [];
    library.listPages[list] = page ? { nextCursor: page.nextCursor, previousCursor: page.previousCursor } : {};
}

export function clearViewerLists(library) {
    for (const read of library.viewerReads.values()) read.controller.abort();
    library.viewerReads.clear();
    library.viewerPages.clear();
}

export function rememberViewerPage(library, options, page) {
    const key = listKey(options);
    library.viewerPages.delete(key);
    if (library.viewerPages.size >= 16) library.viewerPages.delete(library.viewerPages.keys().next().value);
    library.viewerPages.set(key, { options, page, userId: library.user.id });
}

export function readViewerPage(library, options, controller = new AbortController()) {
    const key = listKey(options);
    const userId = library.user.id;
    const previous = library.viewerReads.get(key);
    if (previous?.userId === userId && !previous.controller.signal.aborted) return previous.promise;
    const read = { controller, userId };
    const current = () => library.viewerReads.get(key) === read && library.user?.id === userId && !controller.signal.aborted;
    read.promise = library.cloud.list(options, { signal: controller.signal }).then(page => {
        if (current()) library.rememberViewerPage(options, page);
        return page;
    }).catch(error => {
        if (current() && [401, 403].includes(error.status)) library.clearViewerLists();
        else if (current() && [404, 410].includes(error.status)) library.viewerPages.delete(key);
        throw error;
    }).finally(() => { if (library.viewerReads.get(key) === read) library.viewerReads.delete(key); });
    library.viewerReads.set(key, read);
    return read.promise;
}

export function applySavedToLists(library, id, record) {
    if (!library.user) return;
    // Results requested before the acknowledgement must never reinstate the old revision.
    library.listRequests.public++;
    library.listRequests.account++;
    for (const read of library.viewerReads.values()) read.controller.abort();
    library.viewerReads.clear();
    const summary = record && { ...record };
    if (summary) {
        summary.moduleCount ??= summary.state?.modules.length;
        delete summary.state;
        delete summary.stateHash;
        library.warmSavedThumbnail(summary);
    }
    for (const publicOnly of [false, true]) {
        const options = defaultList(publicOnly);
        if (!library.viewerPages.has(listKey(options)) && summary && (!publicOnly || summary.visibility === 'public')) {
            const shared = publicOnly && library.publicCatalogue?.peek();
            const patches = shared ? shared.patches.map(row => ({ ...row, awaitingPermissions: true })) : [];
            library.rememberViewerPage(options, { ...shared, patches });
        }
    }
    for (const entry of library.viewerPages.values()) {
        if (entry.userId !== library.user.id) continue;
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
    void library.readViewerPage(defaultList(false)).catch(() => {});
}

export async function fetchList(library, publicOnly, cursor = library.cursor, { preserveFocus = true, preservePreviews = false, session = null } = {}) {
    const catalogue = publicOnly && isFirstPublicPage({ ...library.catalogueState(), cursor }) && library.publicCatalogue;
    const cloudReady = library.config.enabled && !library.cloudLoading;
    if (!cloudReady && !(catalogue && (library.cloudLoading || library.config.unavailable))) return library.render({ preserveFocus });
    if (!publicOnly && !library.user && !session) return library.render({ preserveFocus });
    library.listAbort?.abort();
    const controller = library.listAbort = new AbortController();
    library.previewStatus = '';
    const generation = library.renderGeneration;
    let account = library.accountGeneration;
    const list = publicOnly ? 'public' : 'account';
    const request = ++library.listRequests[list];
    const current = () => generation === library.renderGeneration && account === library.accountGeneration && request === library.listRequests[list];
    if (catalogue && library.cloudLoading) library.startupPublicGeneration = generation;
    const options = { publicOnly, cursor, query: library.query, ...(publicOnly ? { sort: library.sort, period: library.period } : {}) };
    const entry = !session && library.user && library.viewerPages.get(listKey(options));
    const viewerPage = entry && entry.userId === library.user.id && entry.page;
    const cached = viewerPage || (catalogue && catalogue.peek());
    const previews = (preservePreviews || cached || library.surface.dataset.serverCatalogue === 'public') ? library.captureCloudPreviews() : undefined;
    library.displayingPublicPage = !!cached && !viewerPage;
    library.setListPage(list, cached);
    library.listErrors[list] = null;
    library.listLoading[list] = true;
    library.render({ preserveFocus, previewImages: previews });
    try {
        if (session) {
            await session;
            if (library.restoredSession === session) library.restoredSession = null;
            if (generation !== library.renderGeneration || request !== library.listRequests[list]) {
                if (account !== library.accountGeneration && LIBRARY_VIEWS[library.view]) library.show(library.view, { preserveFocus: true });
                return;
            }
            account = library.accountGeneration;
        }
        if (!publicOnly && !library.user) return;
        const anonymous = catalogue && !library.user;
        const result = anonymous ? await catalogue.firstPage()
            : library.user ? await library.readViewerPage(options, controller) : await library.cloud.list(options, { signal: controller.signal });
        if (!current()) return;
        library.cloud.reconcilePatchList?.(result.patches);
        library.setListPage(list, result);
        library.displayingPublicPage = !!anonymous;
        if (catalogue && !anonymous) catalogue.warmImages(result);
    } catch (error) {
        if (current() && (catalogue || error.name !== 'AbortError')) {
            library.listErrors[list] = error;
            const denied = [401, 403, 404, 410].includes(error.status);
            if (denied || (catalogue && !cached)) {
                if (denied && catalogue) catalogue.invalidate();
                library.setListPage(list, null);
                library.displayingPublicPage = false;
                library.serverCatalogueLocation = null;
            }
        }
    } finally {
        if (current()) {
            library.listLoading[list] = false;
            const livePreviews = cached || library.surface.dataset.serverCatalogue ? library.captureCloudPreviews() : previews;
            library.render({ previewImages: livePreviews });
            if (library.config.imagesEnabled && !library.cloudLoading && !library.listErrors[list]) {
                void library.fillCloudPreviews(library[`${list}Patches`], controller.signal);
            }
        }
    }
}
