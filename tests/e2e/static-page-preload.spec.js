import { expect, test } from '@playwright/test';
import { DOCS_PAGES } from '../../scripts/docs-manifest.mjs';
import { MODULE_DEMOS } from '../../src/js/config/module-demos.js';
import { withPublicPatches } from './patch-library-helpers.js';

const manifestPath = '/static-page-manifest.json';
const guidePaths = new Set([
    ...DOCS_PAGES.map(page => page.path), ...MODULE_DEMOS.map(guide => '/docs/modules/' + guide.id),
    '/docs/modules', '/patches/modules'
]);

async function idle(page) {
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() =>
        requestIdleCallback(() => requestAnimationFrame(resolve)))));
}

async function observeStaticRequests(page, paths = guidePaths) {
    const session = await page.context().newCDPSession(page);
    const seen = [];
    const active = new Set();
    let peak = 0;
    session.on('Network.requestWillBeSent', ({ request, requestId, type }) => {
        const url = new URL(request.url);
        if (url.origin !== new URL(page.url()).origin || url.search || !paths.has(url.pathname)) return;
        const entry = { path: url.pathname, priority: request.initialPriority, type, requestId };
        seen.push(entry);
        if (type !== 'Document') {
            active.add(requestId);
            peak = Math.max(peak, active.size);
        }
    });
    const finish = ({ requestId }) => active.delete(requestId);
    session.on('Network.loadingFinished', finish);
    session.on('Network.loadingFailed', finish);
    await session.send('Network.enable');
    return { seen, peak: () => peak, pending: () => active.size };
}

test('the whole static guide and demo directory warms serially and is reused on the next page', async ({ page, request }) => {
    test.setTimeout(90000);
    const response = await request.get(manifestPath);
    expect(response.status()).toBe(200);
    const manifest = await response.json();
    expect([...guidePaths].filter(path => !Object.hasOwn(manifest.pages, path))).toEqual([]);

    const thumbnails = manifest.demoThumbnails.map(image => image.light);
    expect(thumbnails.length).toBeGreaterThan(0);
    const assets = new Set([...guidePaths, ...thumbnails]);
    const reads = await observeStaticRequests(page, assets);
    await page.goto('/');
    await expect.poll(() => new Set(reads.seen.map(entry => entry.path)).size, { timeout: 75000 }).toBe(assets.size);
    await expect.poll(reads.pending).toBe(0);
    expect(reads.peak()).toBe(1);
    expect(reads.seen.every(entry => ['Low', 'VeryLow'].includes(entry.priority))).toBe(true);

    const count = reads.seen.length;
    await page.goto('/introduction');
    await page.waitForLoadState('networkidle');
    await idle(page);
    expect(reads.seen.slice(count)).toEqual([]);
});

test('public list hydration, visible patch state and its thumbnail precede background guides', async ({ page, request, baseURL }) => {
    await withPublicPatches(request, baseURL, async publish => {
        const patch = await publish();
        const waits = new Map([
            ['/api/public-patches', Promise.withResolvers()],
            ['/api/patches/' + patch.id, Promise.withResolvers()],
            [patch.images.thumbnail, Promise.withResolvers()]
        ]);
        const requested = new Set();
        const reads = await observeStaticRequests(page);
        await page.route(url => waits.has(url.pathname), async route => {
            const path = new URL(route.request().url()).pathname;
            requested.add(path);
            await waits.get(path).promise;
            await route.continue();
        });
        try {
            await page.goto('/patches', { waitUntil: 'domcontentloaded' });
            await expect(page.locator('.patch-entry[data-patch-id="' + patch.id + '"] h3')).toBeVisible();
            await expect.poll(() => requested.size).toBe(waits.size);
            expect(reads.seen).toEqual([]);
            waits.get('/api/public-patches').resolve();
            await idle(page);
            expect(reads.seen).toEqual([]);
            waits.get(patch.images.thumbnail).resolve();
            await page.waitForLoadState('load');
            await idle(page);
            expect(reads.seen).toEqual([]);
            waits.get('/api/patches/' + patch.id).resolve();
            await expect.poll(() => reads.seen.length).toBeGreaterThan(0);
        } finally {
            for (const wait of waits.values()) wait.resolve();
        }
    });
});

test('an explicit guide visit proceeds while another guide is preloading and keeps the rack playing', async ({ page }) => {
    const background = '/docs/modules/vco';
    const hold = Promise.withResolvers();
    const refresh = Promise.withResolvers();
    let started = false;
    let guideVisits = 0;
    await page.route(url => url.pathname === manifestPath, async route => {
        const response = await route.fetch();
        const { pages } = await response.json();
        await route.fulfill({ json: { pages: { [background]: pages[background] } } });
    });
    await page.route(url => url.pathname === '/docs', async route => {
        guideVisits++;
        if (guideVisits === 1) return route.continue();
        await refresh.promise;
        const response = await route.fetch();
        const body = (await response.text()).replace('<h1>Documentation</h1>', '<h1>Updated documentation</h1>');
        await route.fulfill({ response, body });
    });
    await page.route(url => url.pathname === background, async route => {
        started = true;
        await hold.promise;
        await route.continue();
    });
    try {
        await page.goto('/?test=Test+-+VCO+Only');
        await expect(page.locator('#module-vco')).toBeVisible();
        await page.locator('#startButton').click();
        await expect(page.locator('#startButton')).toHaveText('Stop');
        await page.evaluate(() => { window.playingRack = window.eurorackApp.host.audioCtx; });
        await expect.poll(() => started).toBe(true);
        const reads = await observeStaticRequests(page);
        await page.getByRole('link', { name: 'Docs', exact: true }).click();
        const docs = page.locator('#contentView');
        await expect(docs.getByRole('heading', { level: 1 })).toHaveText('Documentation');
        expect(reads.seen.find(entry => entry.path === '/docs')?.priority).toMatch(/^(medium|high|veryhigh)$/i);
        await page.getByRole('link', { name: 'Rack', exact: true }).click();
        await expect(page.locator('#module-vco')).toBeVisible();
        await page.getByRole('link', { name: 'Docs', exact: true }).click();
        await expect.poll(() => guideVisits).toBe(2);
        await expect(docs.getByRole('heading', { level: 1 })).toHaveText('Documentation');
        refresh.resolve();
        await expect(docs.getByRole('heading', { level: 1 })).toHaveText('Updated documentation');
        expect(await page.evaluate(() => window.playingRack?.state === 'running' &&
            window.playingRack === window.eurorackApp.host.audioCtx)).toBe(true);
    } finally {
        refresh.resolve();
        hold.resolve();
    }
});
