import { expect, test } from '@playwright/test';
import { MODULE_DEMOS } from '../../src/js/config/module-demos.js';
import { TEST_PATCHES } from '../../src/js/config/test-patches.js';
import { catalogueUrl } from '../../src/js/patches/catalogue-state.js';

const contentsLabels = nav => nav.locator('p, a').allTextContents();

function searchControlStyles(scope) {
    return scope.evaluate(root => {
        const result = {};
        for (const selector of ['select', 'input[type="search"]', 'button[type="submit"]']) {
            const style = getComputedStyle(root.querySelector(selector));
            result[selector] = {
                typeface: style.fontFamily.split(',')[0], fontSize: style.fontSize,
                background: style.backgroundColor, color: style.color, border: style.borderTop, padding: style.padding
            };
        }
        return result;
    });
}

test('serves the complete module-guide directory and guide text before JavaScript', async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, javaScriptEnabled: false });
    try {
        const page = await context.newPage();
        const contents = page.getByRole('navigation', { name: 'Documentation', exact: true });
        await page.goto('/docs/midi');
        const docsNav = await contentsLabels(contents);
        const moduleGuides = contents.getByRole('link', { name: 'Module guides', exact: true });
        await expect(moduleGuides).toHaveCount(1);
        const usingEurorack = contents.locator('.docs-nav-group').filter({ has: page.getByText('Using Eurorack', { exact: true }) });
        const topics = await usingEurorack.getByRole('listitem').allTextContents();
        expect(topics.slice(0, 3)).toEqual(['Start here', 'Module guides', 'MIDI input and output']);
        const startHere = usingEurorack.getByRole('link', { name: 'Start here', exact: true });
        for (const property of ['text-decoration-line', 'font-weight', 'margin-top', 'padding']) {
            const regular = await startHere.evaluate((link, property) => getComputedStyle(link).getPropertyValue(property), property);
            await expect(moduleGuides).toHaveCSS(property, regular);
        }
        await page.goto('/');
        const nav = page.getByRole('navigation', { name: 'Patch views' });
        await expect(nav.getByRole('link', { name: 'Public patches' })).toHaveAttribute('href', '/patches');
        await nav.getByRole('link', { name: 'Module demos' }).click();
        await expect(page).toHaveURL(/\/patches\/modules$/);
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Module demos');
        const directory = page.locator('#patchLibrary');
        const playable = await directory.locator('.patch-entry-actions a').evaluateAll(links =>
            [...new Set(links.map(link => new URL(link.href).searchParams.get('test')))].sort());
        expect(playable).toEqual(Object.keys(TEST_PATCHES).sort());
        await directory.getByRole('searchbox').fill('Test - Chorus');
        await directory.getByRole('button', { name: 'Search' }).click();
        await expect(directory.locator('.patch-entry')).toHaveCount(1);
        await expect(directory.locator('h3 a')).toHaveAttribute('href', '/docs/modules/chorus');
        await page.mouse.move(0, 0);
        const catalogueStyles = await searchControlStyles(directory.locator('.patch-library-controls'));
        expect((await page.goto('/docs/modules')).status()).toBe(200);
        expect(await searchControlStyles(page.getByRole('search', { name: 'Search playable demos' }))).toEqual(catalogueStyles);
        expect(await contentsLabels(contents)).toEqual(docsNav);
        await expect(contents.getByRole('link', { name: 'Module guides' })).toHaveAttribute('aria-current', 'page');
        const toc = page.getByRole('navigation', { name: 'On this page' });
        const familyLinks = await toc.getByRole('link').evaluateAll(links => links.map(link => link.hash.slice(1)));
        const families = await page.locator('article h2[id]').evaluateAll(headings => headings.map(heading => heading.id));
        expect(families.length).toBeGreaterThan(0);
        expect(familyLinks).toEqual(families);
        const links = page.locator('article a[href^="/docs/modules/"]');
        const paths = await links.evaluateAll(elements => elements.map(element => element.getAttribute('href')));
        expect(paths.sort()).toEqual(MODULE_DEMOS.map(guide => '/docs/modules/' + guide.id).sort());
        await page.locator('a[href="/docs/modules/granulita"]').click();
        const guide = MODULE_DEMOS.find(guide => guide.id === 'granulita');
        await expect(page.locator('h1')).toHaveCount(1);
        await expect(page.locator('h1')).toHaveText(guide.title);
        await expect(page.locator('main[data-content-page]')).toHaveAttribute('data-page-title', guide.title + ' · Eurorack');
        expect(await contentsLabels(contents)).toEqual(docsNav);
        await expect(contents.getByRole('link', { name: 'Module guides' })).toHaveAttribute('aria-current', 'location');
        await expect(toc.getByRole('link', { name: 'Try the patch' })).toHaveAttribute('href', '#try-the-patch');
        await expect(page.locator('.docs-intro')).toHaveText(guide.intro);
        await expect(page.getByRole('link', { name: 'Open in rack' })).toHaveAttribute('href', /\?test=/);
        await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://eurorackjs.orderandchaos.xyz/docs/modules/granulita');
        expect((await page.goto('/docs/modules/no-such-guide')).status()).toBe(404);
    } finally {
        await context.close();
    }
});

test('finds a module by family and name, reads its guide and returns to the filtered directory', async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 375, height: 780 });
    await page.goto('/docs/modules');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Module guides');
    await expect(page.locator('.docs-menu')).not.toHaveAttribute('open');
    await page.locator('.docs-toc summary').click();
    await page.getByRole('navigation', { name: 'On this page' }).locator('a[href="#family-effect"]').click();
    await expect(page).toHaveURL(/#family-effect$/);
    await expect(page.locator('article #family-effect')).toBeInViewport();
    await page.locator('[data-theme-mode-toggle]').click();
    await expect(page.locator('body')).toHaveClass(/theme-dark/);
    const form = page.getByRole('search', { name: 'Search playable demos' });
    const ink = await page.locator('article').evaluate(article => getComputedStyle(article).color);
    for (const role of ['combobox', 'searchbox', 'button']) {
        const control = form.getByRole(role);
        await expect(control).toHaveCSS('color', ink);
        const { x, width } = await control.boundingBox();
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x + width).toBeLessThanOrEqual(375);
    }
    await page.getByRole('combobox', { name: 'Module family' }).selectOption('effect');
    await page.getByRole('searchbox').fill('shimmer');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    const directory = catalogueUrl({ view: 'tests', category: 'effect', query: 'shimmer' }, baseURL);
    await expect(page).toHaveURL(directory);
    const card = page.locator('[data-module-guide="shimmer"]');
    await card.getByRole('heading').getByRole('link').click();
    await expect(page).toHaveURL(/\/docs\/modules\/shimmer$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Shimmer reverb');
    const preview = page.locator('.docs-demo img');
    await expect.poll(() => preview.evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);
    await page.goBack();
    await expect(page).toHaveURL(directory);
    await expect(page.getByRole('combobox', { name: 'Module family' })).toHaveValue('effect');
    await expect(card).toBeVisible();
});

test('opens the illustrated demo from a directly loaded guide', async ({ page }, testInfo) => {
    await page.goto('/docs/modules/vco');
    await expect(page.locator('.docs-intro')).toContainText('oscillator');
    expect(await page.evaluate(() => Boolean(window.eurorackApp))).toBe(false);
    await page.screenshot({ path: testInfo.outputPath('oscillator-guide.png') });
    await page.getByRole('link', { name: 'Open in rack' }).click();
    await expect(page).toHaveTitle('Test - VCO Only · Eurorack');
    const demoUrl = page.url();
    expect(new URL(demoUrl).searchParams.get('test')).toBe('Test - VCO Only');
    await page.reload();
    await expect(page.locator('#module-vco')).toBeVisible();
    await expect(page.locator('#module-vca')).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/\/docs\/modules\/vco$/);
    await page.goForward();
    await expect(page).toHaveURL(demoUrl);
    await expect(page.locator('#module-vco')).toBeVisible();
});

test('submits a module-guide directory search while the current rack plays', async ({ page }) => {
    await page.goto('/?test=Test+-+VCO+Only');
    await expect(page.locator('#module-vco')).toBeVisible();
    await page.locator('#startButton').click();
    await page.evaluate(() => { window.playingContext = window.eurorackApp.host.audioCtx; });
    await page.getByRole('link', { name: 'Module demos', exact: true }).click();
    await page.locator('[data-module-guide="adsr"] h3 a').click();
    const content = page.locator('#contentView');
    const contents = content.getByRole('navigation', { name: 'Documentation', exact: true });
    await contents.getByRole('link', { name: 'Module guides' }).click();
    await expect(page).toHaveURL(/\/docs\/modules$/);
    await expect(contents.getByRole('link', { name: 'Start here' })).toHaveAttribute('href', '/docs');
    await expect(content.getByRole('navigation', { name: 'On this page' }).locator('a[href="#family-effect"]')).toBeVisible();
    await content.getByRole('combobox', { name: 'Module family' }).selectOption('effect');
    await content.getByRole('searchbox').fill('shimmer');
    await content.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(page.locator('[data-patch-source="test"][data-module-guide="shimmer"]')).toBeVisible();
    expect(await page.evaluate(() => window.playingContext?.state === 'running' && window.playingContext === window.eurorackApp.host.audioCtx)).toBe(true);
    await page.goBack();
    await expect(content.getByRole('heading', { name: 'Module guides', exact: true })).toBeVisible();
});

test('keeps the current rack while reading and asks before replacing an edited patch', async ({ page }) => {
    await page.goto('/?test=Test+-+VCO+Only');
    await expect(page).toHaveTitle('Test - VCO Only · Eurorack');
    await page.evaluate(() => window.eurorackApp.setParam('vco', 'fine', 2));
    await page.getByRole('link', { name: 'Module demos', exact: true }).click();
    await page.goBack();
    await expect(page.locator('#module-vco')).toBeVisible();
    expect(await page.evaluate(() => window.eurorackApp.host.serializePatch().params.vco.fine)).toBe(2);
    await page.goForward();
    await page.locator('[data-module-guide="adsr"] h3 a').click();
    await page.getByRole('link', { name: 'Open in rack' }).click();
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page).toHaveURL(/\/docs\/modules\/adsr$/);
    expect(await page.evaluate(() => window.eurorackApp.host.serializePatch().params.vco.fine)).toBe(2);
    await page.getByRole('link', { name: 'Open in rack' }).click();
    await page.getByRole('button', { name: 'Discard changes', exact: true }).click();
    await expect(page).toHaveTitle('Test - ADSR Envelope · Eurorack');
    await expect(page.locator('#module-adsr')).toBeVisible();
    await page.evaluate(() => window.eurorackApp.setParam('adsr', 'attack', 0.9));
    await page.goBack();
    await expect(page).toHaveURL(/\/docs\/modules\/adsr$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/patches\/modules$/);
    await page.goBack();
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page).toHaveURL(/\/patches\/modules$/);
    expect(await page.evaluate(() => window.eurorackApp.host.serializePatch().params.adsr.attack)).toBe(0.9);
    await page.goBack();
    await page.getByRole('dialog').getByRole('button', { name: 'Discard changes', exact: true }).click();
    await expect(page).toHaveTitle('Test - VCO Only · Eurorack');
});

test('fits a long panel reference on a phone and switches the demo image with the theme', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 780 });
    await page.goto('/docs/modules/ensemble-vco');
    const preview = page.locator('.docs-demo img');
    await expect.poll(() => preview.evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath('ensemble-guide-phone.png') });
    const light = await preview.evaluate(img => img.currentSrc);
    await page.locator('[data-theme-mode-toggle]').click();
    await expect.poll(() => preview.evaluate(img => img.currentSrc)).not.toBe(light);
    await expect(page.getByRole('link', { name: 'Open in rack' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});
