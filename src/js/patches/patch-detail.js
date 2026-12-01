import { syncPatchImageSources } from '../ui/patch-image-sources.js';
import { CloudClient, newRequestId, savedPatchUrl, rackPatchUrl, uploadThemedPreview } from './cloud-client.js';
import { LocalPatchStore } from './local-patch-store.js';
import { chooseSignIn, emailSentNotice } from '../ui/sign-in-dialog.js';

const cloud = new CloudClient();
const document = globalThis.document;
const id = document?.body?.dataset.patchId;
const INTENT_KEY = 'eurorack-detail-intent';
const node = (tag, text) => { const value = document.createElement(tag); if (text !== undefined) value.textContent = text; return value; };
const plural = (count, singular, many = `${singular}s`) => `${count} ${count === 1 ? singular : many}`;
let record, user, config, copyAttempt;
const status = message => { const target = document.getElementById('patch-status'); if (target) target.textContent = message; };
const button = (label, action) => { const value = node('button', label); value.type = 'button'; value.dataset.action = action; return value; };

// Browser sessionStorage can throw SecurityError or QuotaExceededError in restricted contexts.
function readDetailIntent() {
    try {
        const raw = sessionStorage.getItem(INTENT_KEY);
        return raw ? JSON.parse(raw) : null;
    } catch { return null; }
}
function writeDetailIntent(intent) {
    try { sessionStorage.setItem(INTENT_KEY, JSON.stringify(intent)); }
    catch { /* Continue sign-in without resuming the dialog automatically. */ }
}
function clearDetailIntent() {
    try { sessionStorage.removeItem(INTENT_KEY); }
    catch { /* Storage unavailable. */ }
}
function userErrorMessage(error, fallback) {
    if (!error) return fallback;
    if (error.name === 'TypeError') return fallback;
    return error.message || fallback;
}

function render() {
    document.title = `${record.name} · Eurorack`;
    const main = document.getElementById('patch-detail'); main.replaceChildren();
    main.append(node('p', record.visibility === 'public' ? 'PUBLIC PATCH' : 'PRIVATE PATCH'), node('h1', record.name), node('p', `${record.canEdit ? 'By you' : `By ${record.authorName}`} · ${plural(record.moduleCount, 'module')}`));
    if (record.provenance?.parentId) {
        const { originalCreatorName, parentCreatorName } = record.provenance;
        main.append(node('p', `Original by ${originalCreatorName}${parentCreatorName && parentCreatorName !== originalCreatorName ? ` · Copied from ${parentCreatorName}` : ''}`));
        if (record.provenance.parentAvailable) { const link = node('a', 'Source patch'); link.href = `/patches/${record.provenance.parentId}`; main.append(link); }
    }
    if (record.description) main.append(node('p', record.description));
    if (record.images?.full) {
        const img = node('img');
        img.src = record.images.full;
        if (record.images.dark) img.dataset.darkSrcset = record.images.dark.full;
        img.alt = `Rack for ${record.name}`; img.className = 'rack-preview';
        main.append(img); syncPatchImageSources(main);
    }
    const actions = node('div'); actions.className = 'patch-actions';
    const open = node('a', 'Open in rack'); open.href = rackPatchUrl(id); actions.append(open);
    if (!user) actions.append(button('Sign in', 'sign-in'));
    if (record.visibility === 'public') {
        const like = button(`Thumbs up · ${record.likeCount}`, 'like'); like.setAttribute('aria-pressed', String(record.likedByMe)); like.disabled = !!record.canEdit; actions.append(like);
    }
    actions.append(button('Save a copy', 'copy'), button('Copy URL', 'share'));
    if (record.visibility === 'public') {
        const share = node('a', 'Share on X'); share.href = `https://twitter.com/intent/tweet?url=${encodeURIComponent(savedPatchUrl(id))}&text=${encodeURIComponent(record.name)}`; share.target = '_blank'; share.rel = 'noopener noreferrer'; actions.append(share);
        const bluesky = node('a', 'Share on Bluesky'); bluesky.href = `https://bsky.app/intent/compose?text=${encodeURIComponent(`${record.name} ${savedPatchUrl(id)}`)}`; bluesky.target = '_blank'; bluesky.rel = 'noopener noreferrer'; actions.append(bluesky);
    }
    main.append(actions); const output = node('p'); output.id = 'patch-status'; output.setAttribute('role', 'status'); output.setAttribute('aria-live', 'polite'); main.append(output);
}

async function signIn(intent) {
    if (!config?.enabled) throw new Error('Sign-in is unavailable. Try again later.');
    const remember = () => writeDetailIntent({ id, action: intent });
    const method = await chooseSignIn({ document, methods: config.authMethods,
        google: () => { remember(); return cloud.signIn(location.href); },
        email: address => cloud.sendEmailLink(address) });
    if (method === 'email') { remember(); status(emailSentNotice); }
    return method;
}

function copyDialog(opener = document.activeElement) {
    const dialog = node('dialog'); dialog.className = 'patch-dialog';
    const form = node('form'); const title = node('h2', 'Save a copy');
    title.id = 'copy-patch-dialog-title';
    dialog.setAttribute('aria-labelledby', title.id);
    let busy = false;
    const closeDialog = () => {
        dialog.close();
        dialog.remove();
        if (opener?.isConnected && typeof opener.focus === 'function') opener.focus();
    };
    dialog.addEventListener('cancel', event => {
        event.preventDefault();
        if (!busy) closeDialog();
    });
    const label = node('label', 'Patch name '); const input = node('input'); input.name = 'name'; input.value = `${record.name} (copy)`.slice(0, 128); input.required = true; input.maxLength = 128; label.append(input);
    const targetLabel = node('label', 'Save to '); const target = node('select'); target.name = 'destination';
    for (const [value, text] of [['local', 'This browser'], ['cloud', 'My account']]) { const option = node('option', text); option.value = value; option.disabled = value === 'cloud' && !user; target.append(option); }
    target.value = user ? 'cloud' : 'local'; targetLabel.append(target);
    const help = node('p', 'Copies start private. Save again before publishing. The original creator stays credited.');
    const output = node('p'); output.setAttribute('role', 'alert');
    const actions = node('div'); actions.className = 'patch-actions'; const cancel = button('Cancel', 'cancel-copy'); cancel.addEventListener('click', () => { if (!busy) closeDialog(); });
    const submit = node('button', 'Save copy'); submit.type = 'submit'; actions.append(cancel, submit);
    if (!user) { const login = button('Sign in to save to your account', 'dialog-login'); login.addEventListener('click', async () => {
        try { if (await signIn('copy') === 'email') closeDialog(); }
        catch (error) { output.textContent = userErrorMessage(error, 'Could not sign in. Try again.'); }
    }); actions.append(login); }
    form.append(title, label, node('p'), targetLabel, help, output, actions); dialog.append(form); document.body.append(dialog); dialog.showModal();
    form.addEventListener('submit', async event => {
        event.preventDefault(); busy = true; submit.disabled = true; cancel.disabled = true;
        try {
            let saved;
            let localPreviewFailed = false;
            if (target.value === 'cloud') {
                if (!copyAttempt || copyAttempt.name !== input.value.trim()) copyAttempt = { name: input.value.trim(), requestId: await newRequestId(), expectedRevision: record.revision };
                if (config.imagesEnabled && !record.images?.dark && !copyAttempt.previewId) {
                    submit.textContent = 'Creating previews…';
                    const preview = await import('../previews/patch-preview.js');
                    copyAttempt.previewId = (await uploadThemedPreview(cloud, record.state, preview)).id;
                }
                saved = await cloud.copy(id, copyAttempt);
                copyAttempt = null;
            } else {
                submit.textContent = 'Creating previews…';
                const result = await new LocalPatchStore().saveWithPreviews({
                    name: input.value.trim(), state: record.state, id: await newRequestId(),
                    provenance: { ...record.provenance, parentId: record.id, parentRevision: record.revision, parentCreatorName: record.authorName }
                }, { copy: true });
                saved = result.patch;
                localPreviewFailed = !result.previewsReady;
            }
            busy = false;
            closeDialog();
            status(localPreviewFailed ? 'Copy saved. Preview unavailable.' : 'Copy saved.');
            const open = node('a', 'Open copy'); open.href = target.value === 'cloud' ? rackPatchUrl(saved.id) : `/#local=${saved.id}`; document.getElementById('patch-status').append(' ', open);
        } catch (error) {
            console.warn('Could not save patch copy', { name: error?.name || 'Error', code: error?.code });
            output.textContent = userErrorMessage(error, 'Could not save a copy. Try again.');
        } finally {
            busy = false; submit.disabled = false; cancel.disabled = false; submit.textContent = 'Save copy';
            if (dialog.isConnected) input.focus();
        }
    });
}

async function action(name, trigger) {
    if (name === 'sign-in') return signIn();
    if (!record) return;
    if (name === 'share') {
        if (!navigator.clipboard?.writeText) { status('Could not copy the link. Copy it from your address bar instead.'); return; }
        try { await navigator.clipboard.writeText(savedPatchUrl(id)); status('Link copied.'); }
        catch (error) { console.warn('Clipboard write failed', { name: error?.name || 'Error' }); status('Could not copy the link. Copy it from your address bar instead.'); }
    }
    if (name === 'copy') copyDialog(trigger);
    if (name === 'like') {
        if (!user) return signIn('like');
        trigger.disabled = true;
        try { Object.assign(record, await cloud.like(id, !record.likedByMe)); render(); }
        finally { trigger.disabled = false; }
    }
}

if (id) {
    window.addEventListener('focus', async () => {
        if (user || !readDetailIntent()) return;
        try { if ((await cloud.me()).user) location.reload(); }
        catch (error) {
            console.warn('Session check on focus failed', { name: error?.name || 'Error', code: error?.code });
            status(userErrorMessage(error, 'Could not check your sign-in status. Try again.'));
        }
    });
    document.addEventListener('click', event => { const target = event.target.closest('[data-action]'); if (target && ['sign-in', 'share', 'copy', 'like'].includes(target.dataset.action)) void action(target.dataset.action, target).catch(error => status(userErrorMessage(error, 'The action could not be completed. Try again.'))); });
    void (async () => {
        config = await cloud.configuration();
        if (!config.enabled) { status(config.unavailable ? 'Saved patches are temporarily unavailable. Try again later.' : 'Account saving is unavailable right now.'); return; }
        const [meResult, patchResult] = await Promise.allSettled([cloud.me(), cloud.get(id)]);
        if (patchResult.status === 'rejected') throw patchResult.reason;
        record = patchResult.value;
        if (meResult.status === 'fulfilled') user = meResult.value.user;
        else console.warn('Could not load signed-in user for patch details', { name: meResult.reason?.name || 'Error', code: meResult.reason?.code });
        render();
        const intent = readDetailIntent();
        if (intent?.id === id && user) {
            clearDetailIntent();
            if (intent.action === 'copy') copyDialog();
            if (intent.action === 'like' && record.visibility === 'public' && !record.canEdit) {
                Object.assign(record, await cloud.like(id, true)); render(); status('Added thumbs up.');
            }
        }
    })().catch(error => {
        console.warn('Could not open patch details', { name: error?.name || 'Error', code: error?.code });
        status(userErrorMessage(error, 'Could not open this patch. Try again.'));
    });
}
