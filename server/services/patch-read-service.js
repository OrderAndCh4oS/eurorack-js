import { LIMITS, assert, id, textField, publicName } from './primitives.js';
import { cataloguePage } from './catalogue-pagination.js';

export function previewFields(preview) {
    return {
        previewId: preview?.id || null,
        hasDarkPreview: !!preview?.variants['dark-thumbnail'],
        previewChecked: !!preview?.checked,
        previewVersions: preview?.paletteVersions || {}
    };
}

export function imageUrls(patch, mode = 'light') {
    const prefix = mode === 'dark' ? 'dark-' : '';
    const version = patch.previewVersions?.[mode];
    const query = version ? `?v=${version}` : '';
    const base = `/patches/${patch.id}/images/${patch.previewId}/${prefix}`;
    return { thumbnail: `${base}thumbnail${query}`, full: `${base}full.png${query}`, social: `${base}social.png${query}` };
}

export function patchImages(patch) {
    return patch.previewId ? { ...imageUrls(patch), ...(patch.hasDarkPreview ? { dark: imageUrls(patch, 'dark') } : {}) } : null;
}

export function safeName(value) {
    try { return publicName(value); } catch { return 'Patch maker'; }
}

export function signedIn(user) {
    assert(user?.id, 'Sign in to continue.', 401, 'sign_in_required');
    return user;
}

export function accessible(patch, user) {
    assert(patch && (patch.visibility === 'public' || patch.ownerId === user?.id), 'Patch not found.', 404, 'not_found');
    return patch;
}

export async function projectionContext(tx, patches) {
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

export async function projectPatch(tx, patch, user, includeState = true, context) {
    context ||= await projectionContext(tx, [patch]);
    const parent = context.related.get(patch.parentId);
    const root = context.related.get(patch.rootId);
    const name = (userId, fallback) => context.profiles.get(userId)?.name || safeName(fallback);
    const canEdit = patch.ownerId === user?.id;
    return {
        id: patch.id,
        name: patch.name,
        description: patch.description,
        authorName: name(patch.ownerId, patch.authorName),
        revision: patch.revision,
        visibility: patch.visibility,
        previewId: patch.previewId,
        moduleCount: patch.state.modules.length,
        createdAt: patch.createdAt,
        updatedAt: patch.updatedAt,
        publishedAt: patch.publishedAt,
        savedAfterCopyAt: patch.savedAfterCopyAt,
        requiresSaveBeforePublish: !!patch.requiresSaveBeforePublish || (!!patch.parentId && !patch.savedAfterCopyAt),
        canEdit,
        ...(includeState ? { state: patch.state, stateHash: patch.stateHash } : {}),
        provenance: {
            parentId: patch.parentId,
            rootId: patch.rootId,
            originalCreatorName: name(context.originalCreator(patch), patch.originalCreatorName),
            parentCreatorName: patch.parentId ? name(context.parentCreator(patch), patch.parentCreatorName) : null,
            parentRevision: patch.parentRevision,
            parentAvailable: !!parent && (parent.visibility === 'public' || parent.ownerId === user?.id),
            rootAvailable: !!root && (root.visibility === 'public' || root.ownerId === user?.id)
        },
        ...(context.likes?.get(patch.id) || await tx.likes(patch.id, user?.id)),
        ...(patch.hasDarkPreview && !patch.previewChecked ? { needsPreviewCheck: true } : {}),
        images: patchImages(patch)
    };
}

/**
 * Lean patch read & profile service shared by `api/site`, `api/public-patches`, `api/me`,
 * and `createPatchService`. Never imports validators (94 synth modules), `sharp`, object storage,
 * auth, or Playwright.
 */
export function createPatchReadService({ store, now = () => new Date() }) {
    const readTx = work => (store.readTransaction ? store.readTransaction(work) : store.transaction(work));
    const timestamp = () => now().toISOString();

    async function profile(tx, user) {
        const saved = (await tx.getProfiles([user.id])).get(user.id);
        return { id: user.id, name: saved?.name || safeName(user.name) };
    }

    return {
        async me(user) {
            return user ? readTx(tx => profile(tx, signedIn(user))) : null;
        },
        async updateProfile(user, body) {
            signedIn(user);
            assert(body && Object.keys(body).every(key => key === 'name') && typeof body.name === 'string', 'Enter a public name.');
            const name = publicName(body.name);
            return store.transaction(async tx => {
                const allowed = await tx.consumeRate(`profile:${user.id}`, Math.floor(now().getTime() / 60000), 10);
                assert(allowed, 'Too many requests. Try again in a minute.', 429, 'rate_limited');
                await tx.putProfile({ id: user.id, name, updatedAt: timestamp() });
                return { id: user.id, name };
            });
        },
        async get(patchId, user, { includeState = true } = {}) {
            return readTx(async tx => projectPatch(tx, accessible(await tx.getPatch(id(patchId)), user), user, includeState));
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
                    patches: await Promise.all(selected.map(async p => ({
                        ...await projectPatch(tx, p, user, false, context),
                        ...(sort === 'popular' ? { popularityCount: p.popularityCount } : {})
                    }))),
                    nextCursor: selected.length && hasNext ? page.cursorFor(selected.at(-1), 'next') : null,
                    previousCursor: selected.length && hasPrevious ? page.cursorFor(selected[0], 'previous') : null
                };
            });
        }
    };
}
