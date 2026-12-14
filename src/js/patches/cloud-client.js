import { fitPreviewUpload } from '../previews/preview-upload.js';
import { anonymousCard, CATALOGUE_PAGE_SIZE } from './catalogue-state.js';
import { beginForegroundLoad } from '../site/load-priority.js';

const ULID_PATTERN = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/;
let vendor;
const loadCloudVendor = () => {
    const url = new URL('../../vendor/cloud.js', import.meta.url).href;
    return (vendor ||= import(/* @vite-ignore */ url).catch(error => {
        vendor = null;
        throw error;
    }));
};
function assertPatchId(id) {
    if (typeof id !== 'string' || !ULID_PATTERN.test(id)) throw new Error('This patch link is invalid.');
    return id;
}
export async function newRequestId() { return (await loadCloudVendor()).ulid(); }

export async function uploadThemedPreview(cloud, state, preview, assertCurrent = () => {}) {
    const light = await fitPreviewUpload(await preview.capturePatchPreview(state, { mode: 'light' }));
    assertCurrent();
    const darkImage = await fitPreviewUpload(await preview.capturePatchPreview(state, { mode: 'dark' }));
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
class CloudError extends Error {
    constructor(message, status, code) { super(message); this.name = 'CloudError'; this.status = status; this.code = code; }
}
const READ_TIMEOUT_MS = 15000;
const WRITE_TIMEOUT_MS = 30000;
const AUTH_TIMEOUT_MS = 20000;
const READ_RETRY_DELAYS = [500, 1500];
const PATCH_PRELOAD_TTL_MS = 15000;
const MAX_BACKGROUND_READS = 2;
function withTimeout(promise, ms, message) {
    let timer;
    return Promise.race([
        promise,
        new Promise((_, reject) => {
            timer = setTimeout(() => reject(new CloudError(message, 408, 'request_timeout')), ms);
        })
    ]).finally(() => clearTimeout(timer));
}
const aborted = signal => signal.reason || new DOMException('The request was cancelled.', 'AbortError');
const transientReadError = error => error.name === 'TypeError' ||
    (error instanceof CloudError && error.code !== 'cloud_not_configured' &&
        (error.status === 408 || error.status >= 500 && error.status < 600));
function notifyCatalogue(detail) {
    globalThis.document?.dispatchEvent(new CustomEvent('public-catalogue-changed', { detail }));
}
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
        this.discardSavedPatches();
        this.discardPreloadedPatch();
        this.patchWrites = null;
        this.openingPatches.clear();
        for (const controller of this.pending) controller.abort();
        this.pending.clear();
    }
    async request(path, { method = 'GET', body, signal, priority, cache = 'no-store', changesCatalogue = false, onSuccess } = {}) {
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
                const timeoutMs = method === 'GET' ? READ_TIMEOUT_MS : WRITE_TIMEOUT_MS;
                const timer = setTimeout(() => { timedOut = true; attemptController.abort(); }, timeoutMs);
                try {
                    const response = await this.fetch(path, { method, credentials: 'same-origin', cache, signal: attemptController.signal,
                        ...(priority ? { priority } : {}),
                        ...(body === undefined ? {} : { headers: multipart ? {} : { 'Content-Type': 'application/json' }, body: multipart ? body : JSON.stringify(body) }) });
                    let data; try { data = await response.json(); } catch (error) {
                        if (attemptController.signal.aborted) throw error;
                        console.warn('Cloud API returned non-JSON response', { method, path: path.split('?')[0], status: response.status });
                        throw new CloudError('Saved patches are unavailable. Try again later.', response.status, 'unavailable');
                    }
                    if (controller.signal.aborted) throw aborted(controller.signal);
                    if (!response.ok) throw new CloudError(data.error?.message || 'The request could not be completed.', response.status, data.error?.code);
                    if (onSuccess) data = onSuccess(data);
                    if (changesCatalogue && !data?.pending) notifyCatalogue();
                    return data;
                } catch (error) {
                    if (controller.signal.aborted) throw aborted(controller.signal);
                    if (timedOut) error = new CloudError('Saved patches are taking too long to respond. Try again.', 408, 'request_timeout');
                    if (method !== 'GET' || priority === 'low' || attempt >= READ_RETRY_DELAYS.length || !transientReadError(error)) {
                        if (priority !== 'low' && (!(error instanceof CloudError) || error.status >= 500 || error.status === 408)) {
                            console.warn('Cloud API request failed', {
                                method,
                                path: path.split('?')[0],
                                status: error?.status,
                                code: error?.code,
                                name: error?.name || 'Error'
                            });
                        }
                        throw error;
                    }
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
    updateProfile(name) {
        return this.request('/api/me', { method: 'PATCH', body: { name }, changesCatalogue: true,
            onSuccess: user => { this.discardSavedPatches(); return user; } });
    }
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
        if (existing && (!revision || existing.revision === revision || (existing.saved && existing.revision > revision)) && existing.expiresAt > Date.now()) {
            if (existing.saved) return;
            if (!existing.promise && reason === 'direct') this.startPatchRead(existing, 'high');
            else if (reason === 'intent') existing.intent = true;
            return;
        }
        this.discardPreloadedPatch(id);
        const entry = { id, revision, intent: reason === 'intent', expiresAt: Infinity };
        this.storePatchEntry(entry);
        if (reason === 'direct') this.startPatchRead(entry, 'high');
        else this.drainPatchQueue();
    }
    storePatchEntry(entry) {
        if (this.patchPreloads.size >= CATALOGUE_PAGE_SIZE) this.discardPreloadedPatch(this.patchPreloads.keys().next().value);
        this.patchPreloads.set(entry.id, entry);
    }
    expirePatchEntry(entry) {
        if (this.patchPreloads.get(entry.id) !== entry) return;
        entry.expiresAt = Date.now() + PATCH_PRELOAD_TTL_MS;
        entry.timer = setTimeout(() => this.discardPreloadedPatch(entry.id), PATCH_PRELOAD_TTL_MS);
    }
    drainPatchQueue() {
        if (this.activeBackgroundReads >= MAX_BACKGROUND_READS) return;
        // A hover or keyboard focus advances ahead of speculative first-row reads.
        const waiting = [...this.patchPreloads.values()].filter(entry => !entry.promise && !entry.saved);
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
        const expire = () => this.expirePatchEntry(entry);
        entry.promise.then(expire, () => {
            if (this.patchPreloads.get(id) !== entry) return;
            if (priority === 'low') this.discardPreloadedPatch(id);
            else expire(); // Show the direct link's actual error when the rack starts.
        }).finally(() => {
            if (priority === 'low') { this.activeBackgroundReads--; this.drainPatchQueue(); }
        });
    }
    discardSavedPatches() {
        for (const [id, entry] of this.patchPreloads) {
            if (entry.saved) this.discardPreloadedPatch(id);
        }
    }
    discardPreloadedPatch(id) {
        if (id === undefined) {
            for (const [key, entry] of this.patchPreloads) {
                if (!entry.saved) this.discardPreloadedPatch(key);
            }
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
            if (entry.saved) {
                if (records.some(record => record.id === id && record.revision > entry.revision)) this.discardPreloadedPatch(id);
                continue;
            }
            if (entry.priority !== 'high' && !records.some(record => record.id === id && record.revision === entry.revision)) {
                this.discardPreloadedPatch(id);
            }
        }
    }
    get(id, revision) {
        assertPatchId(id);
        const entry = this.patchPreloads.get(id);
        if (entry?.saved && entry.expiresAt > Date.now() && (!revision || entry.revision >= revision)) {
            return Promise.resolve(structuredClone(entry.saved));
        }
        const previous = this.openingPatches.get(id);
        if (previous && !(revision && previous.revision && revision > previous.revision)) return previous.promise;
        if (entry && ((revision && revision !== entry.revision) || entry.expiresAt <= Date.now())) this.discardPreloadedPatch(id);
        let read, controller;
        if (this.patchPreloads.delete(id)) {
            clearTimeout(entry.timer);
            if (!entry.promise) this.startPatchRead(entry, 'high');
            controller = entry.controller;
            read = entry.promise;
            if (entry.priority === 'low') read = read.catch(error => {
                if (!transientReadError(error)) throw error;
                return this.request(`/api/patches/${id}`, { priority: 'high', signal: controller.signal });
            });
        } else {
            controller = new AbortController();
            read = this.request(`/api/patches/${id}`, { priority: 'high', signal: controller.signal });
        }
        // A confirmed write can complete this opening immediately, even if the GET
        // started earlier and its response is still buffered on the network.
        const opening = { controller, revision: revision ?? entry?.revision };
        opening.promise = new Promise((resolve, reject) => {
            opening.resolve = resolve;
            opening.reject = reject;
            read.then(resolve, reject);
        });
        this.openingPatches.set(id, opening);
        if (previous) {
            previous.resolve(opening.promise);
            previous.controller.abort();
        }
        const clear = () => {
            if (this.openingPatches.get(id) === opening) this.openingPatches.delete(id);
        };
        opening.promise.then(clear, clear);
        return opening.promise;
    }
    async writePatch(path, method, body, { existingId, deleting = false } = {}) {
        const prior = this.patchPreloads.get(existingId);
        if (existingId && !prior?.saved) this.discardPreloadedPatch(existingId);
        // Keep revision order until all overlapping writes have returned, including
        // creates and forks for which the server assigns the destination ID.
        const writes = this.patchWrites ??= { pending: 0, confirmed: new Map() };
        writes.pending++;
        try {
            return await this.request(path, { method, body, onSuccess: data => this.confirmPatch(data, {
                id: deleting ? existingId : data?.id,
                revision: deleting ? body.expectedRevision + 1 : data?.revision,
                existing: !!existingId, deleting, versions: writes.confirmed
            }) });
        } catch (error) {
            if (error.code === 'revision_conflict' && existingId && this.patchWrites === writes) {
                const cached = this.patchPreloads.get(existingId);
                if (cached && cached.revision <= body.expectedRevision) this.discardPreloadedPatch(existingId);
            }
            throw error;
        } finally {
            writes.pending--;
            if (!writes.pending && this.patchWrites === writes) this.patchWrites = null;
        }
    }
    confirmPatch(data, { id, revision, existing, deleting, versions }) {
        if (!ULID_PATTERN.test(id) || !Number.isSafeInteger(revision) || (!deleting && !data?.state)) return data;
        const entry = this.patchPreloads.get(id);
        const opening = this.openingPatches.get(id);
        const confirmedRevision = versions.get(id) ?? 0;
        if (confirmedRevision === revision && entry?.saved) return structuredClone(entry.saved);
        if (revision < Math.max(confirmedRevision, entry?.revision ?? 0, opening?.revision ?? 0)) {
            if (entry?.saved) return structuredClone(entry.saved);
            throw new CloudError('A newer change was already saved.', 409, 'revision_conflict');
        }
        versions.set(id, revision);
        this.discardPreloadedPatch(id);
        if (deleting) {
            opening?.reject(new CloudError('Patch not found.', 404, 'not_found'));
        } else {
            const confirmed = { id, revision, saved: structuredClone(data) };
            this.storePatchEntry(confirmed);
            this.expirePatchEntry(confirmed);
            if (opening) opening.resolve(structuredClone(data));
        }
        if (opening) {
            this.openingPatches.delete(id);
            opening.controller.abort();
        }
        let detail;
        if (!deleting && data.visibility === 'public') detail = { type: 'upsert', record: anonymousCard(data) };
        else if (existing) detail = { type: 'remove', id, revision };
        if (detail) notifyCatalogue(detail);
        return data;
    }
    ensurePreviews(id, signal) {
        assertPatchId(id);
        return this.request(`/api/patches/${id}/previews`, { method: 'POST', signal, onSuccess: data => {
            if (data.pending) return data;
            const entry = this.patchPreloads.get(id);
            if (entry?.saved && data.revision < entry.revision) return data;
            if (entry?.saved && data.revision === entry.revision && data.images) {
                entry.saved.images = structuredClone(data.images);
                entry.saved.previewId = data.previewId;
                delete entry.saved.needsPreviewCheck;
                if (entry.saved.visibility === 'public') notifyCatalogue({ type: 'upsert', record: anonymousCard(entry.saved) });
            } else {
                if (entry?.saved) this.discardPreloadedPatch(id);
                notifyCatalogue();
            }
            return data;
        } });
    }
    create(body) { return this.writePatch('/api/patches', 'POST', body); }
    update(id, body) { assertPatchId(id); return this.writePatch(`/api/patches/${id}`, 'PUT', body, { existingId: id }); }
    copy(id, body) { assertPatchId(id); return this.writePatch(`/api/patches/${id}/copies`, 'POST', body); }
    visibility(id, body) { assertPatchId(id); return this.writePatch(`/api/patches/${id}/visibility`, 'PUT', body, { existingId: id }); }
    remove(id, expectedRevision) { assertPatchId(id); return this.writePatch(`/api/patches/${id}`, 'DELETE', { expectedRevision }, { existingId: id, deleting: true }); }
    like(id, liked) { assertPatchId(id); this.discardPreloadedPatch(id); return this.request(`/api/patches/${id}/like`, { method: 'PUT', body: { liked }, changesCatalogue: true }); }
    uploadPreview(state, blob, { darkImage, theme = 'industrial-light', rendererVersion = 'rack-v1' } = {}) {
        const extension = image => image.type === 'image/webp' ? 'webp' : image.type === 'image/jpeg' ? 'jpg' : 'png';
        const body = new FormData();
        body.append('image', blob, `rack.${extension(blob)}`);
        body.append('state', JSON.stringify(state));
        if (darkImage) body.append('darkImage', darkImage, `rack-dark.${extension(darkImage)}`);
        body.append('theme', theme); body.append('rendererVersion', rendererVersion);
        return this.request('/api/patch-previews', { method: 'POST', body });
    }
    async auth() { return (this.authClient ||= (await this.vendorLoader()).createAuthClient({ basePath: '/api/auth' })); }
    async signIn(callbackURL = globalThis.location.href) {
        const client = await this.auth();
        const result = await withTimeout(client.signIn.social({ provider: 'google', callbackURL }), AUTH_TIMEOUT_MS, 'Sign-in is taking too long to respond. Try again.');
        if (result.error) throw new Error(result.error.message || 'Could not sign in. Try again.');
        return result;
    }
    async sendEmailLink(email) {
        const client = await this.auth();
        const { error } = await withTimeout(client.signIn.magicLink({ email }), AUTH_TIMEOUT_MS, 'Sign-in is taking too long to respond. Try again.');
        if (error) throw new Error(error.message || 'Could not send the sign-in link. Try again.');
    }
    async confirmEmailLink(token) {
        const client = await this.auth();
        const { error } = await withTimeout(client.magicLink.confirm({ token }), AUTH_TIMEOUT_MS, 'Sign-in is taking too long to respond. Try again.');
        if (error) throw new Error(error.message || 'Could not sign in. Request a new link.');
    }
    async signOut() {
        const client = await this.auth();
        const result = await withTimeout(client.signOut(), AUTH_TIMEOUT_MS, 'Sign-out is taking too long to respond. Try again.');
        if (result.error) throw new Error(result.error.message || 'Could not sign out. Try again.');
        this.cancel();
    }
}
