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

const countLabel = (value, singular) => `${value} ${singular}${value === 1 ? '' : 's'}`;

function agentContextMessage({ copy, updateCloud, record, state }) {
    const modules = state?.modules?.length ?? 0;
    const cables = state?.cables?.length ?? 0;
    const summary = `${countLabel(modules, 'module')}, ${countLabel(cables, 'cable')}`;
    if (updateCloud) {
        return `An agent wants to update your saved patch “${record.name || 'Untitled'}” on your account (${summary}). Review the details below before saving.`;
    }
    if (copy) {
        return `An agent wants to save a private copy of the current rack (${summary}) to your account. Review the details below before saving.`;
    }
    return `An agent wants to save the current rack (${summary}) to your account. Review the details below before saving.`;
}

async function runSaveDialog(library, {
    copy = false,
    record = library.active,
    fromEditor = true,
    destination,
    publish = false,
    stateOverride,
    initialFields = null,
    agentRequest = false,
    lockDestination = false,
    signal,
    onPhase
} = {}) {
    if (signal?.aborted) return { saved: false, reason: 'aborted' };
    const generation = library.accountGeneration;
    const loadGeneration = library.loadGeneration;
    const accountId = library.user?.id;
    const assertAccount = () => {
        if (generation !== library.accountGeneration || accountId !== library.user?.id) {
            throw Object.assign(new Error('Your account changed. Close this window and save again.'), { code: 'account-changed' });
        }
        if (agentRequest && loadGeneration !== library.loadGeneration) {
            throw Object.assign(new Error('The open patch changed. Read the rack again before saving.'), { code: 'rack-changed' });
        }
    };
    if (!fromEditor && record?.source === 'cloud' && !record.state) record = { ...await library.cloud.get(record.id), source: 'cloud' };
    if (signal?.aborted) return { saved: false, reason: 'aborted' };
    if (generation !== library.accountGeneration || accountId !== library.user?.id) return { saved: false, reason: 'account-changed' };
    if (agentRequest && loadGeneration !== library.loadGeneration) return { saved: false, reason: 'rack-changed' };
    const state = clone(stateOverride || (fromEditor ? library.app.host.serializePatch() : record.state));
    let saveAsCopy = Boolean(
        copy ||
        ['test', 'demo'].includes(record?.source) ||
        (record?.source === 'cloud' && !record.canEdit) ||
        (destination === 'cloud' && record?.source === 'local' && !!record.provenance?.parentId)
    );
    const isUpdatingCloud = () => !saveAsCopy && record?.source === 'cloud' && !!record.canEdit;
    const originalName = fromEditor ? library.app.getCurrentPatchName() : record?.name;
    const suggested = initialFields?.name || `${originalName || 'Untitled'}${saveAsCopy ? ' (copy)' : ''}`;
    onPhase?.('confirming');
    return new Promise(resolve => {
        const opener = library.document.activeElement;
        const dialog = element(library.document, 'dialog', undefined, 'patch-dialog');
        if (agentRequest) dialog.dataset.agentSaveDialog = '';
        const form = element(library.document, 'form');
        const headingText = () => {
            if (!agentRequest) return publish ? 'Save and publish' : saveAsCopy ? 'Save a copy' : 'Save patch';
            if (isUpdatingCloud()) return 'Allow agent to update patch?';
            if (saveAsCopy) return 'Allow agent to save a copy?';
            return 'Allow agent to save patch?';
        };
        const submitText = () => {
            if (!agentRequest) return publish ? 'Save and publish' : saveAsCopy ? 'Save copy' : 'Save';
            if (saveAsCopy) return 'Save copy';
            if (visibility.value === 'public') return isUpdatingCloud() ? 'Update and publish' : 'Save and publish';
            return isUpdatingCloud() ? 'Update patch' : 'Save to account';
        };
        const title = element(library.document, 'h2', headingText());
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
        const agentNote = agentRequest ? element(library.document, 'p', '', 'patch-save-agent-note') : null;
        if (agentNote) {
            agentNote.dataset.agentSaveNote = '';
            form.append(agentNote);
        }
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
            option.disabled = (value === 'cloud' && !library.user) || (lockDestination && value !== (destination || 'cloud'));
            target.append(option);
        }
        target.value = destination || (library.user && record?.source === 'cloud' ? 'cloud' : 'local');
        if (lockDestination) target.disabled = true;
        const visibility = field('Visibility', element(library.document, 'select'));
        visibility.name = 'visibility';
        for (const value of ['private', 'public']) {
            const option = element(library.document, 'option', value === 'private' ? 'Private — only you' : 'Public — anyone can view');
            option.value = value;
            visibility.append(option);
        }
        visibility.value = saveAsCopy ? 'private' : publish ? 'public' : initialFields?.visibility || (isUpdatingCloud() ? record?.visibility : null) || 'private';
        visibility.disabled = saveAsCopy;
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
        const submit = element(library.document, 'button', '', 'primary');
        submit.type = 'submit';
        const updateFields = () => {
            const cloud = target.value === 'cloud';
            visibility.parentElement.hidden = !cloud;
            description.parentElement.hidden = !cloud;
            author.hidden = !cloud;
            visibility.disabled = saveAsCopy;
            if (saveAsCopy) visibility.value = 'private';
            title.textContent = headingText();
            if (agentNote) agentNote.textContent = agentContextMessage({ copy: saveAsCopy, updateCloud: isUpdatingCloud(), record, state });
            if (!saving) submit.textContent = submitText();
            help.textContent = cloud
                ? saveAsCopy ? 'Copies start private. Save again before publishing. The original creator stays credited.'
                    : visibility.value === 'public' ? 'Public — anyone can open and copy this patch.' : 'Only you can open this patch.'
                : 'Saved in this browser only.';
        };
        let saving = false;
        let settled = false;
        target.addEventListener('change', () => { clearRecoveryActions(); updateFields(); });
        visibility.addEventListener('change', updateFields);
        if (!library.user && library.config.enabled && !agentRequest) {
            form.append(library.button('Sign in to save to your account', () => library.run(async () => {
                const draftFields = { name: name.value.trim(), description: description.value.trim(), visibility: saveAsCopy ? 'private' : visibility.value };
                if (await library.signIn({ action: 'save', copy: saveAsCopy, fields: draftFields }) === 'email') finish({ saved: false, reason: 'cancelled' });
            })));
        }
        const error = element(library.document, 'p', '', 'patch-dialog-error');
        error.hidden = true;
        error.setAttribute('role', 'alert');
        form.append(error);
        const actions = element(library.document, 'div', undefined, 'patch-dialog-actions');
        const onAbort = () => {
            if (!saving) finish({ saved: false, reason: 'aborted' });
        };
        let unsubscribeHost = null;
        const finish = (outcome, { force = false } = {}) => {
            if (settled || (saving && !force)) return;
            settled = true;
            signal?.removeEventListener('abort', onAbort);
            unsubscribeHost?.();
            unsubscribeHost = null;
            if (agentRequest && library.closeAgentSave === closeForAgent) library.closeAgentSave = null;
            dialog.close?.();
            dialog.remove();
            if (opener?.isConnected && typeof opener.focus === 'function') opener.focus();
            resolve(outcome);
        };
        const closeForAgent = (reason = 'cancelled', message) => {
            if (!saving) finish({ saved: false, reason, ...(message ? { message } : {}) });
        };
        if (agentRequest) library.closeAgentSave = closeForAgent;
        signal?.addEventListener('abort', onAbort, { once: true });
        let audioButton = null;
        const syncAudioButton = () => {
            if (!audioButton) return;
            const playing = Boolean(library.app?.host?.engine);
            audioButton.textContent = playing ? 'Stop audio' : '▶ Start audio';
            audioButton.setAttribute('aria-pressed', String(playing));
            audioButton.disabled = saving || Boolean(library.app?.audioTransitionPending);
        };
        if (agentRequest && typeof library.app?.toggleAudio === 'function') {
            audioButton = library.button('', async () => {
                if (saving || settled) return;
                audioButton.disabled = true;
                try { await library.app.toggleAudio(); }
                finally { if (!settled) syncAudioButton(); }
            }, 'patch-dialog-audition');
            audioButton.dataset.agentAudition = '';
            unsubscribeHost = library.app.host?.subscribe?.(event => {
                if (event.type === 'audio-started' || event.type === 'audio-stopped') syncAudioButton();
            }) || null;
            syncAudioButton();
            actions.append(audioButton);
        }
        const cancel = library.button('Cancel', () => finish({ saved: false, reason: 'cancelled' }));
        actions.append(cancel, submit);
        form.append(actions);
        dialog.append(form);
        dialog.addEventListener('cancel', event => { event.preventDefault(); finish({ saved: false, reason: 'cancelled' }); });
        updateFields();
        let attempt;
        let saveWithoutPreview = false;
        form.addEventListener('submit', async event => {
            event.preventDefault();
            if (saving || settled) return;
            saving = true;
            submit.disabled = true;
            cancel.disabled = true;
            if (audioButton) audioButton.disabled = true;
            error.hidden = true;
            clearRecoveryActions();
            const fields = { name: name.value.trim(), description: description.value.trim(), visibility: saveAsCopy ? 'private' : visibility.value };
            try {
                if (!fields.name) throw new Error('Enter a patch name.');
                let saved;
                let action = saveAsCopy ? 'copied' : 'created';
                let previewUnavailable = false;
                if (target.value === 'local') {
                    submit.textContent = 'Creating previews…';
                    const updateLocal = !saveAsCopy && record?.source === 'local';
                    action = updateLocal ? 'updated' : saveAsCopy ? 'copied' : 'created';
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
                    const fingerprint = snapshot({ ...fields, copy: saveAsCopy });
                    if (!attempt || attempt.fingerprint !== fingerprint) attempt = { fingerprint, requestId: await library.createId() };
                    let forkSource = saveAsCopy && record?.source === 'cloud' ? record : null;
                    if (record?.source === 'local' && record.provenance?.parentId) {
                        forkSource = attempt.forkSource || await library.cloud.get(record.provenance.parentId);
                        assertAccount();
                        attempt.forkSource = forkSource;
                    }
                    const isFork = !!forkSource;
                    const body = { ...fields, state, requestId: attempt.requestId, copy: saveAsCopy };
                    const reuseForkPreview = forkSource?.images?.dark && snapshot(forkSource.state) === snapshot(state);
                    const reuseExistingPreview = !isFork && isUpdatingCloud() && record?.previewId && record?.images?.dark && snapshot(record.state) === snapshot(state);
                    const skipPrivatePreview = saveWithoutPreview && fields.visibility === 'private';
                    if (library.config.imagesEnabled && !skipPrivatePreview && !attempt.previewId && !reuseForkPreview && !reuseExistingPreview) {
                        onPhase?.('previews');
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
                    onPhase?.('saving');
                    submit.textContent = 'Saving…';
                    assertAccount();
                    if (isFork) {
                        action = 'copied';
                        saved = await library.cloud.copy(forkSource.id, { ...body, visibility: 'private', expectedRevision: forkSource.revision });
                    } else if (isUpdatingCloud()) {
                        action = 'updated';
                        saved = await library.cloud.update(record.id, { ...body, expectedRevision: record.revision });
                    } else {
                        action = saveAsCopy ? 'copied' : 'created';
                        saved = await library.cloud.create(body);
                    }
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
                finish({ saved: true, record: saved, action, previewUnavailable });
            } catch (failure) {
                if (agentRequest && (failure?.code === 'account-changed' || failure?.code === 'rack-changed')) {
                    saving = false;
                    finish({ saved: false, reason: failure.code, message: failure.message });
                    return;
                }
                if (signal?.aborted) {
                    saving = false;
                    finish({ saved: false, reason: 'aborted' });
                    return;
                }
                onPhase?.('confirming');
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
                    if (agentRequest) {
                        const copyButton = library.button('Save a copy', () => library.run(async () => {
                            copyButton.disabled = true;
                            try {
                                const latest = record?.source === 'cloud' ? { ...await library.cloud.get(record.id), source: 'cloud' } : record;
                                if (settled) return;
                                if (signal?.aborted) { finish({ saved: false, reason: 'aborted' }); return; }
                                assertAccount();
                                record = latest;
                                saveAsCopy = true;
                                attempt = null;
                                error.hidden = true;
                                clearRecoveryActions();
                                updateFields();
                                name.focus();
                            } finally {
                                copyButton.disabled = false;
                            }
                        }));
                        conflict.append(copyButton);
                    } else {
                        conflict.append(
                            library.button('Save a copy', () => library.run(async () => {
                                const latest = record?.source === 'cloud' ? { ...await library.cloud.get(record.id), source: 'cloud' } : record;
                                assertAccount();
                                saving = false;
                                finish({ saved: false, reason: 'cancelled' });
                                void library.openSave({ copy: true, record: latest, fromEditor, stateOverride: state });
                            })),
                            library.button('Load saved version', () => {
                                saving = false;
                                finish({ saved: false, reason: 'cancelled' });
                                void library.run(() => library.open(record));
                            })
                        );
                    }
                    form.append(conflict);
                }
            } finally {
                saving = false;
                if (!settled && signal?.aborted) {
                    finish({ saved: false, reason: 'aborted' });
                    return;
                }
                submit.disabled = false;
                cancel.disabled = false;
                syncAudioButton();
                submit.textContent = submitText();
                if (dialog.isConnected && !error.hidden) name.focus();
            }
        });
        library.document.body.append(dialog);
        dialog.showModal();
        name.focus();
        name.select();
    });
}

export async function openSaveDialog(library, options = {}) {
    const outcome = await runSaveDialog(library, options);
    return outcome.saved;
}

export function requestAccountSaveDialog(library, options = {}) {
    return runSaveDialog(library, {
        ...options,
        fromEditor: true,
        destination: 'cloud',
        lockDestination: true,
        agentRequest: true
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
