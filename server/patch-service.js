import { ulid } from 'ulid';
import { LIMITS, assert, assertBuiltInModules, id, revision, hash, textField, publicName, visibility, validateState, HttpError } from './validation.js';
import { hasRackDetail, rasterVariants } from './image-store.js';
import { cataloguePage } from './catalogue-pagination.js';
import { createImageByteCache } from './image-byte-cache.js';
import { PATCH_PREVIEW_MODES, PATCH_PREVIEW_RENDERER_VERSION } from '../src/js/patches/patch-preview.js';

const imageVariants = ['full', 'thumbnail', 'social'];
const variantName = (mode, variant) => mode === 'dark' ? `dark-${variant}` : variant;
const renderLeaseMs = 150000;

function previewFields(preview) {
    return { previewId: preview?.id || null, hasDarkPreview: !!preview?.variants['dark-thumbnail'],
        previewChecked: !!preview?.checked, previewVersions: preview?.paletteVersions || {} };
}

async function renderStoredPatch(state, modes) {
    const { renderPatchPreviews } = await import('./render-patch-previews.js');
    return renderPatchPreviews(state, modes);
}

export function createPatchService({ store, imageStore, now = () => new Date(), generateId = ulid, contracts, renderPreviews = renderStoredPatch }) {
    const imageBytes = createImageByteCache();
    let activePreviewRenders = 0;
    const timestamp = () => now().toISOString();
    const readTx = work => (store.readTransaction ? store.readTransaction(work) : store.transaction(work));
    const logCause = error => ({ name: error?.name || 'Error', code: typeof error?.code === 'string' ? error.code : undefined });
    function signedIn(user) { assert(user?.id, 'Sign in to continue.', 401, 'sign_in_required'); return user; }
    function accessible(patch, user) { assert(patch && (patch.visibility === 'public' || patch.ownerId === user?.id), 'Patch not found.', 404, 'not_found'); return patch; }
    function owned(patch, user) { signedIn(user); assert(patch && patch.ownerId === user.id, 'Patch not found.', 404, 'not_found'); return patch; }
    function current(patch, expected) { assert(patch.revision === revision(expected), 'This patch has changed. Reload it or save a copy.', 409, 'revision_conflict'); }
    function safeName(value) {
        try { return publicName(value); } catch { return 'Patch maker'; }
    }
    async function profile(tx, user) {
        const saved = (await tx.getProfiles([user.id])).get(user.id);
        return { id: user.id, name: saved?.name || safeName(user.name) };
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
        if (!previewId) { assert(!required, 'Save this patch with a preview before making it public.', 400, 'preview_required'); return null; }
        const preview = await tx.getPreview(id(previewId, 'previewId'));
        assert(preview && preview.ownerId === user.id, 'Rack preview not found.', 404, 'preview_not_found');
        assert(preview.stateHash === stateHash, 'The preview is out of date. Save the patch again.', 409, 'preview_mismatch');
        return preview;
    }
    async function projectionContext(tx, patches) {
        const relatedIds = [...new Set(patches.flatMap(p => [p.parentId, p.rootId]).filter(Boolean))];
        const related = new Map((await tx.getPatches(relatedIds)).map(p => [p.id, p]));
        for (const patch of patches) related.set(patch.id, patch);
        const missingCreators = [...new Set(patches.flatMap(p => [
            p.parentId && !p.parentCreatorId && !related.has(p.parentId) ? p.parentId : null,
            p.rootId && !p.originalCreatorId && !related.has(p.rootId) ? p.rootId : null
        ]).filter(Boolean))];
        const previousOwners = missingCreators.length ? await tx.getPatchOwners(missingCreators) : new Map();
        const parentCreator = patch => patch.parentCreatorId || related.get(patch.parentId)?.ownerId || previousOwners.get(patch.parentId);
        const originalCreator = patch => patch.originalCreatorId || related.get(patch.rootId)?.ownerId || previousOwners.get(patch.rootId);
        const profileIds = [...new Set(patches.flatMap(p => [p.ownerId, parentCreator(p), originalCreator(p)]).filter(Boolean))];
        return { related, profiles: await tx.getProfiles(profileIds), parentCreator, originalCreator };
    }
    function imageUrls(patch, mode = 'light') {
        const prefix = mode === 'dark' ? 'dark-' : '';
        const version = patch.previewVersions?.[mode];
        const query = version ? `?v=${version}` : '';
        const base = `/patches/${patch.id}/images/${patch.previewId}/${prefix}`;
        return { thumbnail: `${base}thumbnail${query}`, full: `${base}full.png${query}`, social: `${base}social.png${query}` };
    }
    function patchImages(patch) {
        return patch.previewId ? { ...imageUrls(patch), ...(patch.hasDarkPreview ? { dark: imageUrls(patch, 'dark') } : {}) } : null;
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
                        if (await tx.objectReferences(key) === 0) { await tx.addGarbage(key); keys.push(key); }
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
                const completed = { ...preview, id: previewId, ownerId: latest.ownerId, stateHash: latest.stateHash,
                    createdAt: preview?.createdAt || timestamp(), rendererVersion: PATCH_PREVIEW_RENDERER_VERSION, theme: 'industrial',
                    checked: true, paletteVersions, bytes: (preview?.bytes || 0) + growth, variants: { ...preview?.variants, ...added } };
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
    async function project(tx, patch, user, includeState = true, context) {
        context ||= await projectionContext(tx, [patch]);
        const parent = context.related.get(patch.parentId);
        const root = context.related.get(patch.rootId);
        const name = (userId, fallback) => context.profiles.get(userId)?.name || safeName(fallback);
        const canEdit = patch.ownerId === user?.id;
        return { id: patch.id, name: patch.name, description: patch.description, authorName: name(patch.ownerId, patch.authorName),
            revision: patch.revision, visibility: patch.visibility, previewId: patch.previewId, moduleCount: patch.state.modules.length,
            createdAt: patch.createdAt, updatedAt: patch.updatedAt, publishedAt: patch.publishedAt,
            savedAfterCopyAt: patch.savedAfterCopyAt,
            requiresSaveBeforePublish: !!patch.requiresSaveBeforePublish || (!!patch.parentId && !patch.savedAfterCopyAt), canEdit,
            ...(includeState ? { state: patch.state, stateHash: patch.stateHash } : {}),
            provenance: { parentId: patch.parentId, rootId: patch.rootId, originalCreatorName: name(context.originalCreator(patch), patch.originalCreatorName),
                parentCreatorName: patch.parentId ? name(context.parentCreator(patch), patch.parentCreatorName) : null, parentRevision: patch.parentRevision,
                parentAvailable: !!parent && (parent.visibility === 'public' || parent.ownerId === user?.id),
                rootAvailable: !!root && (root.visibility === 'public' || root.ownerId === user?.id) },
            ...(context.likes?.get(patch.id) || await tx.likes(patch.id, user?.id)),
            ...(patch.hasDarkPreview && !patch.previewChecked ? { needsPreviewCheck: true } : {}),
            images: patchImages(patch)
        };
    }
    function labels(body, previous) {
        const name = textField(body.name, 'Name', 128, previous?.name);
        assert(name, 'Enter a patch name.');
        return { name, description: textField(body.description, 'Description', 1000, previous?.description || '') };
    }
    return {
        async me(user) { return user ? readTx(tx => profile(tx, signedIn(user))) : null; },
        async updateProfile(user, body) {
            signedIn(user);
            assert(body && Object.keys(body).every(key => key === 'name') && typeof body.name === 'string', 'Enter a public name.');
            const name = publicName(body.name);
            return store.transaction(async tx => {
                await rate(tx, user, 'profile', 10);
                await tx.putProfile({ id: user.id, name, updatedAt: timestamp() });
                return { id: user.id, name };
            });
        },
        async get(patchId, user, { includeState = true } = {}) {
            return readTx(async tx => project(tx, accessible(await tx.getPatch(id(patchId)), user), user, includeState));
        },
        async list({ user, publicOnly = false, query, before, sort = 'newest', period = 'all', limit = LIMITS.pageSize }) {
            if (!publicOnly) signedIn(user);
            assert(Number.isInteger(limit) && limit > 0 && limit <= 50, 'Page size must be between 1 and 50.');
            query = textField(query, 'Search', 100, '');
            const ownerId = publicOnly ? undefined : user.id;
            const page = cataloguePage({ publicOnly, ownerId, query, sort, period, limit, cursor: before, now: now() });
            return readTx(async tx => {
                const records = await tx.listPatches({ ownerId, publicOnly, query, sort, ...page, limit: limit + 1 });
                const hasMore = records.length > limit;
                const selected = records.slice(0, limit);
                if (page.direction === 'previous') selected.reverse();
                const hasPrevious = page.direction === 'previous' ? hasMore : !!page.boundary;
                const hasNext = page.direction === 'previous' ? !!page.boundary : hasMore;
                const context = await projectionContext(tx, selected);
                context.likes = await tx.likesFor(selected.map(p => p.id), user?.id);
                return {
                    patches: await Promise.all(selected.map(async p => ({ ...await project(tx, p, user, false, context), ...(sort === 'popular' ? { popularityCount: p.popularityCount } : {}) }))),
                    nextCursor: selected.length && hasNext ? page.cursorFor(selected.at(-1), 'next') : null,
                    previousCursor: selected.length && hasPrevious ? page.cursorFor(selected[0], 'previous') : null
                };
            });
        },
        async uploadPreview(user, body, bytes, darkBytes) {
            signedIn(user); assert(imageStore, 'Previews are unavailable. Try again later.', 503, 'images_unavailable');
            const rendererVersion = textField(body.rendererVersion, 'Renderer version', 40, 'rack-v1');
            const theme = textField(body.theme, 'Theme', 40, 'industrial-light');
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
                await tx.putPreview({ id: previewId, ownerId: user.id, stateHash: validated.stateHash, createdAt: timestamp(),
                    rendererVersion, theme, bytes: storedBytes, checked, variants: stored });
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
            signedIn(user); id(body.requestId, 'requestId');
            assert(body.copy === undefined || typeof body.copy === 'boolean', 'copy must be true or false.');
            const validated = validateState(body.state, contracts);
            const inputHash = hash(body);
            return store.transaction(async tx => {
                const previous = await tx.findRequest(user.id, body.requestId);
                if (previous) { assert(previous.requestHash === inputHash, 'This save has changed. Close the dialog and try again.', 409, 'idempotency_conflict'); assert(!previous.deleted, 'This patch was deleted.', 409, 'patch_deleted'); return project(tx, previous, user); }
                await rate(tx, user, 'write', 30); await quota(tx, user, validated.stateBytes, 0, true);
                const requestedVisibility = visibility(body.visibility);
                const selectedVisibility = body.copy ? 'private' : requestedVisibility;
                const preview = await previewFor(tx, body.previewId, user, validated.stateHash, selectedVisibility === 'public');
                const patchId = generateId(); const time = timestamp();
                const creatorName = await authorName(tx, user, body);
                const patch = { id: patchId, ownerId: user.id, ...labels(body), ...validated, authorName: creatorName,
                    revision: 1, visibility: selectedVisibility, ...previewFields(preview),
                    createdAt: time, updatedAt: time, publishedAt: selectedVisibility === 'public' ? time : null,
                    requestId: body.requestId, requestHash: inputHash, parentId: null, parentRevision: null, rootId: patchId,
                    originalCreatorId: user.id, originalCreatorName: creatorName, parentCreatorId: null, parentCreatorName: null, savedAfterCopyAt: null,
                    requiresSaveBeforePublish: !!body.copy };
                await tx.putPatch(patch); return project(tx, patch, user);
            });
        },
        async update(user, patchId, body) {
            signedIn(user); id(patchId);
            const validated = validateState(body.state, contracts);
            return store.transaction(async tx => {
                const patch = owned(await tx.getPatch(patchId), user); current(patch, body.expectedRevision);
                await rate(tx, user, 'write', 30); await quota(tx, user, validated.stateBytes, patch.stateBytes);
                const selectedVisibility = visibility(body.visibility ?? patch.visibility);
                const previewId = body.previewId === undefined ? (validated.stateHash === patch.stateHash ? patch.previewId : null) : body.previewId;
                const preview = await previewFor(tx, previewId, user, validated.stateHash, selectedVisibility === 'public');
                const time = timestamp();
                const next = { ...patch, ...labels(body, patch), ...validated,
                    authorName: await authorName(tx, user, body, patch.authorName),
                    visibility: selectedVisibility, ...previewFields(preview),
                    revision: patch.revision + 1, updatedAt: time,
                    savedAfterCopyAt: patch.parentId || patch.requiresSaveBeforePublish || patch.savedAfterCopyAt ? time : null,
                    requiresSaveBeforePublish: false,
                    publishedAt: selectedVisibility === 'public' ? (patch.publishedAt || time) : patch.publishedAt };
                await tx.putPatch(next); return project(tx, next, user);
            });
        },
        async setVisibility(user, patchId, body) {
            signedIn(user); id(patchId);
            return store.transaction(async tx => {
                const patch = owned(await tx.getPatch(patchId), user); current(patch, body.expectedRevision);
                const nextVisibility = visibility(body.visibility);
                assert(nextVisibility !== 'public' || (!patch.requiresSaveBeforePublish && (!patch.parentId || patch.savedAfterCopyAt)), 'Save this copy again before making it public.', 409, 'copy_needs_save');
                if (nextVisibility === 'public') {
                    assertBuiltInModules(patch.state, contracts);
                    await previewFor(tx, patch.previewId, user, patch.stateHash, true);
                }
                await rate(tx, user, 'write', 30);
                const time = timestamp();
                const next = { ...patch, visibility: nextVisibility, revision: patch.revision + 1, updatedAt: time,
                    publishedAt: nextVisibility === 'public' ? (patch.publishedAt || time) : patch.publishedAt };
                await tx.putPatch(next); return project(tx, next, user);
            });
        },
        async remove(user, patchId, body) {
            signedIn(user); id(patchId);
            return store.transaction(async tx => {
                const patch = owned(await tx.getPatch(patchId), user); current(patch, body.expectedRevision);
                await rate(tx, user, 'write', 30); await tx.deletePatch(patch.id);
                return { deleted: true };
            });
        },
        async copy(user, sourceId, body) {
            signedIn(user); id(sourceId); id(body.requestId, 'requestId');
            const inputHash = hash({ sourceId, ...body });
            const edited = body.state === undefined ? null : validateState(body.state, contracts);
            return store.transaction(async tx => {
                const previous = await tx.findRequest(user.id, body.requestId);
                if (previous) { assert(previous.requestHash === inputHash, 'This save has changed. Close the dialog and try again.', 409, 'idempotency_conflict'); assert(!previous.deleted, 'This copy was deleted.', 409, 'patch_deleted'); return project(tx, previous, user); }
                const source = accessible(await tx.getPatch(sourceId), user); current(source, body.expectedRevision);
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
                const sourceCredit = await project(tx, source, user, false, sourceContext);
                const patch = { id: generateId(), ownerId: user.id, ...labels({ ...body, name: body.name ?? `${source.name.slice(0, 123)} copy` }),
                    ...validated, authorName: await authorName(tx, user, body),
                    revision: 1, visibility: 'private', ...previewFields(preview), createdAt: time, updatedAt: time, publishedAt: null,
                    requestId: body.requestId, requestHash: inputHash, parentId: source.id, parentRevision: source.revision, rootId: source.rootId,
                    originalCreatorId: sourceContext.originalCreator(source) || source.ownerId, originalCreatorName: sourceCredit.provenance.originalCreatorName,
                    parentCreatorId: source.ownerId, parentCreatorName: sourceCredit.authorName, savedAfterCopyAt: null, requiresSaveBeforePublish: true };
                await tx.putPatch(patch); return project(tx, patch, user);
            });
        },
        async like(user, patchId, liked) {
            signedIn(user); id(patchId); assert(typeof liked === 'boolean', 'liked must be true or false.');
            return store.transaction(async tx => {
                const patch = accessible(await tx.getPatch(patchId), user);
                assert(patch.visibility === 'public', 'Patch not found.', 404, 'not_found');
                assert(patch.ownerId !== user.id, 'You cannot like your own patch.', 400, 'own_patch_like');
                await rate(tx, user, 'like', 60); await tx.setLike(patchId, user.id, liked, timestamp());
                return tx.likes(patchId, user.id);
            });
        },
        async image(user, patchId, previewId, variant, { includeAccess = false, ifNoneMatch, head = false } = {}) {
            id(patchId); id(previewId); assert(/^(?:dark-)?(?:full|thumbnail|social)$/.test(variant), 'Image not found.', 404, 'not_found');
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
            try { bytes = await imageBytes.get(stored.key, () => imageStore.get(stored.key)); }
            catch (error) {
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
                    await tx.deletePreview(preview.id); removed++;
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
                    try { await imageStore.delete(key); await store.deleteGarbage(key); }
                    catch (error) {
                        // The durable queue retains failed deletions for the next run.
                        console.warn('Rack preview object cleanup failed; will retry', logCause(error));
                    }
                }));
            }
            return { removed, pendingObjects: await store.garbageCount() };
        }
    };
}
