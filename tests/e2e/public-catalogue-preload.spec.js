import { expect, test } from '@playwright/test';
import sharp from 'sharp';
import { ulid } from 'ulid';

const state = {
    version: 3, plugins: { core: 1 }, modules: [{ id: 'osc', type: 'vco', row: 1, index: 0 }],
    params: {}, cables: [], midiMappings: {}
};

async function withPublicPatches(request, origin, run) {
    const headers = { origin, cookie: 'eurorack-test-user=bob' };
    const png = background => sharp({ create: { width: 200, height: 80, channels: 3, background } })
        .composite([{ input: { create: { width: 60, height: 50, channels: 3, background: '#937151' } } }]).png().toBuffer();
    const upload = await request.post('/api/patch-previews', { headers, multipart: {
        state: JSON.stringify(state), image: { name: 'light.png', mimeType: 'image/png', buffer: await png('#eae6de') },
        darkImage: { name: 'dark.png', mimeType: 'image/png', buffer: await png('#161513') }
    } });
    expect(upload.status(), await upload.text()).toBe(201);
    const preview = await upload.json();
    const saved = [];
    async function publish() {
        const response = await request.post('/api/patches', { headers, data: {
            requestId: ulid(), name: 'Catalogue preload ' + ulid(), state, visibility: 'public', previewId: preview.id
        } });
        expect(response.status(), await response.text()).toBe(201);
        const record = await response.json();
        saved.push(record);
        return record;
    }
    try {
        await run(publish);
    } finally {
        for (const record of saved) {
            await request.delete('/api/patches/' + record.id, { headers, data: { expectedRevision: record.revision } });
        }
    }
}

function header(headers, name) {
    return Object.entries(headers || {}).find(([key]) => key.toLowerCase() === name)?.[1];
}

async function watchNetwork(page) {
    const session = await page.context().newCDPSession(page);
    const requests = new Map();
    const update = (id, values) => requests.set(id, { ...requests.get(id), ...values });
    session.on('Network.requestWillBeSent', ({ requestId, request, type }) => {
        update(requestId, { url: request.url, type, priority: request.initialPriority });
    });
    session.on('Network.requestWillBeSentExtraInfo', ({ requestId, headers }) => update(requestId, { headers }));
    // Chromium combines a wire 304 with its stored body into a 200 in Playwright.
    session.on('Network.responseReceivedExtraInfo', ({ requestId, statusCode, headers }) => {
        update(requestId, { status: statusCode, etag: header(headers, 'etag') });
    });
    await session.send('Network.enable');
    return url => [...requests.values()].filter(entry => entry.url === url);
}

test('a documentation visit warms every first-page thumbnail for the active palette', async ({ browser, request, baseURL }) => {
    await withPublicPatches(request, baseURL, async publish => {
        const seeded = [];
        for (let i = 0; i < 4; i++) seeded.push(await publish());
        const { patches } = await (await request.get('/api/public-patches?sort=newest&period=all')).json();
        expect(seeded.every(saved => patches.some(patch => patch.id === saved.id))).toBe(true);

        for (const palette of ['light', 'dark']) {
            const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } });
            const release = Promise.withResolvers();
            try {
                await context.addCookies([{ name: 'warmup-sentinel', value: 'test', url: baseURL }]);
                await context.addInitScript(mode => localStorage.setItem('eurorack-theme-mode', mode), palette);
                const page = await context.newPage();
                const reads = await watchNetwork(page);
                const expected = new Set(patches.map(({ images }) =>
                    (palette === 'dark' ? images?.dark?.thumbnail : null) || images?.thumbnail).filter(Boolean));
                const received = new Set();
                await page.route(url => expected.has(url.pathname + url.search), async route => {
                    const url = new URL(route.request().url());
                    received.add(url.pathname + url.search);
                    await release.promise;
                    await route.continue();
                });
                await page.goto('/docs/webmcp', { waitUntil: 'domcontentloaded' });
                await expect(page.locator('h1').first()).toBeVisible();
                await expect.poll(() => received.size).toBe(2);
                // Hold both downloads long enough for an unbounded loop to enqueue a third.
                await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
                expect(received.size).toBe(2);
                release.resolve();
                await expect.poll(() => received.size).toBe(expected.size);
                const canonical = reads(new URL('/patches', baseURL).href);
                expect(canonical).toHaveLength(1);
                expect(canonical[0].status).toBe(200);
                expect(header(canonical[0].headers, 'cookie')).toBeUndefined();
                expect(['Low', 'VeryLow']).toContain(canonical[0].priority);
                for (const path of expected) {
                    expect(['Low', 'VeryLow']).toContain(reads(new URL(path, baseURL).href)[0]?.priority);
                }
                for (const { images } of seeded) {
                    const opposite = palette === 'dark' ? images.thumbnail : images.dark.thumbnail;
                    expect(reads(new URL(opposite, baseURL).href)).toHaveLength(0);
                }
            } finally {
                release.resolve();
                await context.close();
            }
        }
    });
});

test('a filtered page warms canonical HTML and full navigation reuses it', async ({ page, baseURL }) => {
    const reads = await watchNetwork(page);
    const catalogue = new URL('/patches', baseURL).href;
    await page.goto('/patches?q=' + ulid(), { waitUntil: 'domcontentloaded' });
    await expect.poll(() => reads(catalogue).find(entry => entry.status === 200)?.etag).toBeTruthy();
    const etag = reads(catalogue).find(entry => entry.status === 200).etag;
    await page.goto('/patches');
    await expect(page.locator('#patchLibrary h1')).toHaveText('Public patches');
    // Force a freshness check if Chromium served the initial navigation from the
    // stale-while-revalidate cache. Response headers are inspected on the wire.
    await page.reload();
    await expect.poll(() => reads(catalogue).some(entry => entry.status === 304
        && header(entry.headers, 'if-none-match') === etag)).toBe(true);
    expect(reads(catalogue).filter(entry => entry.type === 'Fetch')).toHaveLength(1);
    expect(reads(catalogue).filter(entry => entry.status === 200)).toHaveLength(1);
});

test('rack playback starts during preload and the public tab uses cached rows while refreshing', async ({ page, request, baseURL }) => {
    await withPublicPatches(request, baseURL, async publish => {
        const first = await publish();
        const catalogue = new URL('/patches', baseURL).href;
        let release = Promise.withResolvers();
        let reads = 0;
        let apiLists = 0;
        page.on('request', req => {
            if (new URL(req.url()).pathname === '/api/public-patches') apiLists++;
        });
        await page.route(url => url.href === catalogue, async route => {
            reads++;
            await release.promise;
            await route.continue();
        });
        try {
            await page.goto('/?demo=introduction', { waitUntil: 'domcontentloaded' });
            await expect.poll(() => reads).toBe(1);
            const play = page.locator('#startButton');
            await expect(play).toBeEnabled();
            await play.click();
            await expect(play).toHaveText('Stop');
            const publicTab = page.locator('a[data-patch-view="public"]');
            await publicTab.click();
            await expect(page).toHaveURL(catalogue);
            release.resolve();
            const card = id => page.locator('#patchLibrary .patch-entry[data-patch-id="' + id + '"]');
            await expect(card(first.id)).toBeVisible();
            expect(reads).toBe(1);
            expect(apiLists).toBe(0);

            const added = await publish();
            release = Promise.withResolvers();
            // Leave for a new document so that only the tab's persisted catalogue
            // can supply rows while the new warm request is held.
            await page.goto('/?demo=introduction', { waitUntil: 'domcontentloaded' });
            await expect(play).toBeEnabled();
            await publicTab.click();
            await expect.poll(() => reads).toBe(2);
            await expect(card(first.id)).toBeVisible();
            await expect(card(added.id)).toHaveCount(0);
            release.resolve();
            await expect(card(added.id)).toBeVisible();
            expect(apiLists).toBe(0);
        } finally {
            release.resolve();
        }
    });
});
