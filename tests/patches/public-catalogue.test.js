import { afterEach, expect, it, vi } from 'vitest';
import { getPublicCatalogue } from '../../src/js/patches/public-catalogue.js';
import { updateNewestPage } from '../../src/js/patches/catalogue-state.js';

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

it('replaces a saved card before any network response and keeps owner data out of the tab cache', async () => {
    sessionStorage.setItem(key, JSON.stringify({ time: Date.now(), page }));
    const { win, catalogue } = browsingContext();
    const stale = Promise.withResolvers(), fresh = Promise.withResolvers();
    win.fetch.mockReturnValueOnce(stale.promise).mockReturnValueOnce(fresh.promise);
    const previousRead = catalogue.firstPage();
    const record = { ...page.patches[0], name: 'Just saved', revision: 2, canEdit: true, likedByMe: true,
        state: { modules: ['private implementation'] }, stateHash: 'secret-hash', ownerId: 'secret-owner',
        provenance: { parentId: 'parent', parentAvailable: true, rootAvailable: true, ownerId: 'secret-parent-owner' } };
    win.document.dispatchEvent(new win.CustomEvent('public-catalogue-changed', { detail: { type: 'upsert', record } }));
    const saved = catalogue.peek().patches[0];
    expect(saved).toMatchObject({ name: 'Just saved', revision: 2, canEdit: false, likedByMe: false,
        provenance: { parentAvailable: false, rootAvailable: false } });
    expect(win.sessionStorage.getItem(key)).not.toMatch(/secret|implementation|"state"/);
    expect(win.fetch).toHaveBeenLastCalledWith('/patches', expect.objectContaining({ credentials: 'omit', cache: 'no-cache' }));
    stale.resolve(new Response(html));
    await expect(previousRead).rejects.toMatchObject({ name: 'AbortError' });
    expect(catalogue.peek().patches[0].revision).toBe(2);
    const confirmed = catalogue.firstPage();
    fresh.resolve(new Response(html.replace(JSON.stringify(page), JSON.stringify({ patches: [saved] }))));
    await expect(confirmed).resolves.toMatchObject({ patches: [{ name: 'Just saved' }] });

    win.fetch.mockResolvedValueOnce(new Response(null, { status: 503 }));
    win.document.dispatchEvent(new win.CustomEvent('public-catalogue-changed', { detail: { type: 'remove', id: record.id, revision: 3 } }));
    expect(catalogue.peek().patches).toEqual([]);
    await expect(catalogue.firstPage()).rejects.toMatchObject({ status: 503 });
    expect(JSON.parse(win.sessionStorage.getItem(key)).page.patches).toEqual([]);
});

it('preserves a newest-page cursor only when the boundary survives the save', () => {
    const first = { patches: Array.from({ length: 24 }, (_, i) => ({ id: String(24 - i).padStart(2, '0') })), nextCursor: 'cursor' };
    expect(updateNewestPage(first, '15', { id: '15', revision: 7 }).nextCursor).toBe('cursor');
    const inserted = updateNewestPage(first, '25', { id: '25', revision: 1 });
    expect(inserted.patches).toHaveLength(24);
    expect(inserted.patches[0].id).toBe('25');
    expect(inserted.nextCursor).toBeNull();
    expect(updateNewestPage(first, '00', { id: '00' }).patches).toEqual(first.patches);
});
