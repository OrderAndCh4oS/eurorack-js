import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PatchLibrary, DRAFT_KEY } from '../../src/js/patch-library/index.js';
import { LocalPatchStore } from '../../src/js/patches/local-patch-store.js';
import { CloudClient, parsePatchLocation, savedPatchUrl, rackPatchUrl } from '../../src/js/patches/cloud-client.js';

const id = '01K00000000000000000000000';
const state = () => ({ version: 3, plugins: { core: 1 }, modules: [], params: {}, cables: [], midiMappings: {} });
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
function setup(publicCatalogue = null) {
    let current = state();
    document.body.innerHTML = '<input id="patchName" value="My rack"><div id="patchLibrary" hidden></div><div id="rackView"></div><span id="activePatchLabel"></span><div id="patchNotice"></div><button id="savedPatchLink"></button><button id="savedPatchDetails" hidden></button><div class="patch-account-actions"><button id="patchProfile" hidden>My profile</button><button id="patchAccount"></button></div>';
    const app = { document, host: { serializePatch: () => structuredClone(current) }, theme: 'industrial', themeMode: 'light', renderAllCables: vi.fn(),
        getCurrentPatchName: () => document.getElementById('patchName').value, loadPatchState: vi.fn(async value => { current = structuredClone(value); }), writeClipboardText: vi.fn(async () => {}) };
    const cloud = { get: vi.fn(), create: vi.fn(), copy: vi.fn(), update: vi.fn(), uploadPreview: vi.fn(), cancel: vi.fn(),
        updateProfile: vi.fn(), me: vi.fn(async () => ({ user: null })), signOut: vi.fn(async () => {}),
        configuration: vi.fn(async () => ({ enabled: false })), list: vi.fn(async () => ({ patches: [], nextCursor: null, previousCursor: null })) };
    const library = new PatchLibrary({ app, cloud, publicCatalogue, createId: async () => id,
        previewLoader: async () => ({ cacheLocalPatchPreviews: vi.fn() }) });
    library.surface = document.getElementById('patchLibrary');
    return { app, cloud, library, edit: value => { current = value; } };
}
beforeEach(() => {
    localStorage.clear(); sessionStorage.clear(); window.history.replaceState(null, '', '/');
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };
});

describe('patch library coordination', () => {
    const publicPage = name => ({ patches: [{ id, name, visibility: 'public' }], nextCursor: null, previousCursor: null });
    const catalogue = () => ({ peek: vi.fn(() => publicPage('Cached')), firstPage: vi.fn(), invalidate: vi.fn(), preload: vi.fn(), warmImages: vi.fn() });

    it('opens My patches immediately after a rack save and shares its background refresh', async () => {
        const { library, cloud } = setup(); library.config.enabled = true; library.user = { id: 'alice' };
        const refresh = Promise.withResolvers(); cloud.list.mockReturnValue(refresh.promise);
        const saved = { id, revision: 3, name: 'New version', canEdit: true, state: state(), visibility: 'private' };
        cloud.create.mockResolvedValue(saved);
        const saving = library.openSave({ destination: 'cloud' });
        await vi.waitFor(() => expect(document.querySelector('dialog form')).not.toBeNull());
        document.querySelector('dialog form').requestSubmit(); expect(await saving).toBe(true);
        expect(library.active).toMatchObject(saved);
        expect(cloud.list).toHaveBeenCalledOnce();
        library.navigate('mine');
        expect(library.surface.querySelector('.patch-entry h3')?.textContent).toBe('New version');
        expect(library.accountPatches[0]).not.toHaveProperty('state');
        expect(cloud.list).toHaveBeenCalledOnce();
        refresh.reject(new Error('Offline'));
        await vi.waitFor(() => expect(library.surface.textContent).toContain('Could not refresh patches.'));
        expect(library.surface.querySelector('.patch-entry h3')?.textContent).toBe('New version');
        await library.signOut(); library.show('mine');
        expect(library.surface.textContent).not.toContain('New version');
        expect(library.viewerPages.size).toBe(0);
    });

    it('removes a newly private rack from the public gallery while its My patches card is immediately available', async () => {
        const { library, cloud } = setup(); library.config.enabled = true; library.user = { id: 'alice' };
        const saved = { ...publicPage('Public rack').patches[0], canEdit: true, revision: 1 };
        cloud.list.mockResolvedValueOnce({ patches: [saved] });
        library.show('public');
        await vi.waitFor(() => expect(library.surface.textContent).toContain('Make private'));
        const fresh = deferred();
        cloud.list.mockReturnValue(fresh.promise);
        cloud.visibility = vi.fn(async () => ({ ...saved, state: state(), name: 'Private now', visibility: 'private', revision: 2 }));
        await library.toggleVisibility(saved);
        expect(library.surface.querySelector('.patch-entry')).toBeNull();
        library.show('mine');
        expect(library.accountPatches).toMatchObject([{ id, name: 'Private now', revision: 2, canEdit: true }]);
        library.show('public');
        expect(library.surface.textContent).not.toContain('Private now');
        fresh.resolve({ patches: [] }); await Promise.resolve();
    });

    it('refreshes a ranked cursor page in place without injecting unranked saves or inventing scores', async () => {
        const { library, cloud } = setup(); library.config.enabled = true; library.user = { id: 'alice' };
        library.view = 'public'; library.query = 'bass'; library.sort = 'popular'; library.period = 'week'; library.cursor = 'opaque';
        const row = { ...publicPage('Bass').patches[0], popularityCount: 17 };
        cloud.list.mockResolvedValueOnce({ patches: [row], nextCursor: 'later' });
        await library.fetchList(true);
        const fresh = deferred(); cloud.list.mockReturnValue(fresh.promise);
        library.applySavedToLists('not-ranked', { id: 'not-ranked', visibility: 'public', name: 'New bass' });
        library.applySavedToLists(id, { ...row, name: 'Bass revised', popularityCount: undefined });
        library.show('public');
        expect(library.publicPatches).toMatchObject([{ id, name: 'Bass revised', popularityCount: 17 }]);
        expect(library.listPages.public.nextCursor).toBe('later');
        library.applySavedToLists(id, { ...row, name: 'Chimes' }); library.show('public');
        expect(library.publicPatches).toEqual([]); expect(library.listPages.public.nextCursor).toBeNull();
        fresh.resolve({ patches: [] }); await Promise.resolve();
    });

    it('keeps an older in-flight account read from overwriting an acknowledged revision', async () => {
        const { library, cloud } = setup(); library.config.enabled = true; library.user = { id: 'alice' };
        const stale = deferred(), fresh = deferred();
        cloud.list.mockReturnValueOnce(stale.promise).mockReturnValue(fresh.promise);
        const oldRequest = library.fetchList(false);
        const saved = { id, visibility: 'private', name: 'Edited', revision: 2, canEdit: true };
        library.applySavedToLists(id, saved);
        library.show('mine');
        stale.resolve({ patches: [{ ...saved, revision: 1, name: 'Out of date' }] }); await oldRequest;
        expect(library.accountPatches).toMatchObject([{ id, revision: 2, name: 'Edited' }]);
        expect(cloud.list).toHaveBeenCalledTimes(2);
        fresh.resolve({ patches: [saved] }); await Promise.resolve();
    });

    it('warms a newly saved private thumbnail in the current palette without persisting its URL', async () => {
        const cache = catalogue(), { library, app } = setup(cache);
        library.config.enabled = true; library.user = { id: 'alice' }; app.themeMode = 'dark';
        const base = '/patches/' + id + '/images/preview/';
        const urls = vi.spyOn(HTMLImageElement.prototype, 'src', 'set').mockImplementation(() => {});
        try {
            library.applySavedToLists(id, { id, name: 'Private', revision: 1, visibility: 'private',
                images: { thumbnail: base + 'light', dark: { thumbnail: base + 'dark' } } });
            expect(urls).toHaveBeenCalledExactlyOnceWith(base + 'dark');
            expect(cache.warmImages).not.toHaveBeenCalled();
            expect(localStorage.length).toBe(0); expect(sessionStorage.length).toBe(0);
            await Promise.resolve();
        } finally { urls.mockRestore(); }
    });

    it.each(['page', 'session'])('shows cached public cards immediately and revalidates once when the %s resolves first', async first => {
        const cache = catalogue();
        const { library, cloud } = setup(cache);
        const config = deferred(), result = deferred();
        cloud.configuration.mockReturnValue(config.promise);
        cache.firstPage.mockReturnValue(result.promise);
        const ready = library.initializeCloud();
        library.show('public');
        const heading = () => library.surface.querySelector('h3')?.textContent;
        expect(heading()).toBe('Cached');
        if (first === 'page') {
            result.resolve(publicPage('Fresh')); await vi.waitFor(() => expect(heading()).toBe('Fresh'));
            config.resolve({ enabled: true }); await ready;
        } else {
            config.resolve({ enabled: true }); await ready;
            expect(heading()).toBe('Cached'); result.resolve(publicPage('Fresh'));
        }
        await vi.waitFor(() => expect(heading()).toBe('Fresh'));
        expect(library.surface.getAttribute('aria-busy')).toBe('false');
        expect(cache.firstPage).toHaveBeenCalledTimes(1);
        expect(cloud.list).not.toHaveBeenCalled();
    });

    it.each([null, { id: 'alice' }])('revalidates direct public HTML once after discovering %j', async user => {
        const cache = catalogue(), session = deferred();
        const { library, cloud } = setup(cache);
        window.history.replaceState(null, '', '/patches');
        library.surface.dataset.serverCatalogue = 'public';
        cloud.configuration.mockResolvedValue({ enabled: true });
        cloud.me.mockReturnValue(session.promise);
        cloud.list.mockResolvedValue(publicPage('Account'));
        cache.firstPage.mockResolvedValue(publicPage('Anonymous'));
        library.init();
        expect(library.surface.querySelector('h3')?.textContent).toBe('Cached');
        expect(cloud.list).not.toHaveBeenCalled(); expect(cache.firstPage).not.toHaveBeenCalled();
        session.resolve({ user }); await library.ready;
        await vi.waitFor(() => expect(library.surface.querySelector('h3')?.textContent).toBe(user ? 'Account' : 'Anonymous'));
        expect(cloud.list).toHaveBeenCalledTimes(user ? 1 : 0);
        expect(cache.firstPage).toHaveBeenCalledTimes(user ? 0 : 1);
    });

    it('refreshes every return, keeps public rows on timeout and allows a retry', async () => {
        const cache = catalogue();
        const { library } = setup(cache); library.config.enabled = true;
        cache.firstPage.mockResolvedValueOnce(publicPage('Current')).mockRejectedValueOnce(new DOMException('Timed out', 'AbortError')).mockResolvedValueOnce(publicPage('Retry'));
        library.show('public');
        await vi.waitFor(() => expect(library.surface.querySelector('h3')?.textContent).toBe('Current'));
        library.show('rack'); library.show('public');
        expect(library.surface.querySelector('h3')?.textContent).toBe('Cached');
        await vi.waitFor(() => expect(library.surface.textContent).toContain('Could not refresh patches.'));
        expect(library.surface.querySelector('h3')?.textContent).toBe('Cached');
        [...library.surface.querySelectorAll('button')].find(button => button.textContent === 'Try again').click();
        await vi.waitFor(() => expect(library.surface.querySelector('h3')?.textContent).toBe('Retry'));
        expect(cache.firstPage).toHaveBeenCalledTimes(3);
    });

    it.each([403, 404])('clears previously cached rows when refresh returns %i', async status => {
        const cache = catalogue(); const { library } = setup(cache); library.config.enabled = true;
        cache.firstPage.mockRejectedValue(Object.assign(new Error('Unavailable'), { status }));
        library.show('public');
        await vi.waitFor(() => expect(library.surface.textContent).toContain('Could not load patches.'));
        expect(cache.invalidate).toHaveBeenCalledOnce();
        expect(library.surface.querySelector('h3')).toBeNull();
    });

    it.each([null, { id: 'bob' }])('revalidates once after browser Back restores a catalogue for %j', async restoredUser => {
        const cache = catalogue(), session = deferred();
        const { cloud, library } = setup(cache);
        window.history.replaceState(null, '', '/patches');
        cloud.configuration.mockResolvedValue({ enabled: true });
        cloud.me.mockResolvedValue({ user: { id: 'alice' } });
        cloud.list.mockResolvedValue({ patches: [{ ...publicPage('Alice').patches[0], canEdit: true }] });
        cache.firstPage.mockResolvedValue(publicPage('Anonymous'));
        library.init(); await library.ready;
        await vi.waitFor(() => expect(library.surface.textContent).toContain('Make private'));
        cloud.list.mockClear(); cache.firstPage.mockClear(); cloud.me.mockClear();
        cloud.me.mockReturnValue(session.promise); cloud.list.mockResolvedValue(publicPage('Current'));
        const pageShow = persisted => window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted }));
        pageShow(false);
        expect(cloud.me).not.toHaveBeenCalled();
        pageShow(true); window.dispatchEvent(new Event('focus'));
        expect(library.surface.querySelector('h3')?.textContent).toBe('Cached');
        expect(library.surface.textContent).not.toContain('Make private');
        session.resolve({ user: restoredUser });
        await vi.waitFor(() => expect(library.surface.querySelector('h3')?.textContent).toBe(restoredUser ? 'Current' : 'Anonymous'));
        expect(cloud.me).toHaveBeenCalledOnce();
        expect(cloud.list).toHaveBeenCalledTimes(restoredUser ? 1 : 0);
        expect(cache.firstPage).toHaveBeenCalledTimes(restoredUser ? 0 : 1);
        expect(library.surface.textContent).not.toContain('Make private');
    });

    it.each([true, false])('treats a configuration outage separately from a disabled catalogue (outage %s)', async unavailable => {
        const cache = catalogue(); const { library, cloud } = setup(cache);
        const config = deferred(); cloud.configuration.mockReturnValue(config.promise);
        cache.firstPage.mockRejectedValue(new TypeError('Offline'));
        const ready = library.initializeCloud(); library.show('public');
        config.resolve({ enabled: false, unavailable }); await ready;
        expect(library.surface.querySelector('h3')?.textContent).toBe(unavailable ? 'Cached' : undefined);
        expect(library.surface.textContent).toContain(unavailable ? 'Could not refresh patches' : 'Public patches are unavailable');
    });

    it('enables owner actions from the signed-in list and ignores the late anonymous read', async () => {
        const cache = catalogue(), anonymous = deferred(), signedIn = deferred();
        const { library, cloud } = setup(cache);
        cache.firstPage.mockReturnValue(anonymous.promise);
        cache.invalidate.mockImplementation(() => cache.peek.mockReturnValue(null));
        cloud.configuration.mockResolvedValue({ enabled: true });
        cloud.me.mockResolvedValue({ user: { id: 'alice' } });
        cloud.list.mockReturnValue(signedIn.promise);
        const ready = library.initializeCloud(); library.show('public');
        expect(library.surface.textContent).toContain('Cached');
        expect(library.surface.textContent).not.toContain('Make private');
        await ready;
        expect(cloud.list).toHaveBeenCalledTimes(1);
        expect(library.surface.textContent).toContain('Cached');
        expect(library.surface.textContent).not.toContain('Make private');
        signedIn.resolve({ patches: [{ ...publicPage('Mine').patches[0], canEdit: true }] });
        await vi.waitFor(() => expect(library.surface.textContent).toContain('Make private'));
        expect(cache.warmImages).toHaveBeenCalledTimes(1);
        anonymous.resolve(publicPage('Old')); await Promise.resolve();
        expect(library.surface.querySelector('h3')?.textContent).toBe('Mine');
        cloud.me.mockResolvedValue({ user: { id: 'bob' } }); cloud.list.mockResolvedValue(publicPage('Public'));
        await library.refreshSession();
        await vi.waitFor(() => expect(library.surface.querySelector('h3')?.textContent).toBe('Public'));
        expect(cache.invalidate).toHaveBeenCalledTimes(1);
        expect(library.surface.textContent).not.toContain('Make private');
    });

    it('keeps filtered, paginated and account lists isolated from the public snapshot', async () => {
        const cache = catalogue(); const { library, cloud } = setup(cache); library.config.enabled = true;
        library.query = 'drums'; library.show('public');
        expect(library.surface.textContent).not.toContain('Cached');
        library.query = ''; library.cursor = 'next'; library.show('public');
        library.cursor = null; library.user = { id: 'alice' }; library.show('mine');
        expect(cache.firstPage).not.toHaveBeenCalled(); expect(cache.peek).not.toHaveBeenCalled();
        expect(cloud.list).toHaveBeenCalledTimes(3);
        await Promise.resolve();
    });

    it('retains the server-rendered dark thumbnail through the cached render and fresh response', async () => {
        const cache = catalogue(), result = deferred();
        const { app, library } = setup(cache);
        library.config.enabled = true; app.themeMode = 'dark';
        const page = publicPage('Rack');
        page.patches[0].images = { thumbnail: '/light.png', dark: { thumbnail: '/dark.png' } };
        cache.peek.mockReturnValue(page); cache.firstPage.mockReturnValue(result.promise);
        window.history.replaceState(null, '', '/patches');
        library.surface.dataset.serverCatalogue = 'public'; library.serverCatalogueLocation = window.location.href;
        library.surface.innerHTML = `<article class="patch-entry" data-patch-source="cloud" data-patch-id="${id}">
            <a class="patch-preview-frame"><img src="/light.png" srcset="/dark.png" data-dark-srcset="/dark.png"></a></article>`;
        const thumbnail = library.surface.querySelector('img');
        Object.defineProperties(thumbnail, { complete: { value: true }, naturalWidth: { value: 100 } });
        library.show('public');
        expect(library.surface.querySelector('img')).toBe(thumbnail);
        result.resolve(page); await vi.waitFor(() => expect(library.listLoading.public).toBe(false));
        expect(library.surface.querySelector('img')).toBe(thumbnail);
        expect(thumbnail.getAttribute('src')).toBe('/dark.png'); expect(thumbnail.hasAttribute('srcset')).toBe(false);
    });

    it('opens the saved rack while configuration and account discovery are pending', async () => {
        const { app, cloud, library } = setup(); const config = deferred(), session = deferred();
        window.history.replaceState(null, '', `/patches/${id}`);
        cloud.configuration.mockReturnValue(config.promise); cloud.me.mockReturnValue(session.promise);
        cloud.get.mockResolvedValue({ id, name: 'Owner rack', visibility: 'private', canEdit: true, state: state() });
        library.ready = library.initializeCloud();
        const opening = library.loadLocation();
        await vi.waitFor(() => expect(app.loadPatchState).toHaveBeenCalledOnce());
        expect(await opening).toBe(true);
        expect(library.active.canEdit).toBe(true);
        config.resolve({ enabled: true }); session.resolve({ user: { id: 'alice', name: 'Alice' } });
        await library.ready;
        expect(library.active.id).toBe(id);
        expect(cloud.get).toHaveBeenCalledOnce();
    });
    it('reveals the saved route error and sign-in action on an unauthorized private link', async () => {
        const { cloud, library } = setup();
        window.history.replaceState(null, '', `/patches/${id}`);
        library.surface.dataset.serverPatch = id;
        document.body.insertAdjacentHTML('beforeend', '<p id="savedPatchLoadStatus" hidden></p>');
        cloud.get.mockRejectedValue(Object.assign(new Error('Unavailable'), { status: 404 }));
        const config = deferred();
        cloud.configuration.mockReturnValue(config.promise);
        library.ready = library.initializeCloud();
        const opening = library.loadLocation();
        const status = document.getElementById('savedPatchLoadStatus');
        expect(status.hidden).toBe(true);
        config.resolve({ enabled: true, authEnabled: true });
        expect(await opening).toBe(false);
        expect(status.hidden).toBe(false);
        expect(status.querySelector('button').textContent).toBe('Sign in');
        expect(status.querySelector('a').href).toBe(window.location.href);
    });
    it('keeps the first saved read during initial sign-in discovery and rejects it after an account switch', async () => {
        const { app, cloud, library } = setup(); const record = deferred();
        window.history.replaceState(null, '', `/patches/${id}`);
        cloud.get.mockReturnValue(record.promise);
        cloud.configuration.mockResolvedValue({ enabled: true }); cloud.me.mockResolvedValue({ user: { id: 'alice' } });
        library.ready = library.initializeCloud();
        const opening = library.loadLocation();
        await library.ready;
        expect(cloud.get).toHaveBeenCalledOnce();
        expect(cloud.cancel).not.toHaveBeenCalled();
        cloud.me.mockResolvedValue({ user: { id: 'bob' } });
        await library.refreshSession();
        expect(cloud.cancel).toHaveBeenCalledOnce();
        record.resolve({ id, name: 'Alice rack', visibility: 'private', canEdit: true, state: state() });
        expect(await opening).toBe(false);
        expect(app.loadPatchState).not.toHaveBeenCalled();
    });
    it('adopts a query typed into the server form before the interactive directory starts', async () => {
        window.history.replaceState(null, '', '/patches/modules');
        const { library } = setup();
        library.surface.dataset.serverCatalogue = 'tests';
        library.surface.innerHTML = '<form><input name="q" value=""><button>Search</button></form>';
        library.surface.querySelector('input').value = 'Test - Chorus';
        library.surface.querySelector('button').focus();
        library.init(); await library.ready;
        expect(library.surface.querySelector('input[name="q"]').value).toBe('Test - Chorus');
        library.surface.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        expect(new URLSearchParams(window.location.search).get('q')).toBe('Test - Chorus');
        expect(library.surface.querySelectorAll('.patch-entry')).toHaveLength(1);
    });
    it('keeps server-rendered public links readable until the live catalogue is ready', async () => {
        window.history.replaceState(null, '', '/patches');
        const { cloud, library } = setup(); const firstPage = deferred();
        library.surface.dataset.serverCatalogue = 'public';
        library.surface.innerHTML = `<a href="/patches/${id}">Published rack</a>`;
        cloud.configuration.mockResolvedValue({ enabled: true }); cloud.list.mockReturnValue(firstPage.promise);
        library.init();
        const published = library.surface.querySelector('a');
        expect(published.textContent).toBe('Published rack');
        await library.ready;
        expect(published.isConnected).toBe(true);
        expect(library.surface.getAttribute('aria-busy')).toBe('true');
        firstPage.resolve({ patches: [{ id, name: 'Updated rack', visibility: 'public' }] });
        await vi.waitFor(() => expect(published.isConnected).toBe(false));
        expect(library.surface.querySelector('h3 a').getAttribute('href')).toBe(`/patches/${id}`);
        expect(library.surface.getAttribute('aria-busy')).toBe('false');
    });
    it('matches the saved, private, catalogue and home metadata when navigating the same instrument', async () => {
        const head = document.head.innerHTML;
        try {
            document.head.innerHTML = '<meta name="application-origin" content="https://rack.example"><link rel="canonical" href="https://rack.example/"><meta property="og:title" content="EurorackJS">';
            const { cloud, library } = setup();
            const canonical = () => document.head.querySelector('link[rel="canonical"]')?.href;
            const title = () => document.head.querySelector('meta[property="og:title"]')?.content;
            const record = { source: 'cloud', id, name: 'Saved rack', visibility: 'public', state: state() };
            cloud.get.mockResolvedValue(record);
            await library.open(record);
            expect(canonical()).toBe(`https://rack.example/patches/${id}`);
            expect(title()).toBe('Saved rack · Eurorack');
            library.navigate('public');
            expect(canonical()).toBe('https://rack.example/patches');
            expect(title()).toBe('Public patches · Eurorack');
            library.navigate('rack');
            expect(canonical()).toBe(`https://rack.example/patches/${id}`);
            library.setActive({ ...record, visibility: 'private' });
            expect(canonical()).toBeUndefined();
            expect(title()).toBeUndefined();
            expect(document.head.querySelector('meta[name="robots"]').content).toContain('noindex');
            await library.open({ source: 'local', name: 'Browser rack', state: state() });
            expect(canonical()).toBe('https://rack.example/');
            expect(title()).toBe('EurorackJS');
        } finally { document.head.innerHTML = head; }
    });
    it('keeps public patches loading through configuration, session and first-page requests', async () => {
        const { cloud, library } = setup(); const config = deferred(), session = deferred(), page = deferred();
        cloud.configuration.mockReturnValue(config.promise); cloud.me.mockReturnValue(session.promise); cloud.list.mockReturnValue(page.promise);
        const initialized = library.initializeCloud(); library.show('public');
        const expectLoading = () => {
            expect(library.surface.textContent).toContain('Loading patches…');
            expect(library.surface.textContent).not.toContain('unavailable');
            expect(library.surface.getAttribute('aria-busy')).toBe('true');
        };
        expectLoading(); expect(cloud.list).not.toHaveBeenCalled();
        config.resolve({ enabled: true }); await Promise.resolve(); library.show('public');
        expectLoading(); expect(cloud.list).not.toHaveBeenCalled();
        session.resolve({ user: null }); await initialized;
        expectLoading(); expect(cloud.list).toHaveBeenCalledOnce();
        page.resolve({ patches: [{ id, name: 'Ready' }], nextCursor: 'next-page' });
        await vi.waitFor(() => expect(library.surface.textContent).toContain('Ready'));
        expect(library.surface.getAttribute('aria-busy')).toBe('false');
        expect(library.listPages.public.nextCursor).toBe('next-page');
    });
    it('shows unavailable only after configuration confirms cloud saving is disabled', async () => {
        const { cloud, library } = setup(); const config = deferred(); cloud.configuration.mockReturnValue(config.promise);
        const initialized = library.initializeCloud(); library.show('public');
        expect(library.surface.textContent).toContain('Loading patches…');
        config.resolve({ enabled: false }); await initialized;
        expect(library.surface.textContent).toContain('Public patches are unavailable. Try again later.');
        expect(library.surface.getAttribute('aria-busy')).toBe('false'); expect(cloud.list).not.toHaveBeenCalled();
    });
    it('keeps loading during a transient list retry and then renders its page', async () => {
        vi.useFakeTimers();
        try {
            const { library } = setup(); library.config.enabled = true;
            const fetch = vi.fn().mockResolvedValueOnce({ ok: false, status: 503, json: async () => ({ error: { code: 'service_unavailable' } }) })
                .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ patches: [{ id, name: 'Recovered' }], nextCursor: 'next-page' }) });
            library.cloud = new CloudClient({ fetch }); library.show('public');
            await vi.advanceTimersByTimeAsync(0);
            expect(library.surface.textContent).toContain('Loading patches…');
            expect(library.surface.textContent).not.toContain('Could not load');
            expect(library.surface.getAttribute('aria-busy')).toBe('true'); expect(fetch).toHaveBeenCalledOnce();
            await vi.advanceTimersByTimeAsync(500);
            expect(library.surface.textContent).toContain('Recovered');
            expect(library.surface.getAttribute('aria-busy')).toBe('false');
            expect(library.listPages.public.nextCursor).toBe('next-page'); expect(fetch).toHaveBeenCalledTimes(2);
        } finally { vi.useRealTimers(); }
    });
    it('cancels an obsolete search retry when a new filter starts loading', async () => {
        vi.useFakeTimers();
        try {
            const { library } = setup(); library.config.enabled = true;
            const fetch = vi.fn().mockResolvedValueOnce({ ok: false, status: 503, json: async () => ({ error: {} }) })
                .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ patches: [{ id, name: 'Latest' }] }) });
            library.cloud = new CloudClient({ fetch }); library.query = 'old'; library.show('public');
            await vi.advanceTimersByTimeAsync(0);
            const oldSignal = library.listAbort.signal;
            library.navigateCatalogue({ query: 'new' }); await vi.runAllTimersAsync();
            expect(oldSignal.aborted).toBe(true); expect(fetch).toHaveBeenCalledTimes(2);
            expect(new URL(fetch.mock.calls[1][0], window.location.origin).searchParams.get('q')).toBe('new');
            expect(library.surface.textContent).toContain('Latest'); expect(library.listErrors.public).toBeNull();
            expect(library.surface.getAttribute('aria-busy')).toBe('false');
        } finally { vi.useRealTimers(); }
    });
    it('fetches the initial signed-in catalogue only once', async () => {
        const { cloud, library } = setup(); library.view = 'public';
        cloud.configuration.mockResolvedValue({ enabled: true });
        cloud.me.mockResolvedValue({ user: { id: 'alice', name: 'Alice' } });
        await library.initializeCloud();
        expect(cloud.list).toHaveBeenCalledOnce();
    });
    it('does not recreate stale thumbnail cards while loading another filter', async () => {
        const { cloud, library } = setup(); library.config.enabled = true; library.view = 'public';
        library.publicPatches = [{ id, source: 'cloud', name: 'Old filter', images: { thumbnail: '/old.png' } }];
        const pending = deferred(); cloud.list.mockReturnValue(pending.promise);
        const entry = vi.spyOn(library, 'entry');
        library.show('public');
        expect(entry).not.toHaveBeenCalled();
        expect(document.querySelector('.patch-entry')).toBeNull();
        pending.resolve({ patches: [{ id, name: 'New filter', images: { thumbnail: '/new.png' } }] });
        await vi.waitFor(() => expect(document.querySelector('.patch-entry h3').textContent).toBe('New filter'));
        expect(document.querySelector('.patch-entry img').getAttribute('src')).toBe('/new.png');
    });
    it('reuses a loaded thumbnail after a fresh attribution result confirms the same image and visibility', async () => {
        const { cloud, library } = setup(); library.config.enabled = true; library.view = 'public';
        const record = { id, source: 'cloud', name: 'Existing rack', authorName: 'Before', visibility: 'public', images: { thumbnail: '/rack.png' } };
        library.publicPatches = [record]; library.render();
        const image = document.querySelector('.patch-entry img');
        Object.defineProperties(image, { complete: { value: true }, naturalWidth: { value: 100 } });
        cloud.list.mockResolvedValue({ patches: [{ ...record, authorName: 'After' }] });
        await library.refreshAttribution();
        expect(document.querySelector('.patch-entry img')).toBe(image);
        expect(document.querySelector('.patch-entry').textContent).toContain('By After');
    });
    it.each(['removed', 'replaced', 'private'])('does not reuse a thumbnail when the refreshed patch is %s', async change => {
        const { cloud, library } = setup(); library.config.enabled = true; library.view = 'public';
        const record = { id, source: 'cloud', name: 'Existing rack', visibility: 'public', images: { thumbnail: '/rack.png' } };
        library.publicPatches = [record]; library.render();
        const image = document.querySelector('.patch-entry img');
        Object.defineProperties(image, { complete: { value: true }, naturalWidth: { value: 100 } });
        const patches = change === 'removed' ? [] : [{ ...record, ...(change === 'private' ? { visibility: 'private' } : { images: { thumbnail: '/replacement.png' } }) }];
        cloud.list.mockResolvedValue({ patches });
        await library.refreshAttribution();
        expect(document.querySelector('.patch-entry img')).not.toBe(image);
        expect(image.isConnected).toBe(false);
    });
    it('does not restore a thumbnail when an attribution request outlives its account', async () => {
        const { cloud, library } = setup(); library.config.enabled = true; library.view = 'public';
        const record = { id, source: 'cloud', name: 'Existing rack', visibility: 'public', images: { thumbnail: '/rack.png' } };
        library.publicPatches = [record]; library.render();
        const image = document.querySelector('.patch-entry img');
        Object.defineProperties(image, { complete: { value: true }, naturalWidth: { value: 100 } });
        const pending = deferred(); cloud.list.mockReturnValue(pending.promise);
        const refresh = library.refreshAttribution(); library.accountGeneration++;
        pending.resolve({ patches: [record] }); await refresh;
        expect(image.isConnected).toBe(false);
        expect(document.querySelector('.patch-entry img')).toBeNull();
    });
    it.each([`/patches/${id}`, `/#saved=${id}`, `/patches/${id}?view=rack`])('opens %s and keeps the canonical saved URL', async location => {
        const { cloud, library } = setup(); library.config.enabled = true;
        window.history.replaceState(null, '', location);
        cloud.get.mockResolvedValue({ id, name: 'Saved rack', state: state(), visibility: 'public' });
        expect(await library.loadLocation()).toBe(true);
        expect(cloud.get).toHaveBeenCalledWith(id, undefined);
        expect(library.active.id).toBe(id);
        expect(document.title).toBe('Saved rack · Eurorack');
        expect(window.location.pathname).toBe(`/patches/${id}`);
        expect(window.location.search).toBe(''); expect(window.location.hash).toBe('');
    });
    it('offers saved patch details only for account patches', () => {
        const { library } = setup();
        library.setActive({ source: 'cloud', id, name: 'Saved rack' });
        expect(document.getElementById('savedPatchDetails').hidden).toBe(false);
        library.setActive({ source: 'snapshot', name: 'Snapshot' });
        expect(document.getElementById('savedPatchDetails').hidden).toBe(true);
    });
    it('clears the saved path when opening a local patch', async () => {
        const { library } = setup();
        window.history.replaceState(null, '', `/patches/${id}`);
        expect(await library.open({ source: 'local', id, name: 'Local rack', state: state() })).toBe(true);
        expect(window.location.pathname).toBe('/'); expect(window.location.hash).toBe('');
    });
    it('keeps the active identity and rack when a transactional load fails', async () => {
        const { app, library } = setup(); library.setActive({ source: 'local', key: 'original', name: 'Original' });
        app.loadPatchState.mockRejectedValue(new Error('worklet rejected'));
        await expect(library.replaceState(state(), { source: 'test', name: 'Next' })).rejects.toThrow('worklet rejected');
        expect(library.active.name).toBe('Original'); expect(library.replacing).toBe(false);
        expect(document.title).toBe('Original · Eurorack');
    });
    it('keeps the saved patch identity, name and URL when starting a new rack fails', async () => {
        const { app, library } = setup();
        const original = { source: 'cloud', id, name: 'Original' };
        library.setActive(original);
        library.setLocation(id);
        library.choose = vi.fn(async () => 'discard');
        app.loadPatchState.mockRejectedValue(new Error('worklet rejected'));
        await expect(library.newPatch()).rejects.toThrow('worklet rejected');
        expect(library.active).toBe(original);
        expect(document.getElementById('patchName').value).toBe('Original');
        expect(window.location.pathname).toBe(`/patches/${id}`);
    });
    it('does not apply an old account fetch after the account changes', async () => {
        const { app, cloud, library } = setup(); const pending = deferred(); cloud.get.mockReturnValue(pending.promise);
        const open = library.open({ source: 'cloud', id }); library.accountGeneration++;
        pending.resolve({ id, name: 'Private patch', state: state() });
        expect(await open).toBe(false); expect(app.loadPatchState).not.toHaveBeenCalled();
    });
    it('rechecks edits made during a fetch and honours Cancel', async () => {
        const { app, cloud, library, edit } = setup(); const pending = deferred(); cloud.get.mockReturnValue(pending.promise); library.choose = vi.fn(async () => 'cancel');
        const open = library.open({ source: 'cloud', id }); edit({ ...state(), midiMappings: { note: { moduleId: 'changed' } } });
        pending.resolve({ id, name: 'Fetched', state: state() });
        expect(await open).toBe(false); expect(library.choose).toHaveBeenCalled(); expect(app.loadPatchState).not.toHaveBeenCalled(); expect(library.isDirty()).toBe(true);
    });
    it('ignores an earlier fetch when a newer rack replacement succeeds', async () => {
        const { app, cloud, library } = setup(); const pending = deferred(); cloud.get.mockReturnValue(pending.promise);
        const open = library.open({ source: 'cloud', id }); await library.replaceState(state(), { source: 'test', name: 'Latest' });
        pending.resolve({ id, name: 'Stale', state: state() });
        expect(await open).toBe(false); expect(library.active.name).toBe('Latest'); expect(app.loadPatchState).toHaveBeenCalledTimes(1);
    });
    it('keeps catalogue navigation when an in-flight rack load finishes', async () => {
        const { app, cloud, library } = setup(); const pending = deferred();
        cloud.get.mockResolvedValue({ id, name: 'Loaded rack', state: state() });
        app.loadPatchState.mockReturnValue(pending.promise);
        const open = library.open({ source: 'cloud', id });
        await vi.waitFor(() => expect(app.loadPatchState).toHaveBeenCalled());
        library.navigate('public'); pending.resolve();
        expect(await open).toBe(true);
        expect(library.view).toBe('public'); expect(window.location.pathname).toBe('/patches');
        expect(document.title).toBe('Public patches · Eurorack');
        library.navigate('rack');
        expect(window.location.pathname).toBe(`/patches/${id}`);
        expect(document.title).toBe('Loaded rack · Eurorack');
    });
    it('saves an edited cloud fork privately and keeps newer rack edits dirty', async () => {
        const { cloud, library, edit } = setup(); library.config = { enabled: true, imagesEnabled: false }; library.user = { id: 'me', name: 'Maker' };
        const source = { source: 'cloud', id, name: 'Original', state: state(), visibility: 'public', revision: 3, canEdit: false };
        library.setActive(source); const pending = deferred(); cloud.copy.mockReturnValue(pending.promise);
        const saved = library.openSave({ copy: true }); await vi.waitFor(() => expect(document.querySelector('dialog')).not.toBeNull());
        const form = document.querySelector('dialog form'); expect(form.elements.visibility.value).toBe('private'); expect(form.elements.visibility.disabled).toBe(true);
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await vi.waitFor(() => expect(cloud.copy).toHaveBeenCalled());
        edit({ ...state(), midiMappings: { changed: {} } });
        pending.resolve({ id: '01K00000000000000000000001', name: 'Original (copy)', state: state(), visibility: 'private', revision: 1, canEdit: true });
        expect(await saved).toBe(true); expect(cloud.copy.mock.calls[0][1]).toMatchObject({ visibility: 'private', expectedRevision: 3, requestId: id });
        expect(library.active.id).not.toBe(id); expect(library.isDirty()).toBe(true);
        expect(document.title).toBe('Original (copy) · Eurorack');
        expect(window.location.pathname).toBe(`/patches/${library.active.id}`); expect(window.location.hash).toBe('');
    });
    it('reuses the same request ID and payload on a failed create retry', async () => {
        const { cloud, library } = setup(); library.user = { id: 'me', name: 'Maker' }; library.config = { enabled: true };
        cloud.create.mockRejectedValueOnce(new Error('Network interrupted')).mockResolvedValue({ id, name: 'My rack', state: state(), visibility: 'private', canEdit: true });
        const saved = library.openSave({ destination: 'cloud' }); await vi.waitFor(() => expect(document.querySelector('dialog')).not.toBeNull());
        const form = document.querySelector('dialog form'); form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await vi.waitFor(() => expect(document.querySelector('[role="alert"]').textContent).toBe('Network interrupted'));
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); expect(await saved).toBe(true);
        expect(cloud.create.mock.calls[0][0]).toEqual(cloud.create.mock.calls[1][0]);
        expect(window.location.pathname).toBe(`/patches/${id}`); expect(window.location.hash).toBe('');
    });
    it('marks a copied test patch and requires a later content Save before publication', async () => {
        const { cloud, library } = setup(); library.config.enabled = true; library.user = { id: 'me', name: 'Maker' };
        library.setActive({ source: 'test', name: 'Test rack', state: state() });
        cloud.create.mockResolvedValue({ id, name: 'Test rack (copy)', state: state(), visibility: 'private', canEdit: true, previewId: id, requiresSaveBeforePublish: true });
        const saved = library.openSave({ copy: true, destination: 'cloud' }); await vi.waitFor(() => expect(document.querySelector('dialog')).not.toBeNull());
        document.querySelector('dialog form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        expect(await saved).toBe(true); expect(cloud.create.mock.calls[0][0]).toMatchObject({ copy: true, visibility: 'private' });
        const openSave = vi.spyOn(library, 'openSave').mockResolvedValue(true);
        await library.toggleVisibility(library.active);
        expect(openSave).toHaveBeenCalledWith({ record: library.active, fromEditor: false, destination: 'cloud', publish: true });
    });
    it('restores unsaved rack content from an OAuth draft without cloud access', async () => {
        const { app, library } = setup(); const draft = { ...state(), midiMappings: { retained: {} } }; library.ready = Promise.resolve();
        sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ state: draft, name: 'Draft', baseline: JSON.stringify(state()), createdAt: Date.now() }));
        expect(await library.restoreDraft()).toBe(true); expect(app.loadPatchState).toHaveBeenCalledWith(draft, { managed: true }); expect(library.isDirty()).toBe(true); expect(sessionStorage.getItem(DRAFT_KEY)).toBeNull();
        expect(document.title).toBe('Draft · Eurorack');
    });
    it('loads the private saved target after signing in from an untouched empty rack', async () => {
        const { app, cloud, library } = setup(); library.config.enabled = true;
        window.history.replaceState(null, '', `/patches/${id}`);
        sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ state: state(), name: 'Untitled', active: null, baseline: JSON.stringify(state()), createdAt: Date.now() }));
        expect(await library.restoreDraft()).toBe(false);
        expect(app.loadPatchState).not.toHaveBeenCalled();
        expect(sessionStorage.getItem(DRAFT_KEY)).toBeNull();
        cloud.get.mockResolvedValue({ id, name: 'Private saved rack', state: state(), visibility: 'private', canEdit: true });
        expect(await library.loadLocation()).toBe(true);
        expect(library.active.id).toBe(id);
    });
    it.each([`/patches/${id}`, `/#saved=${id}`])('keeps an unrelated sign-in draft when opening %s', async location => {
        const { app, cloud, library } = setup();
        const otherId = '01K00000000000000000000001';
        const edits = { ...state(), midiMappings: { retained: {} } };
        const draft = JSON.stringify({ state: edits, baseline: JSON.stringify(state()), name: 'Unfinished',
            active: { source: 'cloud', id: otherId }, createdAt: Date.now() });
        sessionStorage.setItem(DRAFT_KEY, draft);
        window.history.replaceState(null, '', location);
        library.ready = Promise.resolve(); library.config.enabled = true;
        cloud.get.mockResolvedValue({ id, name: 'Requested rack', state: state(), visibility: 'public' });
        expect(await library.restoreDraft()).toBe(false);
        expect(app.loadPatchState).not.toHaveBeenCalled();
        expect(await library.loadLocation()).toBe(true);
        expect(cloud.get.mock.calls.map(([patchId]) => patchId)).toEqual([id]);
        expect(library.active.id).toBe(id);
        expect(sessionStorage.getItem(DRAFT_KEY)).toBe(draft);

        window.history.replaceState(null, '', `/patches/${otherId}`);
        cloud.get.mockResolvedValue({ id: otherId, name: 'Unfinished', state: state() });
        expect(await library.restoreDraft()).toBe(true);
        await vi.waitFor(() => expect(library.active?.id).toBe(otherId));
        expect(app.host.serializePatch()).toEqual(edits);
        expect(library.isDirty()).toBe(true);
        expect(sessionStorage.getItem(DRAFT_KEY)).toBeNull();
    });
    it('keeps the sign-in intent for its original saved URL while authentication is pending', async () => {
        const { cloud, library } = setup();
        const otherId = '01K00000000000000000000001';
        window.history.replaceState(null, '', `/patches/${id}`);
        const intent = { action: 'like', id };
        library.storeSignInDraft(intent);
        const original = sessionStorage.getItem(DRAFT_KEY);
        window.history.replaceState(null, '', `/patches/${otherId}`);
        expect(await library.restoreDraft()).toBe(false);
        expect(sessionStorage.getItem(DRAFT_KEY)).toBe(original);
        window.history.replaceState(null, '', `/patches/${id}`);
        library.ready = Promise.resolve(); library.config.enabled = true; library.user = { id: 'me' };
        cloud.get.mockResolvedValue({ id, name: 'Requested rack', state: state(), visibility: 'private' });
        library.resumeSignInIntent = vi.fn();
        expect(await library.restoreDraft()).toBe(true);
        expect(library.active.id).toBe(id);
        expect(library.resumeSignInIntent).toHaveBeenCalledWith(intent);
    });
    it('does not reattach a recovered cloud identity after another patch opens', async () => {
        const { cloud, library } = setup(); library.ready = Promise.resolve(); const pending = deferred(); cloud.get.mockReturnValue(pending.promise);
        sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ state: state(), name: 'Recovered', active: { source: 'cloud', id, name: 'Recovered' }, baseline: JSON.stringify(state()), createdAt: Date.now() }));
        await library.restoreDraft(); await vi.waitFor(() => expect(cloud.get).toHaveBeenCalled());
        await library.replaceState(state(), { source: 'test', name: 'New rack' });
        pending.resolve({ id, name: 'Recovered', state: state() }); await Promise.resolve(); await Promise.resolve();
        expect(library.active.name).toBe('New rack');
    });
    it('reuses the direct-link read for a matching dirty draft without replacing edits', async () => {
        const { app, library } = setup();
        window.history.replaceState(null, '', `/patches/${id}`);
        library.surface.dataset.serverPatch = id;
        const edited = { ...state(), midiMappings: { retained: {} } };
        sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ state: edited, baseline: JSON.stringify(state()),
            name: 'Local edits', active: { source: 'cloud', id }, createdAt: Date.now() }));
        const record = { id, name: 'Saved rack', canEdit: true, visibility: 'private', state: state() };
        const fetch = vi.fn(async () => ({ ok: true, json: async () => record }));
        library.cloud = new CloudClient({ fetch });
        library.cloud.preloadPatch(window.location);
        const session = deferred();
        library.ready = session.promise;
        expect(await library.restoreDraft()).toBe(true);
        expect(app.host.serializePatch()).toEqual(edited);
        expect(library.active).toBe(null);
        session.resolve();
        await vi.waitFor(() => expect(library.active?.id).toBe(id));
        expect(fetch).toHaveBeenCalledOnce();
        expect(app.host.serializePatch()).toEqual(edited);
        expect(library.isDirty()).toBe(true);
    });
    it('keeps the latest public search when responses arrive out of order', async () => {
        const { cloud, library } = setup(); library.config.enabled = true; const old = deferred(), latest = deferred();
        cloud.list = vi.fn().mockReturnValueOnce(old.promise).mockReturnValueOnce(latest.promise);
        library.query = 'old'; const first = library.fetchList(true); library.query = 'new'; const second = library.fetchList(true);
        latest.resolve({ patches: [{ id, name: 'New' }], nextCursor: null }); await second;
        old.resolve({ patches: [{ id, name: 'Old' }], nextCursor: null }); await first;
        expect(library.publicPatches[0].name).toBe('New');
    });
    it('reads catalogue filters from the URL and clears page cursors when filters change', () => {
        const { library } = setup();
        window.history.replaceState(null, '', '/patches?q=drum&sort=popular&period=week&cursor=next-page');
        library.applyCatalogueLocation();
        expect(library.catalogueState()).toMatchObject({ view: 'public', query: 'drum', sort: 'popular', period: 'week', cursor: 'next-page' });
        expect(document.querySelector('[name="q"]').value).toBe('drum');
        expect(document.querySelector('[name="period"]').value).toBe('week');
        library.navigateCatalogue({ period: 'month' });
        expect(new URLSearchParams(window.location.search).get('period')).toBe('month');
        expect(new URLSearchParams(window.location.search).has('cursor')).toBe(false);
        library.navigateCatalogue({ sort: 'newest' });
        expect(window.location.search).toBe('?q=drum');
        expect(document.querySelector('[name="period"]')).toBeNull();
    });
    it('replaces a result page and sends its search, sort, period and cursor to the server', async () => {
        const { cloud, library } = setup(); library.config.enabled = true;
        library.query = 'drum'; library.sort = 'popular'; library.period = 'day'; library.cursor = 'next-page';
        library.publicPatches = [{ id, name: 'Old page' }];
        cloud.list = vi.fn().mockResolvedValue({ patches: [{ id, name: 'New page' }], nextCursor: 'page-three', previousCursor: 'page-one' });
        await library.fetchList(true);
        expect(cloud.list).toHaveBeenCalledWith({ publicOnly: true, query: 'drum', sort: 'popular', period: 'day', cursor: 'next-page' }, { signal: expect.any(AbortSignal) });
        expect(library.publicPatches.map(patch => patch.name)).toEqual(['New page']);
        expect(library.listPages.public).toEqual({ nextCursor: 'page-three', previousCursor: 'page-one' });
    });
    it('keeps later results when an obsolete page request fails', async () => {
        const { cloud, library } = setup(); library.config.enabled = true;
        let fail; const old = new Promise((resolve, reject) => { fail = reject; });
        cloud.list = vi.fn().mockReturnValueOnce(old).mockResolvedValueOnce({ patches: [{ id, name: 'Latest page' }], nextCursor: null, previousCursor: null });
        const first = library.fetchList(true, 'old-page');
        await library.fetchList(true, 'new-page'); fail(new Error('Old request failed')); await first;
        expect(library.publicPatches[0].name).toBe('Latest page');
        expect(library.listErrors.public).toBeNull(); expect(library.listLoading.public).toBe(false);
    });
    it('fills only missing images on the loaded page and preserves the gallery while waiting', async () => {
        const { cloud, library, app } = setup();
        library.view = 'public'; library.config = { enabled: true, imagesEnabled: true }; app.themeMode = 'dark';
        const pending = deferred();
        const ready = { thumbnail: '/light', dark: { thumbnail: '/dark' } };
        const rows = [
            { id, name: 'Ready', images: ready, revision: 1 },
            { id: '01K00000000000000000000001', name: 'Legacy', images: { thumbnail: '/original' }, revision: 2 },
            { id: '01K00000000000000000000002', name: 'Missing', images: null, revision: 3 },
            { id: '01K00000000000000000000003', name: 'Unchecked', images: { thumbnail: '/light', dark: { thumbnail: '/blank' } }, needsPreviewCheck: true, revision: 3 }
        ];
        cloud.list.mockResolvedValue({ patches: rows });
        cloud.ensurePreviews = vi.fn().mockReturnValueOnce(pending.promise).mockResolvedValue({ revision: 3, images: ready, previewId: id });
        await library.fetchList(true);
        expect(cloud.ensurePreviews.mock.calls.map(([patchId]) => patchId)).toEqual([rows[1].id]);
        const search = library.surface.querySelector('input[type=search]'); search.focus();
        const image = library.surface.querySelector('[data-patch-name="Legacy"] img');
        expect(image.getAttribute('src')).toBe('/original');
        pending.resolve({ revision: 2, images: ready, previewId: id });
        await vi.waitFor(() => expect(library.surface.querySelector('[data-patch-name="Missing"] img')?.getAttribute('src')).toBe('/dark'));
        expect(image.getAttribute('src')).toBe('/dark');
        expect(document.activeElement).toBe(search);
        expect(cloud.ensurePreviews.mock.calls.map(([patchId]) => patchId)).toEqual([rows[1].id, rows[2].id, rows[3].id]);
        expect(library.surface.querySelector('[data-patch-name="Unchecked"] img').getAttribute('src')).toBe('/dark');
        expect(cloud.list).toHaveBeenCalledTimes(1);
    });
    it('retries a failed dark thumbnail and falls back to the saved light image', async () => {
        vi.useFakeTimers();
        try {
            const { cloud, library, app } = setup();
            library.view = 'public'; library.config.enabled = true; app.themeMode = 'dark';
            cloud.list.mockResolvedValue({ patches: [{ id, name: 'Rack', images: { thumbnail: '/light', dark: { thumbnail: '/dark' } } }] });
            await library.fetchList(true);
            const img = library.surface.querySelector('.patch-entry img');
            const frame = img.parentNode;
            for (const next of ['/dark', '/light']) {
                img.dispatchEvent(new Event('error'));
                await vi.advanceTimersByTimeAsync(750);
                expect(img.getAttribute('src')).toBe(next);
            }
            img.dispatchEvent(new Event('error'));
            expect(frame.textContent).toBe('Preview unavailable');
        } finally { vi.useRealTimers(); }
    });
    it('searches account pages without sending public ranking filters', async () => {
        const { cloud, library } = setup(); library.config.enabled = true; library.user = { id: 'me' };
        library.query = 'bass'; library.cursor = 'account-page';
        cloud.list = vi.fn().mockResolvedValue({ patches: [], nextCursor: null, previousCursor: null });
        await library.fetchList(false);
        expect(cloud.list).toHaveBeenCalledWith({ publicOnly: false, query: 'bass', cursor: 'account-page' }, { signal: expect.any(AbortSignal) });
    });
    it('never uploads a private snapshot to an account that changed during capture', async () => {
        const { cloud, library } = setup(); library.config = { enabled: true, imagesEnabled: true }; library.user = { id: 'account-a', name: 'A' };
        const pending = deferred(); const capture = vi.fn(() => pending.promise); library.previewLoader = async () => ({ capturePatchPreview: capture });
        void library.openSave({ destination: 'cloud' }); await vi.waitFor(() => expect(document.querySelector('dialog')).not.toBeNull());
        const form = document.querySelector('dialog form'); form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await vi.waitFor(() => expect(capture).toHaveBeenCalled()); library.accountGeneration++; library.user = { id: 'account-b', name: 'B' };
        pending.resolve(new Blob(['image'], { type: 'image/png' }));
        await vi.waitFor(() => expect(document.querySelector('[role="alert"]').textContent).toContain('account changed'));
        expect(cloud.uploadPreview).not.toHaveBeenCalled(); expect(cloud.create).not.toHaveBeenCalled();
    });
    it.each(['private', 'public'])('rejects custom modules before capture or %s account saving, while preserving a local save', async visibility => {
        const { cloud, library, edit, app } = setup(); library.config = { enabled: true, imagesEnabled: true }; library.user = { id: 'me', name: 'Maker' };
        const custom = { ...state(), plugins: { core: 1, custom: 1 }, modules: [{ id: 'test', type: 'custom-osc', row: 1, index: 0 }] };
        edit(custom); library.previewLoader = vi.fn();
        const saved = library.openSave({ destination: 'cloud', publish: visibility === 'public' });
        await vi.waitFor(() => expect(document.querySelector('dialog')).not.toBeNull());
        const form = document.querySelector('dialog form');
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await vi.waitFor(() => expect(document.querySelector('[role="alert"]').textContent).toContain('Only built-in modules'));
        expect(library.previewLoader).not.toHaveBeenCalled(); expect(cloud.uploadPreview).not.toHaveBeenCalled();
        expect(cloud.create).not.toHaveBeenCalled(); expect(cloud.update).not.toHaveBeenCalled(); expect(cloud.copy).not.toHaveBeenCalled();
        expect(document.querySelector('[data-preview-fallback]')).toBeNull();
        expect(app.host.serializePatch()).toEqual(custom);
        form.elements.destination.value = 'local'; form.elements.destination.dispatchEvent(new Event('change'));
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        expect(await saved).toBe(true); expect(library.local.list()[0].state).toEqual(custom);
        expect(cloud.create).not.toHaveBeenCalled();
    });
    it('offers an explicit private save when preview capture fails', async () => {
        const { cloud, library } = setup(); library.config = { enabled: true, imagesEnabled: true }; library.user = { id: 'me', name: 'Maker' };
        library.previewLoader = async () => ({ capturePatchPreview: async () => { throw new Error('Preview failed'); } });
        cloud.create.mockResolvedValue({ id, name: 'My rack', state: state(), visibility: 'private', canEdit: true });
        const saved = library.openSave({ destination: 'cloud' }); await vi.waitFor(() => expect(document.querySelector('dialog')).not.toBeNull());
        document.querySelector('dialog form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await vi.waitFor(() => expect(document.querySelector('[data-preview-fallback]')).not.toBeNull());
        expect(cloud.create).not.toHaveBeenCalled(); document.querySelector('[data-preview-fallback]').click();
        expect(await saved).toBe(true); expect(cloud.create.mock.calls[0][0]).toMatchObject({ visibility: 'private' }); expect(cloud.create.mock.calls[0][0]).not.toHaveProperty('previewId');
    });
    it.each(['private', 'public'])('recovers a preview timeout on a %s save without publishing an imageless patch', async visibility => {
        const { cloud, library } = setup();
        library.config = { enabled: true, imagesEnabled: true }; library.user = { id: 'me', name: 'Maker' };
        const capture = vi.fn().mockRejectedValue(Object.assign(new Error('Patch preview timed out'), { code: 'preview-timeout' }));
        library.previewLoader = async () => ({ capturePatchPreview: capture });
        cloud.create.mockResolvedValue({ id, name: 'My rack', state: state(), visibility: 'private', canEdit: true });
        const saved = library.openSave({ destination: 'cloud', publish: visibility === 'public' });
        const form = document.querySelector('dialog form');
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        if (visibility === 'public') {
            await vi.waitFor(() => expect(form.querySelector('[data-preview-fallback]')).not.toBeNull());
            expect(cloud.create).not.toHaveBeenCalled();
            expect(form.elements.visibility.value).toBe('public');
            form.querySelector('[data-preview-fallback]').click();
        }
        expect(await saved).toBe(true);
        expect(capture).toHaveBeenCalledTimes(1);
        expect(cloud.create).toHaveBeenCalledTimes(1);
        expect(cloud.create.mock.calls[0][0]).toMatchObject({ visibility: 'private', state: state() });
        expect(cloud.create.mock.calls[0][0]).not.toHaveProperty('previewId');
    });
    it('refreshes the source revision for conflict copies without replacing captured edits', async () => {
        const { cloud, library } = setup(); library.user = { id: 'me', name: 'Maker' }; library.config.enabled = true;
        const source = { source: 'cloud', id, revision: 2, canEdit: true, name: 'Source', visibility: 'private', state: state() }; library.setActive(source);
        cloud.update.mockRejectedValue(Object.assign(new Error('Newer revision'), { status: 409 })); cloud.get.mockResolvedValue({ ...source, revision: 5 });
        cloud.copy.mockResolvedValue({ ...source, id: '01K00000000000000000000001', revision: 1, visibility: 'private' });
        const original = library.openSave(); await vi.waitFor(() => expect(document.querySelector('dialog')).not.toBeNull());
        document.querySelector('dialog form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await vi.waitFor(() => expect(document.querySelector('[data-conflict]')).not.toBeNull());
        [...document.querySelectorAll('button')].find(button => button.textContent === 'Save a copy').click(); await original;
        await vi.waitFor(() => expect(document.querySelector('dialog h2').textContent).toBe('Save a copy'));
        document.querySelector('dialog form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await vi.waitFor(() => expect(cloud.copy).toHaveBeenCalled());
        expect(cloud.copy.mock.calls[0][1]).toMatchObject({ expectedRevision: 5, state: state(), visibility: 'private' });
    });
});

describe('public profile editing', () => {
    it('opens profile settings beside the separate sign-out navigation action', async () => {
        const { cloud, library } = setup(); library.user = { id: 'me', name: 'Maker' };
        library.init(); await library.ready;
        const account = document.getElementById('patchAccount');
        const profile = document.getElementById('patchProfile');
        expect(account.textContent).toBe('Sign out'); expect(profile.hidden).toBe(false);
        expect(profile.nextElementSibling).toBe(account); profile.click();
        expect(document.querySelector('dialog h2').textContent).toBe('My profile');
        expect(document.querySelector('dialog input').value).toBe('Maker');
        expect([...document.querySelectorAll('dialog button')].some(button => button.textContent === 'Sign out')).toBe(false);
        [...document.querySelectorAll('dialog button')].find(button => button.textContent === 'Cancel').click(); account.click();
        await vi.waitFor(() => expect(cloud.signOut).toHaveBeenCalledOnce());
        await vi.waitFor(() => expect(document.querySelector('dialog')).toBeNull());
        expect(library.user).toBeNull(); expect(account.textContent).toBe('Sign in'); expect(profile.hidden).toBe(true);
    });
    it('hides the profile action when signed out', () => {
        const { library } = setup(); library.updateAccount();
        expect(document.getElementById('patchProfile').hidden).toBe(true);
        expect(document.getElementById('patchAccount').textContent).toBe('Sign in');
    });
    it('renames globally without replacing dirty editor state, revision or catalogue URL', async () => {
        const { app, cloud, library, edit } = setup(); library.user = { id: 'me', name: 'Old name' }; library.config.enabled = true;
        const active = { id, source: 'cloud', name: 'Saved rack', authorName: 'Old name', revision: 2, state: state(), provenance: { originalCreatorName: 'Old name' } };
        library.setActive(active); edit({ ...state(), midiMappings: { unsaved: {} } });
        window.history.replaceState(null, '', '/patches?q=New&sort=popular&period=month&cursor=page-two');
        library.view = 'public'; library.query = 'New'; library.sort = 'popular'; library.period = 'month'; library.cursor = 'page-two';
        const url = window.location.href, baseline = library.baseline, dirtyState = app.host.serializePatch();
        cloud.updateProfile.mockResolvedValue({ user: { id: 'me', name: 'New name' } });
        cloud.get.mockResolvedValue({ ...active, authorName: 'New name', revision: 3, provenance: { originalCreatorName: 'New name' } });
        cloud.list.mockResolvedValue({ patches: [{ ...active, authorName: 'New name' }], previousCursor: 'page-one', nextCursor: null });
        const opened = library.openProfile(); document.querySelector('dialog input').value = '  New name  ';
        document.querySelector('dialog form').dispatchEvent(new Event('submit', { cancelable: true }));
        expect(await opened).toBe(true);
        expect(cloud.updateProfile).toHaveBeenCalledWith('New name');
        expect(library.user.name).toBe('New name'); expect(library.active.authorName).toBe('New name');
        expect(library.active.provenance.originalCreatorName).toBe('New name'); expect(library.active.revision).toBe(2);
        expect(library.publicPatches[0].authorName).toBe('New name');
        expect(cloud.list).toHaveBeenCalledWith({ publicOnly: true, query: 'New', sort: 'popular', period: 'month', cursor: 'page-two' }, { signal: expect.any(AbortSignal) });
        expect(app.host.serializePatch()).toEqual(dirtyState); expect(library.baseline).toBe(baseline); expect(library.isDirty()).toBe(true);
        expect(app.loadPatchState).not.toHaveBeenCalled(); expect(window.location.href).toBe(url);
        expect(document.getElementById('patchNotice').textContent).toContain('Profile updated.');
    });
    it.each(['   ', 'person@example.com', 'Name\nOther', 'Name\u2028Other', 'Name\u2029Other', 'x'.repeat(81)])('rejects invalid public name %j before saving', async value => {
        const { cloud, library } = setup(); library.user = { id: 'me', name: 'Maker' };
        const opened = library.openProfile(); const input = document.querySelector('dialog input');
        // Text inputs strip newlines; control characters that remain are also rejected.
        input.value = value.replace('\n', '\u0001');
        document.querySelector('dialog form').dispatchEvent(new Event('submit', { cancelable: true }));
        expect(cloud.updateProfile).not.toHaveBeenCalled(); expect(document.querySelector('dialog [role="alert"]').hidden).toBe(false);
        [...document.querySelectorAll('dialog button')].find(button => button.textContent === 'Cancel').click(); expect(await opened).toBe(false);
    });
    it('keeps failed edits available for retry and prevents concurrent submits', async () => {
        const { cloud, library } = setup(); library.user = { id: 'me', name: 'Maker' };
        const pending = deferred(); cloud.updateProfile.mockReturnValueOnce(pending.promise).mockResolvedValueOnce({ user: { id: 'me', name: 'Changed' } });
        const opened = library.openProfile(); const form = document.querySelector('dialog form'); form.elements.name.value = 'Changed';
        form.dispatchEvent(new Event('submit', { cancelable: true })); form.dispatchEvent(new Event('submit', { cancelable: true }));
        expect(cloud.updateProfile).toHaveBeenCalledOnce(); expect(form.elements.name.disabled).toBe(true);
        pending.resolve(Promise.reject(new Error('Try again later.')));
        await vi.waitFor(() => expect(document.querySelector('dialog [role="alert"]').textContent).toBe('Try again later.'));
        expect(form.elements.name.value).toBe('Changed'); expect(form.elements.name.disabled).toBe(false);
        form.dispatchEvent(new Event('submit', { cancelable: true })); expect(await opened).toBe(true);
        expect(cloud.updateProfile).toHaveBeenCalledTimes(2);
    });
    it('does not apply a profile save after the account changes', async () => {
        const { cloud, library } = setup(); library.user = { id: 'alice', name: 'Alice' };
        const pending = deferred(); cloud.updateProfile.mockReturnValue(pending.promise);
        const opened = library.openProfile(); document.querySelector('dialog input').value = 'Alice renamed';
        document.querySelector('dialog form').dispatchEvent(new Event('submit', { cancelable: true }));
        library.accountGeneration++; library.user = { id: 'bob', name: 'Bob' };
        pending.resolve({ user: { id: 'alice', name: 'Alice renamed' } });
        expect(await opened).toBe(false); expect(library.user).toEqual({ id: 'bob', name: 'Bob' }); expect(cloud.get).not.toHaveBeenCalled();
        expect(document.querySelector('dialog')).toBeNull();
    });
    it('ignores an older session response after a successful profile save', async () => {
        const { cloud, library } = setup(); library.user = { id: 'me', name: 'Old name' };
        const pending = deferred(); cloud.me.mockReturnValue(pending.promise);
        const refreshing = library.refreshSession();
        cloud.updateProfile.mockResolvedValue({ user: { id: 'me', name: 'New name' } });
        const opened = library.openProfile(); document.querySelector('dialog input').value = 'New name';
        document.querySelector('dialog form').dispatchEvent(new Event('submit', { cancelable: true })); await opened;
        pending.resolve({ user: { id: 'me', name: 'Old name' } }); await refreshing;
        expect(library.user.name).toBe('New name'); expect(document.getElementById('patchAccount').title).toBe('Signed in as New name');
    });
    it('refreshes attribution when the same account was renamed in another tab', async () => {
        const { cloud, library } = setup(); library.user = { id: 'me', name: 'Before' };
        library.setActive({ id, source: 'cloud', name: 'Existing patch', authorName: 'Before', revision: 2 });
        cloud.me.mockResolvedValue({ user: { id: 'me', name: 'After' } });
        cloud.get.mockResolvedValue({ id, authorName: 'After', provenance: { originalCreatorName: 'After' } });
        await library.refreshSession();
        expect(library.user.name).toBe('After'); expect(library.active.authorName).toBe('After'); expect(library.active.revision).toBe(2);
        expect(library.accountGeneration).toBe(0);
    });
    it('uses the account name in save dialogs and sends no per-patch name override', async () => {
        const { cloud, library } = setup(); library.user = { id: 'me', name: 'Public maker' }; library.config.enabled = true;
        cloud.create.mockResolvedValue({ id, name: 'My rack', state: state(), visibility: 'private', canEdit: true, authorName: 'Public maker' });
        const saved = library.openSave({ destination: 'cloud' });
        expect(document.querySelector('dialog [aria-label="Public name"]')).toBeNull();
        expect(document.querySelector('dialog [data-profile-name]').textContent).toBe('By Public maker');
        document.querySelector('dialog form').dispatchEvent(new Event('submit', { cancelable: true }));
        expect(await saved).toBe(true); expect(cloud.create.mock.calls[0][0]).not.toHaveProperty('authorName');
    });

    it('requires explicit user approval for agent account saves, supports editing, cancel, abort, sign-out and 409 copy recovery', async () => {
        const { cloud, library } = setup();
        library.config.enabled = true;
        library.user = { id: 'me', name: 'Alice' };

        // Cancel leaves cloud untouched
        const phases = [];
        const cancelled = library.requestAccountSave({
            initialFields: { name: 'Agent proposal', description: 'Notes', visibility: 'public' },
            onPhase: phase => phases.push(phase)
        });
        await vi.waitFor(() => expect(document.querySelector('dialog[data-agent-save-dialog]')).not.toBeNull());
        const dialog = document.querySelector('dialog[data-agent-save-dialog]');
        expect(dialog.querySelector('h2').textContent).toBe('Allow agent to save patch?');
        expect(dialog.querySelector('[data-agent-save-note]').textContent).toContain('0 modules, 0 cables');
        expect(dialog.querySelector('select[name="destination"]').value).toBe('cloud');
        expect(dialog.querySelector('select[name="destination"]').disabled).toBe(true);
        expect(dialog.querySelector('button[type="submit"]').textContent).toBe('Save and publish');
        dialog.querySelector('select[name="visibility"]').value = 'private';
        dialog.querySelector('select[name="visibility"]').dispatchEvent(new Event('change'));
        expect(dialog.querySelector('button[type="submit"]').textContent).toBe('Save to account');
        dialog.querySelector('button[type="button"]').click();
        expect(await cancelled).toEqual({ saved: false, reason: 'cancelled' });
        expect(cloud.create).not.toHaveBeenCalled();
        expect(phases).toEqual(['confirming']);

        // AbortSignal closes open agent save dialog cleanly
        const abort = new AbortController();
        const aborted = library.requestAccountSave({ signal: abort.signal });
        await vi.waitFor(() => expect(document.querySelector('dialog[data-agent-save-dialog]')).not.toBeNull());
        abort.abort();
        expect(await aborted).toEqual({ saved: false, reason: 'aborted' });
        expect(document.querySelector('dialog[data-agent-save-dialog]')).toBeNull();

        // Sign-out closes open agent save dialog with account-changed
        const signedOutSave = library.requestAccountSave({});
        await vi.waitFor(() => expect(document.querySelector('dialog[data-agent-save-dialog]')).not.toBeNull());
        await library.signOut();
        expect(await signedOutSave).toMatchObject({ saved: false, reason: 'account-changed' });
        expect(document.querySelector('dialog[data-agent-save-dialog]')).toBeNull();

        // Approve update and recover from 409 inside the same dialog as a private copy
        library.user = { id: 'me', name: 'Alice' };
        library.setActive({ id, source: 'cloud', name: 'Existing patch', description: 'Old', visibility: 'public', revision: 2, canEdit: true, state: state() });
        cloud.update.mockRejectedValueOnce(Object.assign(new Error('A newer version exists.'), { status: 409 }));
        cloud.get.mockResolvedValueOnce({ id, name: 'Existing patch', revision: 3, visibility: 'public', canEdit: true, state: state() });
        const copiedId = '01K00000000000000000000009';
        cloud.copy.mockResolvedValueOnce({ id: copiedId, name: 'Existing patch', description: 'Updated notes', visibility: 'private', revision: 1, canEdit: true, requiresSaveBeforePublish: true, state: state() });
        const updating = library.requestAccountSave({ initialFields: { description: 'Updated notes' } });
        await vi.waitFor(() => expect(document.querySelector('dialog[data-agent-save-dialog]')).not.toBeNull());
        const updateDialog = document.querySelector('dialog[data-agent-save-dialog]');
        expect(updateDialog.querySelector('h2').textContent).toBe('Allow agent to update patch?');
        expect(updateDialog.querySelector('button[type="submit"]').textContent).toBe('Update and publish');
        updateDialog.querySelector('form').requestSubmit();
        await vi.waitFor(() => expect(updateDialog.querySelector('[data-conflict] button')).not.toBeNull());
        updateDialog.querySelector('[data-conflict] button').click();
        await vi.waitFor(() => expect(updateDialog.querySelector('h2').textContent).toBe('Allow agent to save a copy?'));
        expect(updateDialog.querySelector('select[name="visibility"]').disabled).toBe(true);
        expect(updateDialog.querySelector('select[name="visibility"]').value).toBe('private');
        updateDialog.querySelector('form').requestSubmit();
        expect(await updating).toMatchObject({
            saved: true,
            action: 'copied',
            record: { id: copiedId, visibility: 'private', requiresSaveBeforePublish: true }
        });
        expect(cloud.copy).toHaveBeenCalledWith(id, expect.objectContaining({ expectedRevision: 3, visibility: 'private', copy: true }));
    });

    it('lets the user start and stop audio inside the agent save modal and cleans up host listeners on close', async () => {
        const { app, library } = setup();
        library.config.enabled = true;
        library.user = { id: 'me', name: 'Alice' };
        const listeners = new Set();
        app.host.engine = null;
        app.host.subscribe = listener => { listeners.add(listener); return () => listeners.delete(listener); };
        app.toggleAudio = vi.fn(async () => {
            app.host.engine = app.host.engine ? null : { running: true };
            for (const listener of listeners) listener({ type: app.host.engine ? 'audio-started' : 'audio-stopped' });
        });

        const pending = library.requestAccountSave({ initialFields: { name: 'Audition me' } });
        await vi.waitFor(() => expect(document.querySelector('dialog[data-agent-save-dialog]')).not.toBeNull());
        const dialog = document.querySelector('dialog[data-agent-save-dialog]');
        const audition = dialog.querySelector('[data-agent-audition]');
        expect(audition.textContent).toBe('▶ Start audio');
        expect(audition.getAttribute('aria-pressed')).toBe('false');
        expect(listeners.size).toBe(1);

        audition.click();
        await vi.waitFor(() => expect(audition.textContent).toBe('Stop audio'));
        expect(audition.getAttribute('aria-pressed')).toBe('true');

        audition.click();
        await vi.waitFor(() => expect(audition.textContent).toBe('▶ Start audio'));
        expect(app.toggleAudio).toHaveBeenCalledTimes(2);

        [...dialog.querySelectorAll('button')].find(b => b.textContent === 'Cancel').click();
        expect(await pending).toEqual({ saved: false, reason: 'cancelled' });
        expect(listeners.size).toBe(0);
    });
});

describe('local storage and patch locations', () => {
    it('preserves unsupported local entries and prevents copying over an existing name', () => {
        const store = new LocalPatchStore(); store.write({ Legacy: { state: { version: 1 } } });
        store.save({ name: 'Fresh', state: state(), id }); expect(store.read().Legacy.state.version).toBe(1);
        expect(() => store.save({ name: 'Fresh', state: state() }, { copy: true })).toThrow('already exists');
    });
    it('does not overwrite a malformed browser bank on save', () => {
        localStorage.setItem('eurorack-patches', '{broken'); const store = new LocalPatchStore();
        expect(() => store.save({ name: 'Fresh', state: state() })).toThrow();
        expect(localStorage.getItem('eurorack-patches')).toBe('{broken');
    });
    it('keeps snapshot and saved locations distinct and rejects ambiguous links', () => {
        expect(parsePatchLocation('', '/patches/modules')).toBeNull();
        expect(parsePatchLocation('', `/patches/${id}`)).toEqual({ source: 'cloud', id });
        expect(parsePatchLocation(`#saved=${id}`)).toEqual({ source: 'cloud', id });
        expect(parsePatchLocation('#patch=gz1.abc')).toEqual({ source: 'snapshot' });
        expect(() => parsePatchLocation(`#saved=${id}&patch=gz1.abc`)).toThrow('more than one patch');
        expect(() => parsePatchLocation('#patch=gz1.abc', `/patches/${id}`)).toThrow('more than one patch');
        expect(() => parsePatchLocation('', '/patches/invalid')).toThrow('invalid');
        expect(parsePatchLocation('', '/patches')).toBeNull();
        expect(savedPatchUrl(id, 'https://rack.example')).toBe(`https://rack.example/patches/${id}`);
        expect(rackPatchUrl(id, 'https://rack.example')).toBe(`https://rack.example/patches/${id}`);
    });
});
