import { test, expect } from '@playwright/test';

async function articleAppearance(page) {
    return page.getByRole('article').evaluate(article => {
        const typography = selector => {
            const style = getComputedStyle(article.querySelector(selector));
            return {
                family: style.fontFamily, size: style.fontSize, weight: style.fontWeight,
                lineHeight: style.lineHeight, transform: style.textTransform, color: style.color
            };
        };
        const { x, width } = article.getBoundingClientRect();
        return {
            x, width, paper: getComputedStyle(document.body).backgroundColor,
            title: typography('h1'), section: typography('h2'), paragraph: typography('h2 + p')
        };
    });
}

for (const [view, width, height, dark] of [['desktop', 1440, 900, false], ['phone', 375, 812, true]]) {
    test(`legal pages match documentation typography, layout and section navigation on ${view}`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await page.goto('/docs/midi');
        const theme = page.locator('[data-theme-mode-toggle]');
        if (dark) await theme.click();
        await expect(theme).toHaveAttribute('aria-pressed', String(dark));
        const reference = await articleAppearance(page);

        for (const [path, section] of [
            ['/privacy-policy', 'Sign-in and saved data'],
            ['/terms-of-service', 'Your patches and public copies']
        ]) {
            await page.goto(path);
            await expect(theme).toHaveAttribute('aria-pressed', String(dark));
            expect(await articleAppearance(page)).toEqual(reference);
            const toc = page.getByRole('navigation', { name: 'On this page' });
            if (view === 'phone') await page.locator('summary', { hasText: 'On this page' }).click();
            const link = toc.getByRole('link', { name: section, exact: true });
            const hash = await link.getAttribute('href');
            expect(hash).toMatch(/^#.+/);
            await link.click();
            expect(new URL(page.url()).hash).toBe(hash);
            const heading = page.getByRole('article').getByRole('heading', { level: 2, name: section });
            await expect(heading).toHaveAttribute('id', hash.slice(1));
            await expect(heading).toBeInViewport({ ratio: 1 });
        }
    });
}

test('privacy and terms are public, server-rendered and linked from the instrument', async ({ browser, page }, testInfo) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const document = await context.newPage();
    try {
        const privacy = await document.goto('/privacy-policy');
        expect(privacy.status()).toBe(200);
        await expect(document.getByRole('heading', { name: 'Privacy policy', exact: true })).toBeVisible();
        await expect(document.getByRole('heading', { name: 'Sign-in and saved data' })).toBeVisible();
        await expect(document.getByRole('link', { name: 'Resend’s privacy policy' })).toBeVisible();
        await expect(document.locator('a[href="mailto:support@orderandchaos.xyz"]').first()).toBeVisible();
        await document.screenshot({ path: testInfo.outputPath('privacy-desktop.png') });
        await document.getByRole('contentinfo').locator('a[href="/terms-of-service"]').click();
        await expect(document.getByRole('heading', { name: 'Terms of service', exact: true })).toBeVisible();
        await expect(document.getByText('You retain any rights you hold in your patches.', { exact: false })).toBeVisible();
        await document.setViewportSize({ width: 360, height: 800 });
        await document.screenshot({ path: testInfo.outputPath('terms-mobile.png') });
        expect(await document.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await document.goto('/privacy-policy');
        expect(await document.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await document.screenshot({ path: testInfo.outputPath('privacy-mobile.png') });
    } finally { await context.close(); }
    await page.goto('/');
    await expect(page.locator('a[href="/privacy-policy"]').first()).toHaveText('Privacy');
    await expect(page.locator('a[href="/terms-of-service"]').first()).toHaveText('Terms');
});
