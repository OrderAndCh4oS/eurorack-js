import { beginForegroundLoad, waitForSpareCapacity } from './load-priority.js';

const loaders = new WeakMap();
const storagePrefix = 'eurorack-static-pages-v1:';
const staticPath = path => path === '/patches/modules' || /^\/docs(?:\/(?:modules\/)?[a-z0-9-]+)?$/.test(path);
const thumbnailPath = /^\/patch-previews\/[a-f0-9]{64}\.webp$/;

function createLoader(doc) {
    const win = doc.defaultView;
    const inFlight = new Map();
    const localMarkers = new Map();
    let versions, hint, running, requested = false;
    const palette = () => doc.body?.classList.contains('theme-dark') ? 'dark' : 'light';

    // Only hashes of build-owned public files persist. The browser HTTP cache
    // owns the bodies used by both ordinary document links and in-rack reads.
    function marker(key) {
        try { return win.localStorage.getItem(storagePrefix + key) ?? localMarkers.get(key); }
        catch { return localMarkers.get(key); }
    }
    function mark(key, value) {
        if (value) localMarkers.set(key, value);
        else localMarkers.delete(key);
        try {
            if (value) win.localStorage.setItem(storagePrefix + key, value);
            else win.localStorage.removeItem(storagePrefix + key);
        } catch { /* Optional storage. */ }
    }
    async function cached(path) {
        if (!staticPath(path) || !marker(path) || (versions && !Object.hasOwn(versions, path))) return null;
        try {
            const res = await win.fetch(path, { cache: 'only-if-cached', mode: 'same-origin' });
            return res.ok ? await res.text() : null;
        } catch { return null; }
    }
    async function fetchHtml(path, background) {
        const res = await win.fetch(path, {
            mode: 'same-origin', cache: 'no-cache', priority: background ? 'low' : 'auto',
            signal: AbortSignal.timeout(15000)
        });
        if (!res.ok) {
            if (res.status === 404 || res.status === 410) mark(path, null);
            throw Object.assign(new Error('Page unavailable'), { status: res.status });
        }
        const html = await res.text();
        if (win.crypto.subtle) {
            // A deployment can switch between the manifest read and this request.
            const hash = await win.crypto.subtle.digest('SHA-256', new TextEncoder().encode(html));
            const digest = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
            mark(path, digest);
        } else mark(path, 'visited');
        return html;
    }
    function read(path, { background = false } = {}) {
        if (!staticPath(path)) return Promise.reject(new Error('Unknown static page'));
        if (!inFlight.has(path)) {
            inFlight.set(path, fetchHtml(path, background).finally(() => inFlight.delete(path)));
        }
        const task = inFlight.get(path);
        return background ? task : task.finally(beginForegroundLoad(doc));
    }
    async function warmImages(images) {
        const seen = new Set();
        for (const [index, pair] of images.entries()) {
            const mode = palette();
            const path = (mode === 'dark' && pair?.dark) || pair?.light;
            const key = 'demo-' + mode + '-' + index;
            if (!thumbnailPath.test(path) || seen.has(path)) continue;
            seen.add(path);
            if (marker(key) === path) continue;
            await waitForSpareCapacity(doc);
            try {
                const response = await win.fetch(path, { priority: 'low', cache: 'force-cache', signal: AbortSignal.timeout(15000) });
                if (response.ok) { await response.arrayBuffer(); mark(key, path); }
            } catch { /* A future visit can retry a missed preview. */ }
        }
    }
    async function warm() {
        await waitForSpareCapacity(doc);
        const response = await win.fetch('/static-page-manifest.json', {
            cache: 'no-cache', priority: 'low', signal: AbortSignal.timeout(15000)
        });
        if (!response.ok) return;
        const manifest = await response.json();
        const pages = Object.entries(manifest.pages).filter(([path, hash]) => staticPath(path) && /^[a-f0-9]{64}$/.test(hash));
        versions = Object.fromEntries(pages);
        const remaining = new Set(pages.filter(([path, hash]) => marker(path) !== hash).map(([path]) => path));
        // Directory and selected-palette demo previews precede the bulk guide reads.
        if (remaining.delete('/patches/modules')) {
            await waitForSpareCapacity(doc);
            await read('/patches/modules', { background: true }).catch(() => {});
        }
        if (Array.isArray(manifest.demoThumbnails)) await warmImages(manifest.demoThumbnails.slice(0, 24));
        while (remaining.size) {
            await waitForSpareCapacity(doc);
            const path = remaining.has(hint) ? hint : remaining.values().next().value;
            remaining.delete(path);
            if (marker(path) !== versions[path]) await read(path, { background: true }).catch(() => {});
        }
    }
    function preload() {
        requested = true;
        if (!running) running = (async () => {
            while (requested) {
                requested = false;
                try { await warm(); } catch { /* Foreground navigation remains available offline. */ }
            }
        })().finally(() => { running = null; });
        return running;
    }
    function onIntent(event) {
        const link = event.target.closest?.('a[href]');
        if (link?.origin === win.location.origin && staticPath(link.pathname)) hint = link.pathname;
    }
    doc.addEventListener('pointerover', onIntent, { passive: true });
    doc.addEventListener('focusin', onIntent);
    doc.addEventListener('theme-mode-change', () => { if (versions) void preload(); });
    win.addEventListener('pageshow', event => {
        if (!event.persisted) return;
        // A native Back restoration skips HTTP navigation. Revalidate the open
        // static guide as well. In-rack visits are handled by ContentViews.
        const path = win.location.pathname;
        if (staticPath(path) && doc.getElementById('cataloguePreload')) void read(path).catch(() => {});
        void preload();
    });
    return { cached, read, preload };
}

export function getStaticPages(doc) {
    if (!loaders.has(doc)) loaders.set(doc, createLoader(doc));
    return loaders.get(doc);
}
