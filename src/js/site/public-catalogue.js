import { anonymousCard, CATALOGUE_PAGE_SIZE, parseCatalogueLocation, updateNewestPage } from '../patches/catalogue-state.js';
import { beginForegroundLoad } from './load-priority.js';

const catalogues = new WeakMap();
const storageKey = 'eurorack-public-catalogue-v1';
const maxAge = 10 * 60 * 1000;
const dataTag = '<script type="application/json" id="publicCatalogueData">';

export function isFirstPublicPage(state) {
    return state?.view === 'public' && !state.query && !state.cursor &&
        (state.sort ?? 'newest') === 'newest' && (state.period ?? 'all') === 'all';
}

function publicPage(value) {
    return Array.isArray(value?.patches) && value.patches.length <= CATALOGUE_PAGE_SIZE &&
        value.patches.every(record => record?.visibility === 'public' && typeof record.id === 'string' &&
            !record.canEdit && !record.likedByMe && !('state' in record));
}

// Read only the inert JSON. Parsing the entire prefetched document could also
// start image downloads from the unselected palette.
function pageFromHtml(html) {
    const start = html.indexOf(dataTag);
    if (start < 0) throw new Error('Public catalogue data is unavailable.');
    const end = html.indexOf('</script>', start + dataTag.length);
    if (end < 0) throw new Error('Public catalogue data is unavailable.');
    return JSON.parse(html.slice(start + dataTag.length, end));
}

function createCatalogue(doc) {
    const win = doc.defaultView;
    let snapshot, pending, lastLocation, dark;
    let imageUrls = new Set(), loaded = new Set(), queue = [];
    const active = new Set();
    function restoreSnapshot() {
        try { snapshot = JSON.parse(win.sessionStorage.getItem(storageKey)); }
        catch { /* Retain the in-memory copy when storage is disabled. */ }
    }
    restoreSnapshot();
    try { dark = win.localStorage.getItem('eurorack-theme-mode') === 'dark'; } catch { /* Read the body class below. */ }
    dark ||= doc.body?.classList.contains('theme-dark');

    function peek() {
        const age = snapshot && Date.now() - snapshot.time;
        return snapshot && age >= 0 && age < maxAge && publicPage(snapshot.page) ? snapshot.page : null;
    }
    function loadImages() {
        while (queue.length && active.size < 2) {
            const url = queue.shift();
            const image = new win.Image();
            const finished = beginForegroundLoad(doc);
            active.add(url);
            let settled = false;
            const complete = loadedOk => {
                if (settled) return;
                settled = true;
                win.clearTimeout(timeout);
                image.onload = image.onerror = null;
                active.delete(url);
                if (loadedOk && imageUrls.has(url)) loaded.add(url);
                loadImages();
                finished();
            };
            const timeout = win.setTimeout(() => complete(false), 15000);
            image.fetchPriority = 'low';
            image.decoding = 'async';
            image.onload = () => complete(true);
            image.onerror = () => complete(false);
            image.src = url;
        }
    }
    function warmImages(page) {
        if (!page) return;
        const urls = new Set();
        for (const patch of page.patches) {
            const url = (dark && patch.images?.dark?.thumbnail) || patch.images?.thumbnail;
            if (url?.startsWith('/patches/' + patch.id + '/images/')) urls.add(url);
        }
        imageUrls = urls;
        loaded = new Set([...loaded].filter(url => urls.has(url)));
        queue = [...urls].filter(url => !loaded.has(url) && !active.has(url));
        loadImages();
    }
    function remember(page, afterWrite = false) {
        if (!publicPage(page)) throw new Error('Invalid public catalogue data.');
        snapshot = { time: Date.now(), page, afterWrite };
        try { win.sessionStorage.setItem(storageKey, JSON.stringify(snapshot)); } catch { /* Storage is optional. */ }
        warmImages(page);
        return page;
    }
    function cancelRead() {
        lastLocation = null;
        pending?.controller.abort();
        pending = null;
    }
    function invalidate() {
        cancelRead();
        snapshot = null;
        queue = [];
        imageUrls.clear();
        loaded.clear();
        try { win.sessionStorage.removeItem(storageKey); } catch { /* Storage is optional. */ }
    }
    // An SSR catalogue already includes its public rows. A visible visit still
    // revalidates them, including when the browser served the document from cache.
    let direct = isFirstPublicPage(parseCatalogueLocation(win.location));
    let seeded = false;
    function seedDocument() {
        if (!direct || seeded) return;
        const data = doc.getElementById('publicCatalogueData');
        if (data) {
            seeded = true;
            // A full navigation can restore HTML from before the save while its
            // replacement is in flight. Prefer the acknowledged rows in this tab.
            if (snapshot?.afterWrite && peek()) warmImages(peek());
            else try { remember(JSON.parse(data.textContent)); } catch { /* Recover via a fresh read. */ }
        }
    }
    function firstPage({ documentCache = false } = {}) {
        lastLocation = win.location.href;
        if (pending) return pending.promise;
        seedDocument();
        // Other routes warm the browser's navigation cache. Once the visitor
        // is in the catalogue, only the current card data is needed.
        const json = !documentCache && isFirstPublicPage(parseCatalogueLocation(win.location));
        direct = false;
        const controller = new AbortController();
        const finished = beginForegroundLoad(doc);
        const timer = win.setTimeout(() => controller.abort(), 15000);
        const promise = (async () => {
            const response = await win.fetch(json ? '/api/public-patches?sort=newest&period=all' : '/patches', {
                credentials: 'omit', cache: 'no-cache', priority: 'low', signal: controller.signal,
                headers: { Accept: json ? 'application/json' : 'text/html' }
            });
            if (!response.ok) {
                const error = new Error('Public patches are temporarily unavailable.');
                error.status = response.status;
                throw error;
            }
            const page = json ? await response.json() : pageFromHtml(await response.text());
            controller.signal.throwIfAborted();
            return remember(page);
        })().finally(() => {
            finished();
            win.clearTimeout(timer);
            if (pending?.controller === controller) pending = null;
        });
        pending = { controller, promise };
        return promise;
    }
    function preload() {
        const href = win.location.href;
        if (lastLocation === href) return;
        lastLocation = href;
        if (direct && isFirstPublicPage(parseCatalogueLocation(win.location))) {
            seedDocument();
            if (!seeded && doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', seedDocument, { once: true });
            return;
        }
        warmImages(peek());
        void firstPage().catch(() => { if (lastLocation === href) lastLocation = null; });
    }
    doc.addEventListener('theme-mode-change', () => {
        dark = doc.body.classList.contains('theme-dark');
        warmImages(peek());
    });
    doc.addEventListener('public-catalogue-changed', event => {
        const change = event.detail;
        const saved = change?.type === 'upsert' ? anonymousCard(change.record) : null;
        const id = saved?.id ?? (change?.type === 'remove' && change.id);
        if (!id) { invalidate(); return; }
        const current = peek();
        const previous = current?.patches.find(row => row.id === id);
        if (previous && previous.revision > (saved?.revision ?? change.revision)) return;
        // Discard reads started before this acknowledgement. A late response
        // must not put a superseded thumbnail or unpublished card back in the list.
        direct = false;
        cancelRead();
        const page = updateNewestPage(current, id, saved);
        if (page) {
            if (!saved) page.patches = page.patches.map(row => {
                const parent = row.provenance?.parentId === id, root = row.provenance?.rootId === id;
                return parent || root ? { ...row, provenance: { ...row.provenance,
                    ...(parent && { parentAvailable: false }), ...(root && { rootAvailable: false }) } } : row;
            });
            remember(page, true);
        } else invalidate();
        void firstPage({ documentCache: true }).catch(() => {});
    });
    win.addEventListener('pageshow', event => {
        if (!event.persisted) return;
        // Another document in this tab may have updated or removed these rows.
        restoreSnapshot();
        if (!isFirstPublicPage(parseCatalogueLocation(win.location))) {
            lastLocation = null;
            preload();
        }
    });
    return { preload, firstPage, peek, warmImages, invalidate };
}

export function getPublicCatalogue(doc) {
    if (!catalogues.has(doc)) catalogues.set(doc, createCatalogue(doc));
    return catalogues.get(doc);
}
