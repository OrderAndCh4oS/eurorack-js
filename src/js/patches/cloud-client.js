import { CATALOGUE_PAGE_SIZE } from './catalogue-state.js';
import { beginForegroundLoad } from './load-priority.js';

const ULID_PATTERN = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/;
let vendor;
export const loadCloudVendor = () => {
    const url = new URL('../../vendor/cloud.js', import.meta.url).href;
    return (vendor ||= import(/* @vite-ignore */ url));
};
export async function newRequestId() { return (await loadCloudVendor()).ulid(); }

export async function uploadThemedPreview(cloud, state, preview, assertCurrent = () => {}) {
    const light = await preview.capturePatchPreview(state, { mode: 'light' });
    assertCurrent();
    const darkImage = await preview.capturePatchPreview(state, { mode: 'dark' });
    assertCurrent();
    return cloud.uploadPreview(state, light, { darkImage, theme: 'industrial', rendererVersion: preview.PATCH_PREVIEW_RENDERER_VERSION });
}
export function savedPatchUrl(id, base = globalThis.location?.origin) {
    if (!ULID_PATTERN.test(id)) throw new Error('This patch link is invalid.');
    return new URL(`/patches/${id}`, base).href;
}
export function rackPatchUrl(id, base = globalThis.location?.origin) {
    return savedPatchUrl(id, base);
}
export function parsePatchLocation(hash, pathname = '') {
    if (/^\/patches\/modules\/?$/.test(pathname)) return null;
    const params = new URLSearchParams(hash.replace(/^#/, ''));
    const savedPath = /^\/patches\/([^/]+)\/?$/.exec(pathname);
    const sources = ['saved', 'patch', 'local'].filter(key => params.has(key));
    if (sources.length + Number(!!savedPath) > 1) throw new Error('This link points to more than one patch. Copy a new link and try again.');
    if (savedPath) {
        const id = savedPath[1];
        if (!ULID_PATTERN.test(id)) throw new Error('This patch link is invalid.');
        return { source: 'cloud', id };
    }
    if (params.has('saved')) {
        const id = params.get('saved');
        if (!ULID_PATTERN.test(id)) throw new Error('This patch link is invalid.');
        return { source: 'cloud', id };
    }
    if (params.has('local')) {
        const id = params.get('local'); if (!ULID_PATTERN.test(id)) throw new Error('This patch link is invalid.');
        return { source: 'local', id };
    }
    return params.has('patch') ? { source: 'snapshot' } : null;
}
export class CloudError extends Error {
    constructor(message, status, code) { super(message); this.name = 'CloudError'; this.status = status; this.code = code; }
}
const READ_TIMEOUT_MS = 15000;
const READ_RETRY_DELAYS = [500, 1500];
const PATCH_PRELOAD_TTL_MS = 15000;
const MAX_BACKGROUND_READS = 2;
const aborted = signal => signal.reason || new DOMException('The request was cancelled.', 'AbortError');
const transientReadError = error => error.name === 'TypeError' ||
    (error instanceof CloudError && error.code !== 'cloud_not_configured' &&
        (error.status === 408 || error.status >= 500 && error.status < 600));
function waitForRetry(delay, signal) {
    return new Promise((resolve, reject) => {
        if (signal.aborted) { reject(aborted(signal)); return; }
        const onAbort = () => { clearTimeout(timer); reject(aborted(signal)); };
        const timer = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve(); }, delay);
        signal.addEventListener('abort', onAbort, { once: true });
    });
}
export class CloudClient {
    constructor({ fetch = globalThis.fetch?.bind(globalThis), vendorLoader = loadCloudVendor } = {}) {
        this.fetch = fetch; this.vendorLoader = vendorLoader; this.pending = new Set();
        this.patchPreloads = new Map();
        this.openingPatches = new Map();
        this.activeBackgroundReads = 0;
    }
    cancel() {
        this.discardPreloadedPatch();
        this.openingPatches.clear();
        for (const controller of this.pending) controller.abort();
        this.pending.clear();
    }
    async request(path, { method = 'GET', body, signal, priority, cache = 'no-store', changesCatalogue = false } = {}) {
        const finished = beginForegroundLoad(globalThis.document);
        const controller = new AbortController(); this.pending.add(controller);
        const abort = () => controller.abort(); signal?.addEventListener('abort', abort, { once: true });
        if (signal?.aborted) controller.abort();
        const multipart = typeof FormData !== 'undefined' && body instanceof FormData;
        try {
            // Retry only reads: a failed save may already have reached the server.
            // Keep one operation registered through backoff so cancel() also stops
            // a retry that has not yet sent its next request.
            for (let attempt = 0; ; attempt++) {
                if (controller.signal.aborted) throw aborted(controller.signal);
                const attemptController = new AbortController(); let timedOut = false;
                const cancelAttempt = () => attemptController.abort();
                controller.signal.addEventListener('abort', cancelAttempt, { once: true });
                const timer = method === 'GET' ? setTimeout(() => { timedOut = true; attemptController.abort(); }, READ_TIMEOUT_MS) : null;
                try {
                    const response = await this.fetch(path, { method, credentials: 'same-origin', cache, signal: attemptController.signal,
                        ...(priority ? { priority } : {}),
                        ...(body === undefined ? {} : { headers: multipart ? {} : { 'Content-Type': 'application/json' }, body: multipart ? body : JSON.stringify(body) }) });
                    let data; try { data = await response.json(); } catch (error) {
                        if (attemptController.signal.aborted) throw error;
                        throw new CloudError('Saved patches are unavailable. Try again later.', response.status, 'unavailable');
                    }
                    if (controller.signal.aborted) throw aborted(controller.signal);
                    if (!response.ok) throw new CloudError(data.error?.message || 'The request could not be completed.', response.status, data.error?.code);
                    if (changesCatalogue && !data?.pending) globalThis.document?.dispatchEvent(new Event('public-catalogue-changed'));
                    return data;
                } catch (error) {
                    if (controller.signal.aborted) throw aborted(controller.signal);
                    if (timedOut) error = new CloudError('Saved patches are taking too long to respond. Try again.', 408, 'request_timeout');
                    if (method !== 'GET' || priority === 'low' || attempt >= READ_RETRY_DELAYS.length || !transientReadError(error)) throw error;
                } finally {
                    clearTimeout(timer); controller.signal.removeEventListener('abort', cancelAttempt);
                }
                await waitForRetry(READ_RETRY_DELAYS[attempt], controller.signal);
            }
        } finally { finished(); this.pending.delete(controller); signal?.removeEventListener('abort', abort); }
    }
    async configuration() {
        try { return await this.request('/api/config'); }
        catch (error) { if (error.name === 'AbortError') throw error; return { enabled: false, authEnabled: false, imagesEnabled: false, unavailable: true }; }
    }
    me() { return this.request('/api/me'); }
    updateProfile(name) { return this.request('/api/me', { method: 'PATCH', body: { name }, changesCatalogue: true }); }
    list({ publicOnly = false, cursor, query = '', sort = 'newest', period = 'all' } = {}, { signal } = {}) {
        const params = new URLSearchParams(); if (cursor) params.set('cursor', cursor); if (query) params.set('q', query);
        if (publicOnly) { params.set('sort', sort); params.set('period', period); }
        return this.request(`/api/${publicOnly ? 'public-patches' : 'patches'}?${params}`, { signal, cache: publicOnly ? 'no-cache' : 'no-store' });
    }
    preloadPatch(location) {
        if (location.pathname !== '/' && !/^\/patches\/[^/]+\/?$/.test(location.pathname)) return;
        if (new URLSearchParams(location.search).get('view') === 'details') return;
        let target;
        try { target = parsePatchLocation(location.hash, location.pathname); } catch { return; }
        if (target?.source === 'cloud') this.preloadPatchId(target.id, undefined, 'direct');
    }
    preloadPatchId(id, revision, reason = 'row') {
        if (!ULID_PATTERN.test(id) || this.openingPatches.has(id)) return;
        const existing = this.patchPreloads.get(id);
        if (existing && (!revision || existing.revision === revision) && existing.expiresAt > Date.now()) {
            if (!existing.promise && reason === 'direct') this.startPatchRead(existing, 'high');
            else if (reason === 'intent') existing.intent = true;
            return;
        }
        this.discardPreloadedPatch(id);
        if (this.patchPreloads.size >= CATALOGUE_PAGE_SIZE) {
            this.discardPreloadedPatch(this.patchPreloads.keys().next().value);
        }
        const entry = { id, revision, intent: reason === 'intent', expiresAt: Infinity };
        this.patchPreloads.set(id, entry);
        if (reason === 'direct') this.startPatchRead(entry, 'high');
        else this.drainPatchQueue();
    }
    drainPatchQueue() {
        if (this.activeBackgroundReads >= MAX_BACKGROUND_READS) return;
        // A hover or keyboard focus advances ahead of speculative first-row reads.
        const waiting = [...this.patchPreloads.values()].filter(entry => !entry.promise);
        for (const entry of waiting.sort((a, b) => Number(b.intent) - Number(a.intent))) {
            this.startPatchRead(entry, 'low');
            if (this.activeBackgroundReads >= MAX_BACKGROUND_READS) break;
        }
    }
    startPatchRead(entry, priority) {
        const { id } = entry;
        entry.priority = priority;
        entry.controller = new AbortController();
        if (priority === 'low') this.activeBackgroundReads++;
        entry.promise = this.request(`/api/patches/${id}`, { signal: entry.controller.signal, priority });
        // Never persist a patch read or share it across tabs. Start the short reuse window
        // when a response arrives; an in-flight startup GET keeps its normal timeout/retries.
        const expire = () => {
            if (this.patchPreloads.get(id) !== entry) return;
            entry.expiresAt = Date.now() + PATCH_PRELOAD_TTL_MS;
            entry.timer = setTimeout(() => this.discardPreloadedPatch(id), PATCH_PRELOAD_TTL_MS);
        };
        entry.promise.then(expire, () => {
            if (this.patchPreloads.get(id) !== entry) return;
            if (priority === 'low') this.discardPreloadedPatch(id);
            else expire(); // Show the direct link's actual error when the rack starts.
        }).finally(() => {
            if (priority === 'low') { this.activeBackgroundReads--; this.drainPatchQueue(); }
        });
    }
    discardPreloadedPatch(id) {
        if (id === undefined) {
            for (const key of this.patchPreloads.keys()) this.discardPreloadedPatch(key);
            return;
        }
        const entry = this.patchPreloads.get(id);
        if (!entry) return;
        clearTimeout(entry.timer);
        entry.controller?.abort();
        this.patchPreloads.delete(id);
    }
    reconcilePatchList(records) {
        for (const [id, entry] of this.patchPreloads) {
            if (entry.priority !== 'high' && !records.some(record => record.id === id && record.revision === entry.revision)) {
                this.discardPreloadedPatch(id);
            }
        }
    }
    get(id, revision) {
        if (this.openingPatches.has(id)) return this.openingPatches.get(id);
        const entry = this.patchPreloads.get(id);
        if (entry && ((revision && revision !== entry.revision) || entry.expiresAt <= Date.now())) this.discardPreloadedPatch(id);
        let read;
        if (this.patchPreloads.delete(id)) {
            clearTimeout(entry.timer);
            if (!entry.promise) this.startPatchRead(entry, 'high');
            read = entry.promise;
            if (entry.priority === 'low') read = read.catch(error => {
                if (!transientReadError(error)) throw error;
                return this.request(`/api/patches/${id}`, { priority: 'high' });
            });
        } else read = this.request(`/api/patches/${id}`, { priority: 'high' });
        const result = read.finally(() => {
            if (this.openingPatches.get(id) === result) this.openingPatches.delete(id);
        });
        this.openingPatches.set(id, result);
        return result;
    }
    ensurePreviews(id, signal) { return this.request(`/api/patches/${id}/previews`, { method: 'POST', signal, changesCatalogue: true }); }
    create(body) { return this.request('/api/patches', { method: 'POST', body, changesCatalogue: body.visibility === 'public' }); }
    update(id, body) { this.discardPreloadedPatch(id); return this.request(`/api/patches/${id}`, { method: 'PUT', body, changesCatalogue: true }); }
    copy(id, body) { return this.request(`/api/patches/${id}/copies`, { method: 'POST', body }); }
    visibility(id, body) { this.discardPreloadedPatch(id); return this.request(`/api/patches/${id}/visibility`, { method: 'PUT', body, changesCatalogue: true }); }
    remove(id, expectedRevision) { this.discardPreloadedPatch(id); return this.request(`/api/patches/${id}`, { method: 'DELETE', body: { expectedRevision }, changesCatalogue: true }); }
    like(id, liked) { this.discardPreloadedPatch(id); return this.request(`/api/patches/${id}/like`, { method: 'PUT', body: { liked }, changesCatalogue: true }); }
    uploadPreview(state, blob, { darkImage, theme = 'industrial-light', rendererVersion = 'rack-v1' } = {}) {
        const body = new FormData(); body.append('image', blob, 'rack.png'); body.append('state', JSON.stringify(state));
        if (darkImage) body.append('darkImage', darkImage, 'rack-dark.png');
        body.append('theme', theme); body.append('rendererVersion', rendererVersion);
        return this.request('/api/patch-previews', { method: 'POST', body });
    }
    async auth() { return (this.authClient ||= (await this.vendorLoader()).createAuthClient({ basePath: '/api/auth' })); }
    async signIn(callbackURL = globalThis.location.href) {
        const result = await (await this.auth()).signIn.social({ provider: 'google', callbackURL });
        if (result.error) throw new Error(result.error.message || 'Could not sign in. Try again.');
        return result;
    }
    async sendEmailLink(email) {
        const { error } = await (await this.auth()).signIn.magicLink({ email });
        if (error) throw new Error(error.message || 'Could not send the sign-in link. Try again.');
    }
    async confirmEmailLink(token) {
        const { error } = await (await this.auth()).magicLink.confirm({ token });
        if (error) throw new Error(error.message || 'Could not sign in. Request a new link.');
    }
    async signOut() {
        const result = await (await this.auth()).signOut();
        if (result.error) throw new Error(result.error.message || 'Could not sign out. Try again.');
        this.cancel();
    }
}
