import { assert, id, hash, HttpError } from './primitives.js';
import { createImageByteCache } from '../storage/image-byte-cache.js';

const VARIANT_PATTERN = /^(?:dark-)?(?:full|thumbnail|social)$/;

function accessible(patch, user) {
    assert(patch && (patch.visibility === 'public' || patch.ownerId === user?.id), 'Patch not found.', 404, 'not_found');
    return patch;
}

function logCause(error) {
    return { name: error?.name || 'Error', code: typeof error?.code === 'string' ? error.code : undefined };
}

/**
 * Lean image delivery & garbage-cleanup service shared by `api/images`,
 * `api/internal/cleanup-previews`, and `createPatchService`.
 * Never imports `sharp`, patch validators (94 synth modules), auth, or Playwright.
 */
export function createImageService({ store, imageStore, now = () => new Date() }) {
    // Only content-addressed immutable object bytes are cached; authorization is always checked per request.
    const imageBytes = createImageByteCache();

    return {
        async image(user, patchId, previewId, variant, { includeAccess = false, ifNoneMatch, head = false } = {}) {
            id(patchId);
            id(previewId);
            assert(VARIANT_PATTERN.test(variant), 'Image not found.', 404, 'not_found');
            assert(imageStore, 'Previews are unavailable. Try again later.', 503, 'images_unavailable');
            // One fresh joined read, without the global mutation lock. Never cache
            // authorization: this runs even on a byte-cache hit or conditional GET.
            const access = accessible(await store.getImageAccess(patchId, previewId), user);
            const stored = access.variants[variant];
            assert(stored, 'Image not found.', 404, 'not_found');
            const contentType = stored.contentType || 'image/png';
            const etag = `"${hash({ key: stored.key, bytes: stored.bytes, contentType })}"`;
            const notModified = typeof ifNoneMatch === 'string' && ifNoneMatch.split(',').some(value => value.trim() === '*' || value.trim().replace(/^W\//, '') === etag);
            const headers = { visibility: access.visibility, contentType, etag, length: stored.bytes };
            if (includeAccess && (notModified || head)) return { ...headers, bytes: null, notModified };
            let bytes;
            try {
                bytes = await imageBytes.get(stored.key, () => imageStore.get(stored.key));
            } catch (error) {
                console.error('Rack preview image read failed', { patchId, variant, ...logCause(error) });
                throw new HttpError(503, 'image_unavailable', 'Preview unavailable. Try again later.');
            }
            // Storage may be slow. Recheck visibility and the active image after retrieval so a
            // privacy change or newer saved rack cannot be overtaken by an in-flight download.
            const latest = accessible(await store.getImageAccess(patchId, previewId), user);
            assert(latest.stateHash === access.stateHash && latest.variants[variant]?.key === stored.key, 'Image not found.', 404, 'not_found');
            return includeAccess ? { ...headers, bytes, visibility: latest.visibility, length: bytes.length } : bytes;
        },
        async cleanupPreviews() {
            assert(imageStore, 'Image storage is not configured.', 503, 'images_unavailable');
            // A 24 hour grace period keeps failed/slow saves retryable. Detach associations and
            // queue their unused keys atomically; remote object deletion cannot be rolled back.
            const removed = await store.transaction(async tx => {
                let removed = 0;
                const candidates = new Set();
                const before = new Date(now().getTime() - 86400000).toISOString();
                for (const preview of await tx.listUnusedPreviews(before, 25)) {
                    for (const variant of Object.values(preview.variants)) candidates.add(variant.key);
                    await tx.deletePreview(preview.id);
                    removed++;
                }
                for (const key of candidates) if (await tx.objectReferences(key) === 0) await tx.addGarbage(key);
                if (typeof tx.pruneRates === 'function') {
                    await tx.pruneRates(Math.floor(now().getTime() / 60000) - 1440);
                }
                return removed;
            });
            const garbage = await store.listGarbage(75);
            for (let offset = 0; offset < garbage.length; offset += 5) {
                // Only internally generated immutable keys are ever enqueued. Once their final
                // association is removed, neither a copy nor a save can introduce a new one.
                await Promise.all(garbage.slice(offset, offset + 5).map(async key => {
                    try {
                        await imageStore.delete(key);
                        await store.deleteGarbage(key);
                    } catch (error) {
                        // The durable queue retains failed deletions for the next run.
                        console.warn('Rack preview object cleanup failed; will retry', logCause(error));
                    }
                }));
            }
            return { removed, pendingObjects: await store.garbageCount() };
        }
    };
}
