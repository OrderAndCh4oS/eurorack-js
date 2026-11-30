import { expect, test } from '@playwright/test';
import { openTestPatch } from './patch-library-helpers.js';
import { siteOrigin } from '../../server/sitemaps.js';

const origin = 'http://127.0.0.1:4176';
async function signedInPage(browser, identity) {
    const context = await browser.newContext();
    await context.addCookies([{ name: 'eurorack-test-user', value: identity, url: origin }]);
    const page = await context.newPage(); await page.goto(origin);
    await page.waitForFunction(() => window.eurorackApp?.patchLibrary?.user);
    return { context, page };
}
const entry = (page, name) => page.locator('.patch-entry').filter({ has: page.getByRole('heading', { name, exact: true }) });

test('returns real HTML status codes for broken catalogue and saved rack links', async ({ browser }) => {
    const reader = await browser.newContext({ baseURL: origin, javaScriptEnabled: false });
    try {
        const page = await reader.newPage();
        const cursor = await page.goto('/patches?cursor=invalid-link');
        expect(cursor.status()).toBe(400);
        await expect(page.getByText('This page link is no longer valid.', { exact: false })).toBeVisible();
        await expect(page.getByRole('link', { name: 'Browse public patches' })).toHaveAttribute('href', '/patches');

        const saved = await page.goto('/patches/00000000000000000000000000');
        expect(saved.status()).toBe(404);
        await expect(page.getByText('Patch unavailable. Sign in if it belongs to you.')).toBeVisible();
        await expect(page.locator('head meta[name="robots"]')).toHaveAttribute('content', 'noindex,nofollow');
        await expect(page.locator('head link[rel="canonical"]')).toHaveCount(0);
        const malformed = await page.goto('/patches/bad');
        expect(malformed.status()).toBe(404);
        await expect(page.getByRole('heading', { name: 'Patch not found' })).toBeVisible();
        await expect(page.getByRole('link', { name: 'Browse public patches' })).toHaveAttribute('href', '/patches');
        await expect(page.locator('head meta[name="robots"]')).toHaveAttribute('content', 'noindex,nofollow');
    } finally { await reader.close(); }
});

test('shows recovery for an unavailable rack while account setup is still pending', async ({ page }) => {
    const savedUrl = `${origin}/patches/00000000000000000000000000`;
    const account = Promise.withResolvers();
    let accountPending = false;
    await page.route('**/api/config', async route => {
        accountPending = true;
        await account.promise;
        await route.continue();
    });
    try {
        expect((await page.goto(savedUrl, { waitUntil: 'commit' })).status()).toBe(404);
        const status = page.locator('#savedPatchLoadStatus');
        await expect(status).toBeVisible();
        await expect(status).toContainText('Patch unavailable.');
        await expect(status.getByRole('link', { name: 'Reload rack' })).toHaveAttribute('href', savedUrl);
        await expect(page.locator('#startButton')).toBeDisabled();
        await expect.poll(() => accountPending).toBe(true);
        await expect(status.getByRole('button', { name: 'Sign in' })).toHaveCount(0);
        account.resolve();
        await expect(status.getByRole('button', { name: 'Sign in' })).toBeVisible();
    } finally {
        account.resolve();
        await page.unrouteAll({ behavior: 'wait' });
    }
});

test('two users publish, like, fork, resave and revoke public image access', async ({ browser }, testInfo) => {
    test.setTimeout(90000);
    const alice = await signedInPage(browser, 'alice');
    const bob = await signedInPage(browser, 'bob');
    const anonymous = await browser.newContext();
    const name = `Signal study ${Date.now()}`;
    const errors = []; alice.page.on('pageerror', error => errors.push(error.message)); bob.page.on('pageerror', error => errors.push(error.message));
    try {
        await openTestPatch(alice.page, 'Test - VCO Only');
        await alice.page.locator('#savePatchCopy').click();
        let dialog = alice.page.getByRole('dialog');
        await dialog.getByLabel('Patch name', { exact: true }).fill(name);
        await dialog.getByLabel('Save to', { exact: true }).selectOption('cloud');
        await expect(dialog.getByLabel('Visibility', { exact: true })).toBeDisabled();
        await dialog.getByRole('button', { name: 'Save copy', exact: true }).click();
        await expect(dialog).toHaveCount(0, { timeout: 30000 });
        const original = await alice.page.evaluate(() => window.eurorackApp.patchLibrary.active);
        await expect(alice.page).toHaveURL(`${origin}/patches/${original.id}`);
        expect(original.id).toMatch(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
        expect(original.visibility).toBe('private');
        expect(original.requiresSaveBeforePublish).toBe(true);
        expect(original.images.thumbnail).toBeTruthy();
        expect((await anonymous.request.get(`${origin}/api/patches/${original.id}`)).status()).toBe(404);

        // A copied Test patch needs the same later-save gate as a community fork.
        await alice.page.locator('[data-patch-view="mine"]').click();
        await entry(alice.page, name).getByRole('button', { name: 'Make public', exact: true }).click();
        dialog = alice.page.getByRole('dialog');
        await expect(dialog.getByRole('heading', { name: 'Save and publish', exact: true })).toBeVisible();
        await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
        await alice.page.locator('[data-patch-view="rack"]').click();

        // A deliberate subsequent Save publishes the current editor snapshot.
        await alice.page.locator('#savePatch').click(); dialog = alice.page.getByRole('dialog');
        await dialog.getByLabel('Visibility', { exact: true }).selectOption('public');
        await dialog.getByLabel('Description (optional)', { exact: true }).fill('A rack-only sharing test.');
        await dialog.getByRole('button', { name: 'Save', exact: true }).click();
        await expect(dialog).toHaveCount(0, { timeout: 30000 });
        const publicRecord = await (await anonymous.request.get(`${origin}/api/patches/${original.id}`)).json();
        await expect(alice.page).toHaveURL(`${origin}/patches/${original.id}`);
        expect(publicRecord.visibility).toBe('public'); expect(publicRecord.authorName).toBe('Alice');
        expect(publicRecord.requiresSaveBeforePublish).toBe(false);
        const html = await (await anonymous.request.get(`${origin}/patches/${original.id}`)).text();
        expect(html).toContain('name="twitter:card" content="summary_large_image"');
        expect(html).toContain('property="og:image"'); expect(html).not.toContain('fixture-alice');
        const sitemapLink = `<loc>${siteOrigin}/patches/${original.id}</loc>`;
        expect(await (await anonymous.request.get(`${origin}/sitemap-patches.xml`)).text()).toContain(sitemapLink);
        for (const viewport of [{ width: 1280, height: 850 }, { width: 390, height: 844 }]) {
            await test.step(`opens the shared rack before account setup at ${viewport.width}px`, async () => {
                const player = await anonymous.newPage();
                await player.setViewportSize(viewport);
                try {
                    await expectSharedRackStartup(player, original.id, html);
                } finally { await player.close(); }
            });
        }
        const reader = await browser.newContext({ baseURL: origin, javaScriptEnabled: false });
        try {
            const listing = await reader.newPage();
            await listing.goto('/patches');
            await expect(listing.getByRole('heading', { name: 'Public patches', exact: true })).toBeVisible();
            const link = listing.getByRole('link', { name, exact: true });
            await expect(link).toHaveAttribute('href', `/patches/${original.id}`);
            await link.click();
            await expect(listing.getByRole('heading', { name, exact: true })).toBeVisible();
            await expect(listing.getByText('A rack-only sharing test.', { exact: true })).toBeVisible();
            await expect(listing.locator('link[rel="canonical"]')).toHaveAttribute('href', `${siteOrigin}/patches/${original.id}`);
        } finally {
            await reader.close();
        }
        const image = await anonymous.request.get(`${origin}${publicRecord.images.social}`);
        expect(image.status()).toBe(200); expect(image.headers()['cache-control']).toContain('must-revalidate');
        expect(image.headers()['vercel-cdn-cache-control']).toBe('no-store');
        expect((await image.body()).subarray(1, 4).toString()).toBe('PNG');

        await bob.page.locator('[data-patch-view="public"]').click();
        const shared = entry(bob.page, name); await expect(shared).toBeVisible();
        await shared.getByRole('button', { name: 'Thumbs up · 0', exact: true }).click();
        await expect(shared.getByRole('button', { name: 'Thumbs up · 1', exact: true })).toHaveAttribute('aria-pressed', 'true');
        await shared.getByRole('button', { name: 'Save a copy', exact: true }).click();
        dialog = bob.page.getByRole('dialog');
        await dialog.getByLabel('Patch name', { exact: true }).fill(`${name} fork`);
        await expect(dialog.getByLabel('Public name', { exact: true })).toHaveCount(0);
        await expect(dialog.getByLabel('Visibility', { exact: true })).toBeDisabled();
        await dialog.getByRole('button', { name: 'Save copy', exact: true }).click();
        await expect(dialog).toHaveCount(0, { timeout: 30000 });
        await bob.page.locator('[data-patch-view="mine"]').click();
        const forkCard = entry(bob.page, `${name} fork`); await expect(forkCard).toBeVisible();
        const forkId = await forkCard.getAttribute('data-patch-id');
        const fork = await (await bob.context.request.get(`${origin}/api/patches/${forkId}`)).json();
        expect(fork.visibility).toBe('private'); expect(fork.provenance.parentId).toBe(original.id);
        expect(fork.provenance.originalCreatorName).toBe('Alice'); expect(fork.authorName).toBe('Bob');
        expect(fork.savedAfterCopyAt).toBeNull(); expect(fork.likeCount).toBe(0);
        expect((await anonymous.request.get(`${origin}/api/patches/${forkId}`)).status()).toBe(404);
        await forkCard.getByRole('button', { name: 'Make public', exact: true }).click();
        dialog = bob.page.getByRole('dialog');
        await expect(dialog.getByRole('heading', { name: 'Save and publish' })).toBeVisible();
        await dialog.getByRole('button', { name: 'Save and publish', exact: true }).click();
        await expect(dialog).toHaveCount(0, { timeout: 30000 });
        const publishedFork = await (await anonymous.request.get(`${origin}/api/patches/${forkId}`)).json();
        expect(publishedFork.visibility).toBe('public'); expect(publishedFork.savedAfterCopyAt).toBeTruthy();

        await bob.page.goto(`${origin}/patches/${forkId}`);
        await pageRackReady(bob.page, forkId);
        await bob.page.getByRole('button', { name: 'Details', exact: true }).click();
        await expect(bob.page.getByRole('heading', { name: `${name} fork` })).toBeVisible();
        await expect(bob.page.getByText('Original by Alice', { exact: true })).toBeVisible();
        await expect(bob.page.getByRole('link', { name: 'Share on Bluesky' })).toBeVisible();
        await bob.page.screenshot({ path: testInfo.outputPath('saved-patch.png') });

        await alice.page.locator('[data-patch-view="mine"]').click();
        await entry(alice.page, name).getByRole('button', { name: 'Make private', exact: true }).click();
        await expect(entry(alice.page, name).getByRole('button', { name: 'Make public', exact: true })).toBeVisible();
        expect((await anonymous.request.get(`${origin}${publicRecord.images.social}`)).status()).toBe(404);
        expect((await anonymous.request.get(`${origin}/api/patches/${original.id}`)).status()).toBe(404);
        const privatePage = await anonymous.request.get(`${origin}/patches/${original.id}`);
        expect(privatePage.status()).toBe(404); expect(await privatePage.text()).not.toContain(name);
        const ownerHtml = await alice.page.request.get(`${origin}/patches/${original.id}`);
        expect(ownerHtml.status()).toBe(404);
        expect(await ownerHtml.text()).not.toContain(name);
        expect(await ownerHtml.text()).toContain('noindex,nofollow');
        expect(await (await anonymous.request.get(`${origin}/sitemap-patches.xml`)).text()).not.toContain(sitemapLink);
        expect((await anonymous.request.get(`${origin}${publishedFork.images.social}`)).status()).toBe(200);
        expect((await anonymous.request.get(`${origin}/api/patches/${forkId}`)).status()).toBe(200);
        expect(errors).toEqual([]);
    } finally { await Promise.allSettled([alice.context.close(), bob.context.close(), anonymous.close()]); }
});

async function expectSharedRackStartup(player, id, html) {
    const entryPath = await player.evaluate(markup =>
        new DOMParser().parseFromString(markup, 'text/html').getElementById('rackBootstrap')?.getAttribute('src'), html);
    expect(entryPath).toMatch(/^\/js\/app\/rack-[\w-]+\.js$/);
    const entryUrl = new URL(entryPath, origin).href;
    const patchUrl = `${origin}/api/patches/${id}`;
    const bootstrap = Promise.withResolvers();
    const account = Promise.withResolvers();
    let accountPending = false;
    let reads = 0;
    player.on('request', request => { if (request.url() === patchUrl) reads++; });
    await player.route(entryUrl, async route => {
        await bootstrap.promise;
        await route.continue();
    });
    await player.route('**/api/config', async route => {
        accountPending = true;
        await account.promise;
        await route.continue();
    });
    try {
        const requested = player.waitForRequest(entryUrl);
        const preloaded = player.waitForResponse(patchUrl);
        await player.goto(`${origin}/patches/${id}`, { waitUntil: 'commit' });
        await requested;
        expect((await preloaded).status()).toBe(200);

        const row = player.locator('#rack-row-1');
        await expect(row).toBeInViewport();
        const firstPaint = await row.boundingBox();
        expect(firstPaint.width).toBeGreaterThan(100);
        expect(firstPaint.height).toBeGreaterThan(60);
        await expect(player.getByText('Loading rack…', { exact: true })).toHaveCount(0);
        await expect(player.locator('#savedPatchLoadStatus')).toBeHidden();
        await expect(player.locator('#startButton')).toBeDisabled();
        await expect(player.locator('#patchLibrary')).toBeHidden();
        await expect(player.getByText('A rack-only sharing test.', { exact: true })).toBeHidden();

        bootstrap.resolve();
        await expect.poll(() => accountPending).toBe(true);
        await pageRackReady(player, id);
        await expect(row.locator('#module-vco')).toBeInViewport();
        expect(Math.abs((await row.boundingBox()).y - firstPaint.y)).toBeLessThanOrEqual(1);
        await expect(player.locator('#savedPatchLoadStatus')).toBeHidden();
        await expect(player.locator('#startButton')).toBeEnabled();
        expect(reads).toBe(1);
    } finally {
        bootstrap.resolve();
        account.resolve();
        await player.unrouteAll({ behavior: 'wait' });
    }
}

async function pageRackReady(page, id) {
    await page.waitForFunction(patchId => window.eurorackApp?.patchLibrary?.active?.id === patchId, id);
    await expect(page.locator('#rackView')).toBeVisible();
}
