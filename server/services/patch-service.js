import { ulid } from 'ulid';
import { LIMITS, assert, id, revision, hash, textField, publicName, visibility, HttpError } from './primitives.js';
import { createImageService } from './image-service.js';
import {
    accessible,
    createPatchReadService,
    patchImages,
    previewFields,
    projectPatch,
    projectionContext,
    safeName,
    signedIn
} from './patch-read-service.js';
import { PATCH_PREVIEW_MODES, PATCH_PREVIEW_RENDERER_VERSION } from '../../src/js/previews/patch-preview.js';

let validationPromise;
function loadValidation() {
    if (!validationPromise) {
        const pending = import('./validation.js').catch(error => {
            if (validationPromise === pending) validationPromise = undefined;
            throw error;
        });
        validationPromise = pending;
    }
    return validationPromise;
}

let rasterizerPromise;
function loadRasterizer() {
    if (!rasterizerPromise) {
        const pending = import('../rendering/image-raster.js').catch(error => {
            if (rasterizerPromise === pending) rasterizerPromise = undefined;
            throw error;
        });
        rasterizerPromise = pending;
    }
    return rasterizerPromise;
}

const imageVariants = ['full', 'thumbnail', 'social'];
const variantName = (mode, variant) => mode === 'dark' ? `dark-${variant}` : variant;
const renderLeaseMs = 150000;

async function unavailablePreviewRenderer() {
    throw new HttpError(503, 'preview_renderer_unavailable', 'Preview rendering is unavailable. Try again later.');
}

export function createPatchService({
    store,
    imageStore,
    now = () => new Date(),
    generateId = ulid,
    contracts,
    renderPreviews = unavailablePreviewRenderer
}) {
    const reader = createPatchReadService({ store, now });
    const imageDelivery = createImageService({ store, imageStore, now });
    let activePreviewRenders = 0;
    const timestamp = () => now().toISOString();
    const readTx = work => (store.readTransaction ? store.readTransaction(work) : store.transaction(work));
    const logCause = error => ({ name: error?.name || 'Error', code: typeof error?.code === 'string' ? error.code : undefined });

    function owned(patch, user) {
        signedIn(user);
        assert(patch && patch.ownerId === user.id, 'Patch not found.', 404, 'not_found');
        return patch;
    }
    function current(patch, expected) {
        assert(patch.revision === revision(expected), 'This patch has changed. Reload it or save a copy.', 409, 'revision_conflict');
    }
    async function authorName(tx, user, body, fallback = user.name) {
        // Older clients still send their cached patch credit. Accept a valid value
        // but only profile editing may change the account's public identity.
        if (body.authorName !== undefined) publicName(body.authorName);
        return (await tx.getProfiles([user.id])).get(user.id)?.name || safeName(fallback);
    }
    async function rate(tx, user, kind, maximum) {
        const allowed = await tx.consumeRate(`${kind}:${user.id}`, Math.floor(now().getTime() / 60000), maximum);
        assert(allowed, 'Too many requests. Try again in a minute.', 429, 'rate_limited');
    }
    async function rateForKey(tx, key, kind, maximum) {
        const allowed = await tx.consumeRate(`${kind}:${key}`, Math.floor(now().getTime() / 60000), maximum);
        assert(allowed, 'Too many requests. Try again in a minute.', 429, 'rate_limited');
    }
    async function quota(tx, user, nextBytes, previousBytes = 0, creating = false) {
        const totals = await tx.totals(user.id);
        assert(!creating || totals.count < LIMITS.patches, 'Patch limit reached. Delete a patch or save in this browser.', 413, 'patch_quota');
        assert(totals.stateBytes - previousBytes + nextBytes <= LIMITS.accountStateBytes, 'Your account storage is full. Delete a patch or save in this browser.', 413, 'storage_quota');
    }
    async function previewFor(tx, previewId, user, stateHash, required) {
        if (!previewId) {
            assert(!required, 'Save this patch with a preview before making it public.', 400, 'preview_required');
            return null;
        }
        const preview = await tx.getPreview(id(previewId, 'previewId'));
        assert(preview && preview.ownerId === user.id, 'Rack preview not found.', 404, 'preview_not_found');
        assert(preview.stateHash === stateHash, 'The preview is out of date. Save the patch again.', 409, 'preview_mismatch');
        return preview;
    }
    async function storeVariants(groupId, rasters, commit) {
        const uploaded = [];
        const variants = {};
        let bytes = 0;
        try {
            for (const [name, image] of Object.entries(rasters)) {
                const key = `rack-previews/${groupId}/${name}.${image.format}`;
                uploaded.push(key);
                await imageStore.put(key, image.body, { contentType: image.contentType });
                variants[name] = { key, bytes: image.body.length, width: image.width, height: image.height, contentType: image.contentType };
                bytes += image.body.length;
            }
            return await store.transaction(tx => commit(tx, variants, bytes));
        } catch (error) {
            // An interrupted PUT may already have reached the provider. Every
            // attempt uses fresh keys, so cleanup can never remove active images.
            let unused = [];
            try {
                unused = await store.transaction(async tx => {
                    const keys = [];
                    for (const key of uploaded) {
                        if (await tx.objectReferences(key) === 0) {
                            await tx.addGarbage(key);
                            keys.push(key);
                        }
                    }
                    return keys;
                });
            } catch (cleanupError) {
                console.error('Failed to queue orphan rack preview objects', logCause(cleanupError));
            }
            const results = await Promise.allSettled(unused.map(async key => {
                await imageStore.delete(key);
                await store.deleteGarbage(key);
            }));
            for (const result of results) {
                if (result.status === 'rejected') {
                    console.warn('Orphan rack preview delete deferred to cleanup queue', logCause(result.reason));
                }
            }
            throw error;
        }
    }
    async function checkImageQuota(tx, ownerId, bytes, { isOwner = true } = {}) {
        const totals = await tx.totals(ownerId);
        if (totals.imageBytes + bytes > LIMITS.accountImageBytes) {
            if (!isOwner) throw new HttpError(503, 'image_unavailable', 'Preview unavailable. Try again later.');
            throw new HttpError(413, 'image_quota', 'Your preview storage is full. Save in this browser instead.');
        }
    }
    async function fillStoredPreviews(user, patchId, { rateKey } = {}) {
        assert(imageStore, 'Previews are unavailable.', 503, 'images_unavailable');
        const claim = await store.transaction(async tx => {
            const patch = accessible(await tx.getPatch(patchId), user);
            const preview = patch.previewId && await tx.getPreview(patch.previewId);
            if (preview) assert(preview.ownerId === patch.ownerId && preview.stateHash === patch.stateHash, 'Preview does not match its patch.', 409, 'preview_mismatch');
            if (preview?.checked) {
                const checked = { ...patch, ...previewFields(preview) };
                if (!patch.previewChecked) await tx.putPatch(checked);
                return { result: { previewId: checked.previewId, images: patchImages(checked), revision: checked.revision } };
            }
            const target = preview || patch;
            if (target.previewRender?.stateHash === patch.stateHash && target.previewRender.until > now().getTime()) return { result: { pending: true } };
            await rateForKey(tx, rateKey || user?.id || 'anonymous', 'preview_render', 12);
            // Rendering uses only the stored, built-in patch. Anonymous readers
            // may request public artwork but cannot provide state or pixels.
            const { validateState } = await loadValidation();
            const validated = validateState(patch.state, contracts);
            const token = generateId();
            const claimed = { ...target, previewRender: { token, stateHash: patch.stateHash, until: now().getTime() + renderLeaseMs } };
            if (preview) await tx.putPreview(claimed);
            else await tx.putPatch(claimed);
            return { patch, preview, token, state: validated.state };
        });
        if (claim.result) return claim.result;
        const { patch, preview, token, state } = claim;
        try {
            const { hasRackDetail, rasterVariants } = await loadRasterizer();
            const blank = new Set();
            for (const mode of PATCH_PREVIEW_MODES) {
                const thumb = preview?.variants[variantName(mode, 'thumbnail')];
                if (thumb && state.modules.length && !await hasRackDetail(await imageStore.get(thumb.key))) blank.add(mode);
            }
            const modes = PATCH_PREVIEW_MODES.filter(mode => blank.has(mode) ||
                imageVariants.some(variant => !preview?.variants[variantName(mode, variant)]));
            const captures = modes.length ? await renderPreviews(state, modes) : {};
            const rasters = {};
            for (const mode of modes) {
                const generated = await rasterVariants(captures[mode], mode);
                if (state.modules.length) assert(await hasRackDetail(generated[variantName(mode, 'thumbnail')].body),
                    'The rack preview was blank. Try again later.', 503, 'blank_preview');
                for (const [key, image] of Object.entries(generated)) {
                    if (blank.has(mode) || !preview?.variants[key]) rasters[key] = image;
                }
            }
            return await storeVariants(token, rasters, async (tx, added, bytes) => {
                const latest = accessible(await tx.getPatch(patchId), user);
                const held = preview ? await tx.getPreview(preview.id) : latest;
                assert(held?.previewRender?.token === token && latest.stateHash === patch.stateHash && latest.previewId === patch.previewId,
                    'The saved rack changed during preview generation.', 409, 'preview_mismatch');
                const replaced = Object.keys(added).map(key => preview?.variants[key]).filter(Boolean);
                const growth = bytes - replaced.reduce((sum, old) => sum + old.bytes, 0);
                if (growth > 0) await checkImageQuota(tx, latest.ownerId, growth, { isOwner: latest.ownerId === user?.id });
                const previewId = preview?.id || token;
                const paletteVersions = { ...preview?.paletteVersions };
                for (const mode of blank) paletteVersions[mode] = token;
                const completed = {
                    ...preview,
                    id: previewId,
                    ownerId: latest.ownerId,
                    stateHash: latest.stateHash,
                    createdAt: preview?.createdAt || timestamp(),
                    rendererVersion: PATCH_PREVIEW_RENDERER_VERSION,
                    theme: 'industrial',
                    checked: true,
                    paletteVersions,
                    bytes: (preview?.bytes || 0) + growth,
                    variants: { ...preview?.variants, ...added }
                };
                delete completed.previewRender;
                await tx.putPreview(completed);
                const { previewRender, ...record } = latest;
                const updated = { ...record, ...previewFields(completed) };
                await tx.putPatch(updated);
                for (const old of replaced) if (await tx.objectReferences(old.key) === 0) await tx.addGarbage(old.key);
                return { previewId, images: patchImages(updated), revision: updated.revision };
            });
        } catch (error) {
            if (!(error instanceof HttpError)) {
                console.error('Rack preview generation failed', { patchId, ...logCause(error) });
            }
            try {
                await store.transaction(async tx => {
                    const current = preview ? await tx.getPreview(preview.id) : await tx.getPatch(patchId);
                    if (current?.previewRender?.token === token) {
                        // A failed renderer or full account should not start again
                        // on every catalogue request. An expired lease is retryable.
                        current.previewRender.until = now().getTime() + 30000;
                        if (preview) await tx.putPreview(current);
                        else await tx.putPatch(current);
                    }
                });
            } catch (cooldownError) {
                console.error('Failed to record rack preview retry cooldown', { patchId, ...logCause(cooldownError) });
            }
            throw error;
        }
    }
    function labels(body, previous) {
        const name = textField(body.name, 'Name', 128, previous?.name);
        assert(name, 'Enter a patch name.');
        return { name, description: textField(body.description, 'Description', 1000, previous?.description || '') };
    }

    return {
        me: reader.me,
        updateProfile: reader.updateProfile,
        get: reader.get,
        list: reader.list,
        image: imageDelivery.image,
        cleanupPreviews: imageDelivery.cleanupPreviews,
        async uploadPreview(user, body, bytes, darkBytes) {
            signedIn(user);
            assert(imageStore, 'Previews are unavailable. Try again later.', 503, 'images_unavailable');
            const rendererVersion = textField(body.rendererVersion, 'Renderer version', 40, 'rack-v1');
            const theme = textField(body.theme, 'Theme', 40, 'industrial-light');
            const [{ validateState }, { hasRackDetail, rasterVariants }] = await Promise.all([loadValidation(), loadRasterizer()]);
            const validated = validateState(body.state, contracts);
            await store.transaction(async tx => rate(tx, user, 'preview', 12));
            const variants = await rasterVariants(bytes);
            if (darkBytes) Object.assign(variants, await rasterVariants(darkBytes, 'dark'));
            const totalBytes = Object.values(variants).reduce((sum, image) => sum + image.body.length, 0);
            await readTx(tx => checkImageQuota(tx, user.id, totalBytes));
            const checked = !!darkBytes && (!validated.state.modules.length ||
                (await hasRackDetail(variants.thumbnail.body) && await hasRackDetail(variants['dark-thumbnail'].body)));
            const previewId = generateId();
            await storeVariants(previewId, variants, async (tx, stored, storedBytes) => {
                await checkImageQuota(tx, user.id, storedBytes);
                await tx.putPreview({
                    id: previewId,
                    ownerId: user.id,
                    stateHash: validated.stateHash,
                    createdAt: timestamp(),
                    rendererVersion,
                    theme,
                    bytes: storedBytes,
                    checked,
                    variants: stored
                });
            });
            return { id: previewId, stateHash: validated.stateHash };
        },
        async ensurePreviews(user, patchId, options = {}) {
            id(patchId);
            if (activePreviewRenders >= 2) {
                accessible(await store.getPatch(patchId), user);
                return { pending: true };
            }
            activePreviewRenders++;
            try { return await fillStoredPreviews(user, patchId, options); }
            finally { activePreviewRenders--; }
        },
        async create(user, body) {
            signedIn(user);
            id(body.requestId, 'requestId');
            assert(body.copy === undefined || typeof body.copy === 'boolean', 'copy must be true or false.');
            const { validateState } = await loadValidation();
            const validated = validateState(body.state, contracts);
            const inputHash = hash(body);
            return store.transaction(async tx => {
                const previous = await tx.findRequest(user.id, body.requestId);
                if (previous) {
                    assert(previous.requestHash === inputHash, 'This save has changed. Close the dialog and try again.', 409, 'idempotency_conflict');
                    assert(!previous.deleted, 'This patch was deleted.', 409, 'patch_deleted');
                    return projectPatch(tx, previous, user);
                }
                await rate(tx, user, 'write', 30);
                await quota(tx, user, validated.stateBytes, 0, true);
                const requestedVisibility = visibility(body.visibility);
                const selectedVisibility = body.copy ? 'private' : requestedVisibility;
                const preview = await previewFor(tx, body.previewId, user, validated.stateHash, selectedVisibility === 'public');
                const patchId = generateId();
                const time = timestamp();
                const creatorName = await authorName(tx, user, body);
                const patch = {
                    id: patchId,
                    ownerId: user.id,
                    ...labels(body),
                    ...validated,
                    authorName: creatorName,
                    revision: 1,
                    visibility: selectedVisibility,
                    ...previewFields(preview),
                    createdAt: time,
                    updatedAt: time,
                    publishedAt: selectedVisibility === 'public' ? time : null,
                    requestId: body.requestId,
                    requestHash: inputHash,
                    parentId: null,
                    parentRevision: null,
                    rootId: patchId,
                    originalCreatorId: user.id,
                    originalCreatorName: creatorName,
                    parentCreatorId: null,
                    parentCreatorName: null,
                    savedAfterCopyAt: null,
                    requiresSaveBeforePublish: !!body.copy
                };
                await tx.putPatch(patch);
                return projectPatch(tx, patch, user);
            });
        },
        async update(user, patchId, body) {
            signedIn(user);
            id(patchId);
            const { validateState } = await loadValidation();
            const validated = validateState(body.state, contracts);
            return store.transaction(async tx => {
                const patch = owned(await tx.getPatch(patchId), user);
                current(patch, body.expectedRevision);
                await rate(tx, user, 'write', 30);
                await quota(tx, user, validated.stateBytes, patch.stateBytes);
                const selectedVisibility = visibility(body.visibility ?? patch.visibility);
                const previewId = body.previewId === undefined ? (validated.stateHash === patch.stateHash ? patch.previewId : null) : body.previewId;
                const preview = await previewFor(tx, previewId, user, validated.stateHash, selectedVisibility === 'public');
                const time = timestamp();
                const next = {
                    ...patch,
                    ...labels(body, patch),
                    ...validated,
                    authorName: await authorName(tx, user, body, patch.authorName),
                    visibility: selectedVisibility,
                    ...previewFields(preview),
                    revision: patch.revision + 1,
                    updatedAt: time,
                    savedAfterCopyAt: patch.parentId || patch.requiresSaveBeforePublish || patch.savedAfterCopyAt ? time : null,
                    requiresSaveBeforePublish: false,
                    publishedAt: selectedVisibility === 'public' ? (patch.publishedAt || time) : patch.publishedAt
                };
                await tx.putPatch(next);
                return projectPatch(tx, next, user);
            });
        },
        async setVisibility(user, patchId, body) {
            signedIn(user);
            id(patchId);
            return store.transaction(async tx => {
                const patch = owned(await tx.getPatch(patchId), user);
                current(patch, body.expectedRevision);
                const nextVisibility = visibility(body.visibility);
                assert(nextVisibility !== 'public' || (!patch.requiresSaveBeforePublish && (!patch.parentId || patch.savedAfterCopyAt)), 'Save this copy again before making it public.', 409, 'copy_needs_save');
                if (nextVisibility === 'public') {
                    const { assertBuiltInModules } = await loadValidation();
                    assertBuiltInModules(patch.state, contracts);
                    await previewFor(tx, patch.previewId, user, patch.stateHash, true);
                }
                await rate(tx, user, 'write', 30);
                const time = timestamp();
                const next = {
                    ...patch,
                    visibility: nextVisibility,
                    revision: patch.revision + 1,
                    updatedAt: time,
                    publishedAt: nextVisibility === 'public' ? (patch.publishedAt || time) : patch.publishedAt
                };
                await tx.putPatch(next);
                return projectPatch(tx, next, user);
            });
        },
        async remove(user, patchId, body) {
            signedIn(user);
            id(patchId);
            return store.transaction(async tx => {
                const patch = owned(await tx.getPatch(patchId), user);
                current(patch, body.expectedRevision);
                await rate(tx, user, 'write', 30);
                await tx.deletePatch(patch.id);
                return { deleted: true };
            });
        },
        async copy(user, sourceId, body) {
            signedIn(user);
            id(sourceId);
            id(body.requestId, 'requestId');
            const inputHash = hash({ sourceId, ...body });
            const { validateState, assertBuiltInModules } = await loadValidation();
            const edited = body.state === undefined ? null : validateState(body.state, contracts);
            return store.transaction(async tx => {
                const previous = await tx.findRequest(user.id, body.requestId);
                if (previous) {
                    assert(previous.requestHash === inputHash, 'This save has changed. Close the dialog and try again.', 409, 'idempotency_conflict');
                    assert(!previous.deleted, 'This copy was deleted.', 409, 'patch_deleted');
                    return projectPatch(tx, previous, user);
                }
                const source = accessible(await tx.getPatch(sourceId), user);
                current(source, body.expectedRevision);
                await rate(tx, user, 'write', 30);
                const validated = edited || { state: source.state, stateHash: source.stateHash, stateBytes: source.stateBytes };
                assertBuiltInModules(validated.state, contracts);
                await quota(tx, user, validated.stateBytes, 0, true);
                let preview = null;
                if (body.previewId) preview = await previewFor(tx, body.previewId, user, validated.stateHash, false);
                else if (validated.stateHash === source.stateHash && source.previewId) {
                    const original = await tx.getPreview(source.previewId);
                    if (original) {
                        const totals = await tx.totals(user.id);
                        assert(totals.imageBytes + original.bytes <= LIMITS.accountImageBytes, 'Your preview storage is full. Save in this browser instead.', 413, 'image_quota');
                        // Independent association, immutable bytes. Cleanup counts every association.
                        preview = { ...original, id: generateId(), ownerId: user.id, createdAt: timestamp() };
                        delete preview.previewRender;
                        await tx.putPreview(preview);
                    }
                }
                const time = timestamp();
                const sourceContext = await projectionContext(tx, [source]);
                const sourceCredit = await projectPatch(tx, source, user, false, sourceContext);
                const patch = {
                    id: generateId(),
                    ownerId: user.id,
                    ...labels({ ...body, name: body.name ?? `${source.name.slice(0, 123)} copy` }),
                    ...validated,
                    authorName: await authorName(tx, user, body),
                    revision: 1,
                    visibility: 'private',
                    ...previewFields(preview),
                    createdAt: time,
                    updatedAt: time,
                    publishedAt: null,
                    requestId: body.requestId,
                    requestHash: inputHash,
                    parentId: source.id,
                    parentRevision: source.revision,
                    rootId: source.rootId,
                    originalCreatorId: sourceContext.originalCreator(source) || source.ownerId,
                    originalCreatorName: sourceCredit.provenance.originalCreatorName,
                    parentCreatorId: source.ownerId,
                    parentCreatorName: sourceCredit.authorName,
                    savedAfterCopyAt: null,
                    requiresSaveBeforePublish: true
                };
                await tx.putPatch(patch);
                return projectPatch(tx, patch, user);
            });
        },
        async like(user, patchId, liked) {
            signedIn(user);
            id(patchId);
            assert(typeof liked === 'boolean', 'liked must be true or false.');
            return store.transaction(async tx => {
                const patch = accessible(await tx.getPatch(patchId), user);
                assert(patch.visibility === 'public', 'Patch not found.', 404, 'not_found');
                assert(patch.ownerId !== user.id, 'You cannot like your own patch.', 400, 'own_patch_like');
                await rate(tx, user, 'like', 60);
                await tx.setLike(patchId, user.id, liked, timestamp());
                return tx.likes(patchId, user.id);
            });
        }
    };
}
