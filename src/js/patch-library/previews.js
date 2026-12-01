import { MAX_PREVIEW_BACKFILL_ATTEMPTS, element, needsPreviewWork } from './helpers.js';

export async function cacheLocalListPreviews(library, records, signal) {
    const preview = await library.previewLoader().catch(() => null);
    if (!preview) return;
    for (const record of records) {
        if (signal.aborted) return;
        try { await preview.cacheLocalPatchPreviews(record.state); }
        catch { /* A patch that cannot render should not hold up the page. */ }
    }
}

export function showCloudPreview(library, frame, record, previous) {
    const images = library.app.themeMode === 'dark' ? record.images.dark ?? record.images : record.images;
    const reuse = previous?.url === images.thumbnail && previous.visibility === record.visibility;
    const img = reuse ? previous.image : frame.querySelector('img') || element(library.document, 'img');
    img.alt = `Rack for ${record.name}`;
    img.loading = 'lazy';
    img.decoding = 'async';
    const signal = library.previewAbort.signal;
    const sources = [images.thumbnail, images.thumbnail];
    if (images.thumbnail !== record.images.thumbnail) sources.push(record.images.thumbnail);
    let attempt = 0;
    const failed = () => {
        if (signal.aborted || !frame.isConnected || img.parentNode !== frame) return;
        const next = sources[++attempt];
        if (!next) {
            frame.replaceChildren(element(library.document, 'span', 'Preview unavailable', 'patch-preview-placeholder'));
            return;
        }
        const timer = library.window.setTimeout(() => {
            if (!signal.aborted && img.parentNode === frame && img.onerror === failed) img.src = next;
        }, 750);
        signal.addEventListener('abort', () => library.window.clearTimeout(timer), { once: true });
    };
    img.onerror = failed;
    if (img.getAttribute('src') !== images.thumbnail) img.src = images.thumbnail;
    if (img.hasAttribute('data-dark-srcset')) {
        // The live card's src now matches the current palette, including in dark mode.
        img.removeAttribute('srcset');
        delete img.dataset.darkSrcset;
        delete img.dataset.lightSrcset;
    }
    if (img.parentNode !== frame) frame.replaceChildren(img);
}

export function setPreviewStatus(library, message) {
    library.previewStatus = message;
    const status = library.surface.querySelector('.patch-preview-status');
    if (status) {
        status.textContent = message;
        status.hidden = !message;
    }
}

export async function fillCloudPreviews(library, records, signal, retryDelay = 2000, attempt = 0) {
    if (signal.aborted || !records.some(needsPreviewWork)) return;
    library.setPreviewStatus(records.some(record => !record.images?.dark?.thumbnail) ? 'Generating missing patch previews…' : 'Checking patch previews…');
    const pending = [];
    for (const record of records) {
        if (signal.aborted) return;
        if (!needsPreviewWork(record)) continue;
        try {
            const result = await library.cloud.ensurePreviews(record.id, signal);
            if (signal.aborted) return;
            if (result.pending) { pending.push(record); continue; }
            if (result.revision !== record.revision) continue;
            Object.assign(record, { images: result.images, previewId: result.previewId });
            delete record.needsPreviewCheck;
            const card = library.surface.querySelector(`[data-patch-source="cloud"][data-patch-id="${record.id}"]`);
            const frame = card?.querySelector('.patch-preview-frame');
            if (frame) library.showCloudPreview(frame, record);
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
        const timer = library.window.setTimeout(() => {
            void library.fillCloudPreviews(pending, signal, Math.min(10000, retryDelay * 2), attempt + 1);
        }, retryDelay);
        signal.addEventListener('abort', () => library.window.clearTimeout(timer), { once: true });
    } else {
        const page = library.view === 'public' ? library.publicPatches : library.accountPatches;
        library.setPreviewStatus(page.some(needsPreviewWork) ? 'Some previews are unavailable. This page will retry on your next visit.' : '');
    }
}

export function observePreview(library, frame, record) {
    const signal = library.previewAbort.signal;
    const mode = library.app.themeMode || 'light';
    const render = async () => {
        try {
            const preview = await library.previewLoader();
            if (!frame.isConnected || signal.aborted) return;
            const unavailable = () => {
                if (frame.isConnected && !signal.aborted) {
                    frame.replaceChildren(element(library.document, 'span', 'Preview unavailable', 'patch-preview-placeholder'));
                }
            };
            const show = (url, dimensions, retry) => {
                if (!frame.isConnected || signal.aborted) return;
                const img = element(library.document, 'img');
                img.alt = `Rack for ${record.name}`;
                img.loading = 'lazy';
                img.decoding = 'async';
                if (dimensions) { img.width = dimensions.width; img.height = dimensions.height; }
                img.onerror = retry || unavailable;
                img.src = url;
                frame.replaceChildren(img);
            };
            const capture = async () => {
                const url = await preview.getPatchPreviewObjectUrl(record.state, {
                    ...preview.PATCH_THUMBNAIL_OPTIONS,
                    mode,
                    signal,
                    persistent: record.source === 'local' || record.source === 'test'
                });
                show(url);
            };
            const staticPreview = record.source === 'test' && await preview.getTestPatchPreview?.(record.state, record.key || record.name, mode);
            if (staticPreview) show(staticPreview.url, staticPreview, () => { void capture().catch(unavailable); });
            else await capture();
        } catch {
            if (frame.isConnected && !signal.aborted) {
                frame.replaceChildren(element(library.document, 'span', 'Preview unavailable', 'patch-preview-placeholder'));
            }
        }
    };
    if (library.window.IntersectionObserver) {
        if (!library.observer) {
            library.observer = new library.window.IntersectionObserver(entries => {
                for (const entry of entries) {
                    if (entry.isIntersecting) {
                        library.observer.unobserve(entry.target);
                        entry.target.renderPreview();
                    }
                }
            }, { root: library.surface, rootMargin: '180px' });
        }
        frame.renderPreview = render;
        library.observer.observe(frame);
    } else {
        frame.firstChild.textContent = 'Preview unavailable';
    }
}

export function captureCloudPreviews(library) {
    const previews = new Map();
    for (const card of library.surface.querySelectorAll('.patch-entry[data-patch-source="cloud"]')) {
        const image = card.querySelector('.patch-preview-frame img');
        if (!image || (image.complete && !image.naturalWidth)) continue;
        const visibility = card.dataset.patchVisibility || library.surface.dataset.serverCatalogue;
        const url = image.getAttribute('srcset') || image.getAttribute('src');
        previews.set(card.dataset.patchId, { image, url, visibility });
    }
    return previews;
}

export function warmSavedThumbnail(library, record) {
    const thumbnail = row => (library.app.themeMode === 'dark' && row.images?.dark?.thumbnail) || row.images?.thumbnail;
    const url = thumbnail(record);
    if (!url?.startsWith('/patches/' + record.id + '/images/')) return;
    if (record.visibility === 'public' && library.publicCatalogue?.peek()?.patches.some(row => row.id === record.id && thumbnail(row) === url)) return;
    const shown = [...library.surface.querySelectorAll('.patch-preview-frame img')].some(img =>
        img.getAttribute('src') === url && (!library.surface.hidden || (img.complete && img.naturalWidth)));
    if (!shown) {
        const image = new library.window.Image();
        image.fetchPriority = 'low';
        image.decoding = 'async';
        image.src = url;
    }
}
