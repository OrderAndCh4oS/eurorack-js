import { expect, test } from '@playwright/test';
import sharp from 'sharp';
import { ulid } from 'ulid';

const names = page => page.locator('.patch-entry h3').allTextContents();
const emptyState = { version: 3, plugins: { core: 1 }, modules: [], params: {}, cables: [], midiMappings: {} };
const patchState = { ...emptyState, modules: [{ id: 'osc', type: 'vco', row: 1, index: 0 }] };
const patchId = '01K00000000000000000000000';
const nextPatchId = '01K00000000000000000000002';
const publicRecord = (name, id = patchId) => ({ id, name, description: '', authorName: 'Test maker', visibility: 'public', moduleCount: 1, revision: 1, canEdit: false, likeCount: 10, likedByMe: false, provenance: {}, images: null });

test('the initial public filters submit a usable search before JavaScript starts', async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, javaScriptEnabled: false });
    try {
        const page = await context.newPage();
        await page.goto('/patches');
        await page.getByRole('searchbox').fill('drum');
        await page.getByRole('combobox', { name: 'Sort by' }).selectOption('popular');
        await page.getByRole('button', { name: 'Search', exact: true }).click();
        const period = page.getByRole('combobox', { name: 'Time period' });
        await expect(period).toHaveValue('all');
        await period.selectOption('month');
        await page.getByRole('button', { name: 'Search', exact: true }).click();
        await expect(period).toHaveValue('month');
        expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({ q: 'drum', sort: 'popular', period: 'month' });
    } finally {
        await context.close();
    }
});

test('the server-rendered public catalogue warms its first row and reuses a focused card when opened', async ({ page, request, baseURL }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const headers = { origin: baseURL, cookie: 'eurorack-test-user=alice' };
    const image = await sharp({ create: { width: 300, height: 100, channels: 3, background: '#ff4a0a' } }).png().toBuffer();
    const upload = await request.post('/api/patch-previews', { headers, multipart: {
        state: JSON.stringify(patchState), image: { name: 'rack.png', mimeType: 'image/png', buffer: image }
    } });
    expect(upload.status()).toBe(201);
    const preview = await upload.json();
    const search = 'Warm rack ' + ulid();
    const fixtures = [];
    try {
        for (const name of ['One', 'Two']) {
            const result = await request.post('/api/patches', { headers, data: {
                requestId: ulid(), name: search + ' ' + name, visibility: 'public', state: patchState, previewId: preview.id
            } });
            expect(result.status()).toBe(201);
            fixtures.push(await result.json());
        }

        const reads = [];
        page.on('request', req => {
            const match = new URL(req.url()).pathname.match(/^\/api\/patches\/([0-7][0-9A-HJKMNP-TV-Z]{25})$/);
            if (match && req.method() === 'GET') reads.push(match[1]);
        });
        const bootstrap = Promise.withResolvers();
        await page.route(/\/js\/app\/rack-[a-f0-9]{16}\.js$/, async route => {
            await bootstrap.promise;
            await route.continue();
        });
        let selected;
        try {
            await page.goto('/patches?' + new URLSearchParams({ q: search }), { waitUntil: 'commit' });
            const cards = page.locator('#patchLibrary [data-patch-source="cloud"]');
            await expect(cards).toHaveCount(2);
            const first = await cards.first().getAttribute('data-patch-id');
            selected = await cards.nth(1).getAttribute('data-patch-id');
            await expect(cards.nth(1)).toHaveAttribute('data-patch-revision', '1');
            const boxes = await cards.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().top));
            expect(boxes[1]).toBeGreaterThan(boxes[0]);
            await expect.poll(() => reads).toEqual([first]);
            expect(await page.evaluate(() => Boolean(window.eurorackApp))).toBe(false);
            const warmed = page.waitForResponse(response => new URL(response.url()).pathname === '/api/patches/' + selected);
            await cards.nth(1).locator('h3 a').focus();
            expect((await warmed).status()).toBe(200);
            expect(reads).toEqual([first, selected]);
        } finally {
            bootstrap.resolve();
        }
        const card = page.locator(`#patchLibrary [data-patch-id="${selected}"]`);
        await card.getByRole('button', { name: 'Open in rack', exact: true }).click();
        await expect(page.locator('#module-osc')).toBeVisible();
        await expect(page).toHaveURL(new RegExp('/patches/' + selected + '$'));
        expect(reads.filter(id => id === selected)).toHaveLength(1);
    } finally {
        for (const saved of fixtures) {
            await request.delete('/api/patches/' + saved.id, { headers, data: { expectedRevision: saved.revision } });
        }
    }
});

test('restores a test catalogue page through links, reload and browser history', async ({ page }) => {
    await page.goto('/patches?view=tests');
    await expect(page.locator('.patch-entry')).toHaveCount(24);
    const first = await names(page);
    const navigation = page.getByRole('navigation', { name: 'Guides and demo patches pages', exact: true });
    await navigation.getByRole('link', { name: 'Next', exact: true }).click();
    await expect(page).toHaveURL(/cursor=/);
    await expect.poll(() => names(page)).not.toEqual(first);
    const second = await names(page);
    expect(second).toHaveLength(24);
    expect(second.filter(name => first.includes(name))).toEqual([]);
    const secondUrl = page.url();

    await page.reload();
    await expect.poll(() => names(page)).toEqual(second);
    await navigation.getByRole('link', { name: 'Previous', exact: true }).click();
    await expect.poll(() => names(page)).toEqual(first);
    await page.goBack();
    await expect(page).toHaveURL(secondUrl);
    await expect.poll(() => names(page)).toEqual(second);
    await page.goForward();
    await expect.poll(() => names(page)).toEqual(first);

    await page.goto(secondUrl);
    await page.getByRole('searchbox').fill('Test - Chorus');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(page.locator('.patch-entry')).toHaveCount(1);
    expect(new URL(page.url()).searchParams.get('q')).toBe('Test - Chorus');
    expect(new URL(page.url()).searchParams.has('cursor')).toBe(false);
    await page.reload();
    await expect(page.getByRole('searchbox')).toHaveValue('Test - Chorus');
    await expect.poll(() => names(page)).toEqual(['Stereo chorus']);
});

test('keeps public sorting, time filters and search in shareable paginated URLs', async ({ page }, testInfo) => {
    const requests = [];
    await page.route('**/api/public-patches?**', async route => {
        const params = new URL(route.request().url()).searchParams;
        requests.push(Object.fromEntries(params));
        const period = params.get('period') || 'all';
        const sort = params.get('sort') || 'newest';
        const query = params.get('q') || '';
        const nextPage = params.get('cursor') === 'next-page';
        const prefix = `${sort} ${period} ${query}`.trim();
        await route.fulfill({ json: {
            patches: [publicRecord(`${prefix} ${nextPage ? 'C' : 'A'}`, nextPage ? nextPatchId : patchId), publicRecord(`${prefix} ${nextPage ? 'D' : 'B'}`, nextPage ? '01K00000000000000000000003' : '01K00000000000000000000001')],
            nextCursor: nextPage ? null : 'next-page', previousCursor: nextPage ? 'previous-page' : null
        } });
    });
    await page.route(`**/api/patches/${nextPatchId}`, route => route.fulfill({ json: { ...publicRecord('Opened rack', nextPatchId), state: patchState } }));
    await page.goto('/patches?sort=popular&period=week&q=drift');
    await expect(page.getByRole('combobox', { name: 'Sort by', exact: true })).toHaveValue('popular');
    await expect(page.getByRole('combobox', { name: 'Time period', exact: true })).toHaveValue('week');
    await expect(page.getByRole('searchbox')).toHaveValue('drift');
    await expect.poll(() => names(page)).toEqual(['popular week drift A', 'popular week drift B']);
    const pagination = page.getByRole('navigation', { name: 'Shared racks pages', exact: true });
    await pagination.getByRole('link', { name: 'Next', exact: true }).click();
    await expect.poll(() => names(page)).toEqual(['popular week drift C', 'popular week drift D']);
    const pagedUrl = page.url();
    expect(new URL(pagedUrl).searchParams.get('cursor')).toBe('next-page');
    expect(requests.at(-1)).toMatchObject({ q: 'drift', sort: 'popular', period: 'week', cursor: 'next-page' });
    await page.reload();
    await expect.poll(() => names(page)).toEqual(['popular week drift C', 'popular week drift D']);
    const previousBounds = await pagination.getByRole('link', { name: 'Previous', exact: true }).boundingBox();
    const paginationBounds = await pagination.boundingBox();
    expect(previousBounds.x).toBe(paginationBounds.x);

    const card = page.locator('.patch-entry').first();
    const titleLink = card.getByRole('heading').getByRole('link');
    await expect(titleLink).toHaveAttribute('href', `/patches/${nextPatchId}`);
    await expect(card.locator('.patch-preview-frame')).toHaveAttribute('href', `/patches/${nextPatchId}`);
    await page.evaluate(() => { window.originalRackApp = window.eurorackApp; });
    await titleLink.click();
    await expect(page).toHaveURL(new RegExp(`/patches/${nextPatchId}$`));
    await expect(page.locator('#module-osc')).toBeVisible();
    expect(await page.evaluate(() => window.originalRackApp === window.eurorackApp)).toBe(true);
    await expect(page.locator('head link[rel="canonical"]')).toHaveAttribute('href', new RegExp(`/patches/${nextPatchId}$`));
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute('content', 'Opened rack · Eurorack');
    await page.goBack();
    await expect(page).toHaveURL(pagedUrl);
    await expect.poll(() => names(page)).toEqual(['popular week drift C', 'popular week drift D']);
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute('content', 'Public patches · Eurorack');
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
    await pagination.getByRole('link', { name: 'Previous', exact: true }).click();
    await expect.poll(() => names(page)).toEqual(['popular week drift A', 'popular week drift B']);

    for (const period of ['day', 'month', 'year', 'all']) {
        await page.getByRole('combobox', { name: 'Time period', exact: true }).selectOption(period);
        await expect.poll(() => names(page)).toEqual([`popular ${period} drift A`, `popular ${period} drift B`]);
        expect(new URL(page.url()).searchParams.has('cursor')).toBe(false);
        expect(new URL(page.url()).searchParams.get('period') || 'all').toBe(period);
    }
    await page.goBack();
    await expect(page.getByRole('combobox', { name: 'Time period', exact: true })).toHaveValue('year');
    await expect.poll(() => names(page)).toEqual(['popular year drift A', 'popular year drift B']);
    await page.setViewportSize({ width: 360, height: 800 });
    const sizing = await page.locator('#patchLibrary').evaluate(node => ({ width: node.clientWidth, contentWidth: node.scrollWidth }));
    expect(sizing.contentWidth).toBe(sizing.width);
    await page.screenshot({ path: testInfo.outputPath('public-filters-mobile.png') });

    await page.getByRole('combobox', { name: 'Sort by', exact: true }).selectOption('newest');
    await expect(page.getByRole('combobox', { name: 'Time period', exact: true })).toBeHidden();
    expect(new URL(page.url()).searchParams.has('period')).toBe(false);
    await expect.poll(() => names(page)).toEqual(['newest all drift A', 'newest all drift B']);
    await page.getByRole('searchbox').fill('bell');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await expect.poll(() => names(page)).toEqual(['newest all bell A', 'newest all bell B']);
    expect(new URL(page.url()).searchParams.get('q')).toBe('bell');
});

test('phone navigation keeps the current view and account controls visible', async ({ browser, baseURL }) => {
    const context = await browser.newContext({ viewport: { width: 320, height: 740 }, isMobile: true, hasTouch: true });
    try {
        await context.addCookies([{ name: 'eurorack-test-user', value: 'alice', url: baseURL }]);
        const page = await context.newPage();
        await page.goto('/patches?view=tests');
        await expect(page.locator('.patch-entry')).toHaveCount(24);
        const profile = page.getByRole('button', { name: 'My profile', exact: true });
        await expect(profile).toBeVisible();
        expect(await page.evaluate(() => innerWidth)).toBe(320);
        const checkNavigation = async label => {
            const current = page.getByRole('link', { name: label, exact: true });
            await expect(current).toHaveAttribute('aria-current', 'page');
            await expect.poll(async () => {
                const tab = await current.boundingBox();
                const strip = await page.locator('.patch-view-tabs').boundingBox();
                return tab.x >= strip.x - 1 && tab.x + tab.width <= strip.x + strip.width + 1;
            }).toBe(true);
            for (const button of [profile, page.getByRole('button', { name: 'Sign out', exact: true })]) {
                const box = await button.boundingBox();
                expect(box.x).toBeGreaterThanOrEqual(0);
                expect(box.x + box.width).toBeLessThanOrEqual(320);
            }
        };
        await checkNavigation('Module demos');
        await page.locator('.patch-entry').first().getByRole('button', { name: 'Open in rack', exact: true }).click();
        await expect(page.getByRole('button', { name: 'Patches', exact: true })).toBeVisible();
        await expect(page.locator('#startButton')).toBeVisible();
        await page.goBack();
        await checkNavigation('Module demos');
        await expect(page.locator('#toolbar')).toBeHidden();
        const library = await page.locator('#patchLibrary').evaluate(node => ({ width: node.clientWidth, contentWidth: node.scrollWidth }));
        expect(library.contentWidth).toBe(library.width);
        await profile.click();
        const dialog = page.getByRole('dialog');
        await expect(dialog.getByLabel('Public name', { exact: true })).toBeVisible();
        const bounds = await dialog.boundingBox();
        expect(bounds.x).toBeGreaterThanOrEqual(0);
        expect(bounds.x + bounds.width).toBeLessThanOrEqual(320);
        await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    } finally {
        await context.close();
    }
});

test('paginates browser saves and resets their cursor when searching', async ({ page }) => {
    const bank = Object.fromEntries(Array.from({ length: 30 }, (_, index) => {
        const name = `Local rack ${String(index).padStart(2, '0')}`;
        return [name, { name, state: emptyState, created: new Date(Date.UTC(2026, 0, index + 1)).toISOString() }];
    }));
    await page.addInitScript(value => localStorage.setItem('eurorack-patches', JSON.stringify(value)), bank);
    await page.goto('/patches?view=mine');
    await expect(page.locator('.patch-entry')).toHaveCount(24);
    const first = await names(page);
    const navigation = page.getByRole('navigation', { name: 'This browser pages', exact: true });
    await navigation.getByRole('link', { name: 'Next', exact: true }).click();
    await expect(page.locator('.patch-entry')).toHaveCount(6);
    const second = await names(page);
    expect(second.filter(name => first.includes(name))).toEqual([]);
    expect(new URL(page.url()).searchParams.get('localCursor')).toBeTruthy();
    await page.reload();
    await expect.poll(() => names(page)).toEqual(second);
    await navigation.getByRole('link', { name: 'Previous', exact: true }).click();
    await expect.poll(() => names(page)).toEqual(first);
    await navigation.getByRole('link', { name: 'Next', exact: true }).click();
    await page.getByRole('searchbox').fill('29');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await expect.poll(() => names(page)).toEqual(['Local rack 29']);
    expect(new URL(page.url()).searchParams.has('localCursor')).toBe(false);
    expect(new URL(page.url()).searchParams.get('q')).toBe('29');
});
