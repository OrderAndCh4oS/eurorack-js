import { afterEach, expect, it, vi } from 'vitest';
import { getPublicCatalogue } from '../../src/js/patches/public-catalogue.js';

const key = 'eurorack-public-catalogue-v1';
const page = { patches: [{ id: 'rack', name: 'Current', visibility: 'public' }] };
const html = '<script type="application/json" id="publicCatalogueData">' + JSON.stringify(page) + '</script>';

function browsingContext() {
    const frame = document.createElement('iframe');
    document.body.append(frame);
    const win = frame.contentWindow;
    win.fetch = vi.fn();
    return { win, catalogue: getPublicCatalogue(win.document) };
}

afterEach(() => { sessionStorage.clear(); document.body.replaceChildren(); vi.useRealTimers(); });

it('expires tab entries and skips personalized, private or full-state records', () => {
    vi.useFakeTimers();
    const cases = [{ visibility: 'private' }, { canEdit: true }, { likedByMe: true }, { state: {} }];
    for (const fields of cases) {
        sessionStorage.setItem(key, JSON.stringify({ time: Date.now(), page: { patches: [{ ...page.patches[0], ...fields }] } }));
        expect(browsingContext().catalogue.peek()).toBeNull();
    }
    sessionStorage.setItem(key, JSON.stringify({ time: Date.now(), page }));
    const { catalogue } = browsingContext();
    expect(catalogue.peek()).toEqual(page);
    vi.advanceTimersByTime(600_001);
    expect(catalogue.peek()).toBeNull();
});

it('discards a pending read across invalidation and permits a fresh read after a failed refresh', async () => {
    const { win, catalogue } = browsingContext();
    const pending = Promise.withResolvers();
    win.fetch.mockReturnValueOnce(pending.promise);
    const read = catalogue.firstPage();
    expect(catalogue.firstPage()).toBe(read);
    catalogue.invalidate();
    pending.resolve(new Response(html));
    await expect(read).rejects.toMatchObject({ name: 'AbortError' });
    expect(catalogue.peek()).toBeNull();

    win.fetch.mockResolvedValueOnce(new Response(null, { status: 403 }));
    await expect(catalogue.firstPage()).rejects.toMatchObject({ status: 403 });
    win.fetch.mockResolvedValueOnce(new Response(html));
    await expect(catalogue.firstPage()).resolves.toEqual(page);
    expect(JSON.parse(win.sessionStorage.getItem(key)).page).toEqual(page);
});
