export const DRAFT_KEY = 'eurorack-login-draft-v1';

export const LIBRARY_VIEWS = {
    mine: ['My patches', 'Saved in this browser or your account.'],
    public: ['Public patches', 'Shared patches to play and copy.'],
    tests: ['Module demos', 'Explore the built-in modules with a listening guide, a panel reference and a patch you can play.']
};

export const MAX_PREVIEW_BACKFILL_ATTEMPTS = 6;

export const snapshot = state => JSON.stringify(state);
export const clone = value => JSON.parse(JSON.stringify(value));
export const needsPreviewWork = record => !record.images?.dark?.thumbnail || record.needsPreviewCheck;
export const sourceLabel = record => ({
    test: 'Test patch',
    demo: 'Demo patch',
    local: 'This browser',
    cloud: record.visibility === 'public' ? 'Public' : 'Private'
}[record.source] || 'Unsaved rack');
export const listKey = options => JSON.stringify([options.publicOnly, options.cursor, options.query, options.sort, options.period]);
export const defaultList = publicOnly => ({ publicOnly, cursor: null, query: '', ...(publicOnly ? { sort: 'newest', period: 'all' } : {}) });
export const plural = (count, singular, many = `${singular}s`) => `${count} ${count === 1 ? singular : many}`;

// Browser sessionStorage may throw SecurityError or QuotaExceededError in restricted contexts.
export function readSessionItem(win, key) {
    try { return win?.sessionStorage?.getItem(key) ?? null; }
    catch { return null; }
}

export function writeSessionItem(win, key, value) {
    try { win?.sessionStorage?.setItem(key, value); return true; }
    catch (error) {
        console.warn('Could not save draft to sessionStorage', { name: error?.name || 'Error' });
        return false;
    }
}

export function removeSessionItem(win, key) {
    try { win?.sessionStorage?.removeItem(key); }
    catch { /* Storage unavailable. */ }
}

export function element(document, tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
}
