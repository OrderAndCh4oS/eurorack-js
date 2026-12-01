import { uploadThemedPreview } from '../patches/cloud-client.js';
import { clone, element, snapshot } from './helpers.js';

export function openChoiceDialog(library, title, message, choices, { signal } = {}) {
    if (signal?.aborted) return Promise.resolve('cancel');
    return new Promise(resolve => {
        const opener = library.document.activeElement;
        const dialog = element(library.document, 'dialog', undefined, 'patch-dialog');
        const heading = element(library.document, 'h2', title);
        heading.id = 'patch-choice-title';
        dialog.setAttribute('aria-labelledby', heading.id);
        const onAbort = () => finish('cancel');
        const finish = value => {
            signal?.removeEventListener('abort', onAbort);
            dialog.close?.();
            dialog.remove();
            if (opener?.isConnected && typeof opener.focus === 'function') opener.focus();
            resolve(value);
        };
        signal?.addEventListener('abort', onAbort, { once: true });
        const actions = element(library.document, 'div', undefined, 'patch-dialog-actions');
        choices.forEach(([value, label]) => actions.append(library.button(label, () => finish(value), value === 'save' ? 'primary' : '')));
        dialog.append(heading, element(library.document, 'p', message), actions);
        dialog.addEventListener('cancel', event => { event.preventDefault(); finish('cancel'); });
        library.document.body.append(dialog);
        dialog.showModal();
    });
}

export async function openSaveDialog(library, { copy = false, record = library.active, fromEditor = true, destination, publish = false, stateOverride, initialFields = null } = {}) {
    const generation = library.accountGeneration;
    const loadGeneration = library.loadGeneration;
    const accountId = library.user?.id;
    const assertAccount = () => {
        if (generation !== library.accountGeneration || accountId !== library.user?.id) {
            throw new Error('Your account changed. Close this window and save again.');
        }
    };
    if (!fromEditor && record?.source === 'cloud' && !record.state) record = { ...await library.cloud.get(record.id), source: 'cloud' };
    if (generation !== library.accountGeneration) return false;
    const state = clone(stateOverride || (fromEditor ? library.app.host.serializePatch() : record.state));
    copy = copy || ['test', 'demo'].includes(record?.source) || (record?.source === 'cloud' && !record.canEdit) || (destination === 'cloud' && record?.source === 'local' && !!record.provenance?.parentId);
    const originalName = fromEditor ? library.app.getCurrentPatchName() : record?.name;
    const suggested = initialFields?.name || `${originalName || 'Untitled'}${copy ? ' (copy)' : ''}`;
    return new Promise(resolve => {
        const opener = library.document.activeElement;
        const dialog = element(library.document, 'dialog', undefined, 'patch-dialog');
        const form = element(library.document, 'form');
        const title = element(library.document, 'h2', publish ? 'Save and publish' : copy ? 'Save a copy' : 'Save patch');
        title.id = 'patch-save-title';
        dialog.setAttribute('aria-labelledby', title.id);
        const field = (labelText, node) => {
            node.setAttribute('aria-label', labelText);
            const label = element(library.document, 'label', labelText);
            label.append(node);
            form.append(label);
            return node;
        };
        form.append(title);
        const name = field('Patch name', element(library.document, 'input'));
        name.name = 'name';
        name.required = true;
        name.maxLength = 128;
        name.value = suggested;
        const target = field('Save to', element(library.document, 'select'));
        target.name = 'destination';
        for (const [value, text] of [['local', 'This browser'], ['cloud', 'My account']]) {
            const option = element(library.document, 'option', text);
            option.value = value;
            option.disabled = value === 'cloud' && !library.user;
            target.append(option);
        }
        target.value = destination || (library.user && record?.source === 'cloud' ? 'cloud' : 'local');
        const visibility = field('Visibility', element(library.document, 'select'));
        visibility.name = 'visibility';
        for (const value of ['private', 'public']) {
            const option = element(library.document, 'option', value === 'private' ? 'Private — only you' : 'Public — anyone can view');
            option.value = value;
            visibility.append(option);
        }
        visibility.value = copy ? 'private' : publish ? 'public' : initialFields?.visibility || record?.visibility || 'private';
        visibility.disabled = copy;
        const description = field('Description (optional)', element(library.document, 'textarea'));
        description.name = 'description';
        description.maxLength = 1000;
        description.value = initialFields?.description ?? record?.description ?? '';
        const author = element(library.document, 'p', library.user ? `By ${library.user.name}` : '', 'patch-save-author');
        author.dataset.profileName = '';
        form.append(author);
        const help = element(library.document, 'p', '', 'patch-save-help');
        help.dataset.saveHelp = '';
        form.append(help);
        const clearRecoveryActions = () => {
            form.querySelector('[data-preview-fallback]')?.remove();
            form.querySelector('[data-conflict]')?.remove();
        };
        const updateFields = () => {
            const cloud = target.value === 'cloud';
            visibility.parentElement.hidden = !cloud;
            description.parentElement.hidden = !cloud;
            author.hidden = !cloud;
            help.textContent = cloud
                ? copy ? 'Copies start private. Save again before publishing. The original creator stays credited.'
                    : visibility.value === 'public' ? 'Anyone can open and copy this patch.' : 'Only you can open this patch.'
                : 'Saved in this browser only.';
        };
        target.addEventListener('change', () => { clearRecoveryActions(); updateFields(); });
        visibility.addEventListener('change', updateFields);
        updateFields();
        if (!library.user && library.config.enabled) {
            form.append(library.button('Sign in to save to your account', () => library.run(async () => {
                const draftFields = { name: name.value.trim(), description: description.value.trim(), visibility: copy ? 'private' : visibility.value };
                if (await library.signIn({ action: 'save', copy, fields: draftFields }) === 'email') finish(false);
            })));
        }
        const error = element(library.document, 'p', '', 'patch-dialog-error');
        error.hidden = true;
        error.setAttribute('role', 'alert');
        form.append(error);
        const actions = element(library.document, 'div', undefined, 'patch-dialog-actions');
        let saving = false;
        const finish = result => {
            if (saving) return;
            dialog.close?.();
            dialog.remove();
            if (opener?.isConnected && typeof opener.focus === 'function') opener.focus();
            resolve(result);
        };
        const cancel = library.button('Cancel', () => finish(false));
        const submit = element(library.document, 'button', publish ? 'Save and publish' : copy ? 'Save copy' : 'Save', 'primary');
        submit.type = 'submit';
        actions.append(cancel, submit);
        form.append(actions);
        dialog.append(form);
        dialog.addEventListener('cancel', event => { event.preventDefault(); finish(false); });
        let attempt;
        let saveWithoutPreview = false;
        form.addEventListener('submit', async event => {
            event.preventDefault();
            if (saving) return;
            saving = true;
            submit.disabled = true;
            cancel.disabled = true;
            error.hidden = true;
            clearRecoveryActions();
            const fields = { name: name.value.trim(), description: description.value.trim(), visibility: copy ? 'private' : visibility.value };
            try {
                let saved;
                let previewUnavailable = false;
                if (target.value === 'local') {
                    submit.textContent = 'Creating previews…';
                    const updateLocal = !copy && record?.source === 'local';
                    const provenance = record?.source === 'cloud' ? {
                        ...record.provenance, parentId: record.id, parentRevision: record.revision,
                        parentCreatorName: record.authorName, rootId: record.provenance?.rootId || record.id,
                        originalCreatorName: record.provenance?.originalCreatorName || record.authorName
                    } : record?.provenance;
                    const result = await library.local.saveWithPreviews({
                        ...fields, state, provenance, id: updateLocal && record.id || await library.createId()
                    }, { key: updateLocal ? record.key : undefined, copy: !updateLocal }, library.previewLoader);
                    saved = result.patch;
                    previewUnavailable = !result.previewsReady;
                } else {
                    assertAccount();
                    if (!library.user) throw new Error('Sign in to save to your account.');
                    // Reject before capture: the separate preview frame cannot load
                    // development plugins, and account storage only accepts core.
                    if (Object.keys(state.plugins).some(plugin => plugin !== 'core')) {
                        throw new Error('Only built-in modules can be saved to an account. Submit tested modules through a GitHub pull request.');
                    }
                    const fingerprint = snapshot(fields);
                    if (!attempt || attempt.fingerprint !== fingerprint) attempt = { fingerprint, requestId: await library.createId() };
                    let forkSource = copy && record?.source === 'cloud' ? record : null;
                    if (record?.source === 'local' && record.provenance?.parentId) {
                        forkSource = attempt.forkSource || await library.cloud.get(record.provenance.parentId);
                        assertAccount();
                        attempt.forkSource = forkSource;
                    }
                    const isFork = !!forkSource;
                    const body = { ...fields, state, requestId: attempt.requestId, copy };
                    const reuseForkPreview = forkSource?.images?.dark && snapshot(forkSource.state) === snapshot(state);
                    const skipPrivatePreview = saveWithoutPreview && fields.visibility === 'private';
                    if (library.config.imagesEnabled && !skipPrivatePreview && !attempt.previewId && !reuseForkPreview) {
                        submit.textContent = 'Creating previews…';
                        try {
                            const preview = await library.previewLoader();
                            assertAccount();
                            attempt.previewId = (await uploadThemedPreview(library.cloud, state, preview, assertAccount)).id;
                            assertAccount();
                        } catch (previewError) {
                            assertAccount();
                            attempt.previewFailed = true;
                            if (previewError.code !== 'preview-timeout' || fields.visibility !== 'private') throw previewError;
                            saveWithoutPreview = true;
                        }
                    }
                    previewUnavailable = saveWithoutPreview && fields.visibility === 'private';
                    if (attempt.previewId) body.previewId = attempt.previewId;
                    submit.textContent = 'Saving…';
                    assertAccount();
                    if (isFork) saved = await library.cloud.copy(forkSource.id, { ...body, visibility: 'private', expectedRevision: forkSource.revision });
                    else if (!copy && record?.source === 'cloud' && record.canEdit) saved = await library.cloud.update(record.id, { ...body, expectedRevision: record.revision });
                    else saved = await library.cloud.create(body);
                    assertAccount();
                    saved = { ...saved, source: 'cloud' };
                }
                if (saved.source === 'cloud') library.applySavedToLists(saved.id, saved);
                if (fromEditor && loadGeneration === library.loadGeneration) {
                    library.setActive(saved, snapshot(state));
                    library.setLocation(saved.source === 'cloud' ? saved.id : null);
                } else if (saved.source === 'cloud' && library.active?.source === 'cloud' && saved.id === library.active.id) {
                    library.setActive(saved, library.baseline);
                }
                if (saved.source === 'cloud' && ['mine', 'public'].includes(library.view)) library.show(library.view);
                if (saved.source === 'local' && library.view === 'mine') library.render({ previewImages: library.captureCloudPreviews() });
                let notice = saved.source === 'cloud'
                    ? (saved.visibility === 'public' ? 'Published.' : 'Saved privately.') : 'Saved in this browser.';
                if (previewUnavailable && !saved.previewId) notice += ' Preview unavailable.';
                library.notice(notice, fromEditor ? [] : [['Open copy', () => library.open(saved)]]);
                saving = false;
                finish(true);
            } catch (failure) {
                error.textContent = failure?.message || 'Could not save this patch. Try again.';
                error.hidden = false;
                if (attempt?.previewFailed && !form.querySelector('[data-preview-fallback]')) {
                    const fallback = library.button('Save privately without preview', () => {
                        visibility.value = 'private';
                        updateFields();
                        saveWithoutPreview = true;
                        form.requestSubmit();
                    });
                    fallback.dataset.previewFallback = '';
                    form.append(fallback);
                }
                if (failure.status === 409 && !form.querySelector('[data-conflict]')) {
                    const conflict = element(library.document, 'div');
                    conflict.dataset.conflict = '';
                    conflict.append(
                        library.button('Save a copy', () => library.run(async () => {
                            const latest = record?.source === 'cloud' ? { ...await library.cloud.get(record.id), source: 'cloud' } : record;
                            assertAccount();
                            saving = false;
                            finish(false);
                            void library.openSave({ copy: true, record: latest, fromEditor, stateOverride: state });
                        })),
                        library.button('Load saved version', () => {
                            saving = false;
                            finish(false);
                            void library.run(() => library.open(record));
                        })
                    );
                    form.append(conflict);
                }
            } finally {
                saving = false;
                submit.disabled = false;
                cancel.disabled = false;
                submit.textContent = publish ? 'Save and publish' : copy ? 'Save copy' : 'Save';
                if (dialog.isConnected && !error.hidden) name.focus();
            }
        });
        library.document.body.append(dialog);
        dialog.showModal();
        name.focus();
        name.select();
    });
}

export function exportPatchRecord(library, record) {
    const blob = new Blob([JSON.stringify({ schema: 'eurorack-js/patch-export', version: 1, patchVersion: 3, patch: record }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = element(library.document, 'a');
    link.href = url;
    link.download = `${record.name.replace(/[^a-z0-9_-]/gi, '-') || 'patch'}.json`;
    library.document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
}
