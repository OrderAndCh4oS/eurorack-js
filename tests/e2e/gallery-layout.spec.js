import { expect, test } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import { ulid } from 'ulid';
import { serveSite } from '../../server/site-handler.js';

const state = { version: 3, plugins: { core: 1 }, modules: [{ id: 'osc', type: 'vco', row: 1, index: 0 }], params: {}, cables: [], midiMappings: {} };

async function geometry(page, ids) {
    return page.evaluate(ids => {
        const box = element => {
            const { x, y, width, height } = element.getBoundingClientRect();
            return [x, y, width, height].map(value => Math.round(value));
        };
        return {
            grid: box(document.querySelector('#patchLibrary .patch-grid')).slice(0, 3),
            cards: ids.map(id => {
                const card = document.querySelector(`#patchLibrary [data-patch-id="${id}"]`);
                return [box(card), box(card.querySelector('.patch-preview-frame')), box(card.querySelector('h3'))];
            })
        };
    }, ids);
}

async function checkGeometry(browser, baseURL, width, records, signedIn) {
    const context = await browser.newContext({ baseURL, viewport: { width, height: 960 } });
    const page = await context.newPage();
    const runtime = Promise.withResolvers(), images = Promise.withResolvers();
    try {
        if (signedIn) await context.addCookies([{ name: 'eurorack-test-user', value: 'gallery', url: baseURL }]);
        await page.route(/\/js\/app\/rack-[a-f0-9]{16}\.js$/, async route => { await runtime.promise; await route.continue(); });
        await page.route(/\/patches\/[^/]+\/images\//, async route => { await images.promise; await route.continue(); });
        await page.goto('/patches', { waitUntil: 'commit' });
        const ids = records.map(record => record.id);
        const card = page.locator(`#patchLibrary [data-patch-id="${ids[0]}"]`);
        await expect(card.getByRole('link', { name: 'Patch details' })).toBeVisible();
        await expect(card.getByText('Make private')).toHaveCount(0);
        await page.evaluate(() => document.fonts.ready);
        const before = await geometry(page, ids);
        runtime.resolve();
        await expect(card.getByRole('button', { name: 'Open in rack' })).toBeVisible();
        await expect(page.locator('#patchLibrary')).toHaveAttribute('aria-busy', 'false');
        await expect(card.getByText('Make private')).toHaveCount(signedIn ? 1 : 0);
        const interactive = await geometry(page, ids);
        images.resolve();
        await expect.poll(() => page.locator('#patchLibrary .patch-entry img').first().evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);
        const decoded = await geometry(page, ids);
        const label = (signedIn ? 'owner' : 'guest') + '-' + width;
        const report = test.info().outputPath('layout-' + label + '.json');
        await writeFile(report, JSON.stringify({ before, interactive, decoded }));
        await test.info().attach(label, { contentType: 'application/json', path: report });
        const screenshot = test.info().outputPath('gallery-' + label + '.png');
        await page.screenshot({ path: screenshot });
        await test.info().attach('gallery-' + label, { contentType: 'image/png', path: screenshot });
        const buttons = await card.locator('.patch-entry-actions button:visible').evaluateAll(nodes => nodes.map(button => ({
            top: button.offsetTop, width: button.clientWidth, contentWidth: button.scrollWidth,
            height: button.clientHeight, contentHeight: button.scrollHeight
        })));
        expect(buttons.every(b => b.width >= b.contentWidth && b.height >= b.contentHeight)).toBe(true);
        if (width > 760) expect(new Set(buttons.map(button => button.top)).size).toBe(1);
        expect(interactive).toEqual(before);
        expect(decoded).toEqual(interactive);
    } finally {
        runtime.resolve(); images.resolve();
        await context.close();
    }
}

test('public gallery cards stay in place through hydration, owner actions and delayed thumbnails', async ({ browser, request, baseURL }) => {
    const owner = { origin: baseURL, cookie: 'eurorack-test-user=gallery' };
    const png = await sharp({ create: { width: 200, height: 80, channels: 3, background: '#e8e1d2' } })
        .composite([{ input: { create: { width: 60, height: 45, channels: 3, background: '#665546' } } }]).png().toBuffer();
    const upload = await request.post('/api/patch-previews', { headers: owner, multipart: { state: JSON.stringify(state),
        image: { name: 'light.png', mimeType: 'image/png', buffer: png }, darkImage: { name: 'dark.png', mimeType: 'image/png', buffer: png } } });
    expect(upload.status(), await upload.text()).toBe(201);
    const preview = await upload.json(), records = [];
    try {
        for (let i = 0; i < 6; i++) {
            const result = await request.post('/api/patches', { headers: owner, data: {
                requestId: ulid(), name: 'Gallery layout ' + i, description: 'A drum and bass rack.', state, visibility: 'public', previewId: preview.id
            } });
            expect(result.status(), await result.text()).toBe(201);
            records.push(await result.json());
        }
        for (const width of [390, 777, 1440]) {
            for (const signedIn of [false, true]) await checkGeometry(browser, baseURL, width, records, signedIn);
        }
    } finally {
        for (const record of records) await request.delete('/api/patches/' + record.id, { headers: owner, data: { expectedRevision: record.revision } });
    }
});

test('a popular derived patch reserves its missing preview through repair', async ({ page, baseURL }) => {
    const record = { id: ulid(), name: 'Derived rack', visibility: 'public', moduleCount: 1, revision: 1,
        authorName: 'Test maker', likeCount: 3, popularityCount: 2, images: null,
        provenance: { parentId: ulid(), originalCreatorName: 'Original maker', parentAvailable: true } };
    const gallery = { patches: [record], nextCursor: null, previousCursor: null };
    const location = '/patches?sort=popular&period=week';
    const response = await serveSite(new Request(new URL(location, baseURL)), () => Response.json(gallery));
    expect(response.status).toBe(200);
    const html = await response.text();
    await page.route(url => url.pathname + url.search === location, route => route.fulfill({ body: html, contentType: 'text/html' }));
    await page.route('**/api/public-patches?**', route => route.fulfill({ json: gallery }));
    const runtime = Promise.withResolvers(), repair = Promise.withResolvers();
    await page.route(/\/js\/app\/rack-[a-f0-9]{16}\.js$/, async route => { await runtime.promise; await route.continue(); });
    await page.route('**/api/patches/*/previews', async route => {
        await repair.promise;
        const thumbnail = '/repair-thumb.png';
        await route.fulfill({ json: { revision: 1, previewId: 'repaired', images: { thumbnail, dark: { thumbnail } } } });
    });
    const png = await sharp({ create: { width: 10, height: 10, channels: 3, background: '#bbb' } }).png().toBuffer();
    await page.route('**/repair-thumb.png', route => route.fulfill({ body: png, contentType: 'image/png' }));
    try {
        await page.goto(location, { waitUntil: 'commit' });
        const card = page.locator('#patchLibrary .patch-entry');
        await expect(card.getByText('Rack preview')).toBeVisible();
        await expect(card.getByText('2 thumbs-ups in the past week.')).toBeVisible();
        await expect(card.getByRole('link', { name: 'Source patch' })).toHaveAttribute('href', '/patches/' + record.provenance.parentId);
        await page.evaluate(() => document.fonts.ready);
        const before = await geometry(page, [record.id]);
        runtime.resolve();
        await expect(page.getByText('Generating missing patch previews…')).toBeVisible();
        expect(await geometry(page, [record.id])).toEqual(before);
        repair.resolve();
        await expect.poll(() => card.locator('img').evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);
        expect(await geometry(page, [record.id])).toEqual(before);
    } finally {
        runtime.resolve(); repair.resolve();
    }
});

test('module demo search and family filters keep their position while the directory starts', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const runtime = Promise.withResolvers();
    await page.route(/\/js\/app\/rack-[a-f0-9]{16}\.js$/, async route => { await runtime.promise; await route.continue(); });
    const list = page.locator('#patchLibrary');
    const family = list.getByRole('combobox', { name: 'Module family' });
    const titles = list.locator('.patch-entry h3');
    try {
        await page.goto('/patches/modules', { waitUntil: 'commit' });
        await expect(family).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        const initialTitles = await titles.allTextContents();
        const options = await family.locator('option').allTextContents();
        const grid = list.locator('.patch-grid');
        const before = (await grid.boundingBox()).y;
        expect(initialTitles.length).toBeGreaterThan(24);
        runtime.resolve();
        await expect(titles).toHaveCount(24);
        expect(await titles.allTextContents()).toEqual(initialTitles.slice(0, 24));
        expect(await family.locator('option').allTextContents()).toEqual(options);
        expect((await grid.boundingBox()).y).toBe(before);
    } finally {
        runtime.resolve();
    }
});
