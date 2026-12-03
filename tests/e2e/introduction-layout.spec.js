import { expect, test } from '@playwright/test';
import { writeFile } from 'node:fs/promises';

const imagePattern = /\/patch-previews\/introduction\/[a-f0-9]{64}\.webp$/;

async function geometry(page) {
    return page.evaluate(() => {
        const selectors = ['.marketing-hero', '.marketing-hero-copy', '.marketing-rack', '.marketing-rack img', '.marketing-module-strip'];
        return Object.fromEntries(selectors.map(selector => {
            const { x, y, width, height } = document.querySelector(selector).getBoundingClientRect();
            return [selector, { x, y, width, height }];
        }));
    });
}

const viewports = {
    phone: { width: 390, height: 844 },
    tablet: { width: 820, height: 1180 },
    desktop: { width: 1440, height: 900 }
};
for (const [size, viewport] of Object.entries(viewports)) {
    for (const view of ['direct', 'in-rack']) {
        test(`${size} ${view} Introduction reserves its final hero layout while the preview downloads`, async ({ page }, info) => {
            await page.setViewportSize(viewport);
            const image = page.locator('.marketing-rack img');
            const release = Promise.withResolvers();
            const requested = Promise.withResolvers();
            await page.route(imagePattern, async route => {
                requested.resolve();
                await release.promise;
                await route.continue();
            });
            try {
                if (view === 'direct') await page.goto('/introduction', { waitUntil: 'domcontentloaded' });
                else {
                    await page.goto('/?test=Test+-+VCO+Only');
                    await expect(page.locator('#module-vco')).toBeVisible();
                    const introduction = page.locator('[data-content-view="introduction"]');
                    if (!await introduction.isVisible()) await page.locator('#playerLibrary').click();
                    await introduction.click();
                }
                await expect(page.locator('#marketing-title')).toBeVisible();
                await requested.promise;
                await page.evaluate(() => document.fonts.ready);
                expect(await image.evaluate(el => el.naturalWidth)).toBe(0);
                const pending = await geometry(page);
                release.resolve();
                await image.evaluate(el => el.decode());
                const ready = await geometry(page);
                await writeFile(info.outputPath('hero-geometry.json'), JSON.stringify({ pending, ready }, null, 2));
                for (const selector of Object.keys(ready)) {
                    for (const prop of ['x', 'y', 'width', 'height']) {
                        expect(Math.abs(pending[selector][prop] - ready[selector][prop]), selector + ' ' + prop).toBeLessThanOrEqual(1);
                    }
                }
            } finally {
                release.resolve();
            }
        });
    }
}

test('the title and tagline keep their size when the heading font arrives', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const release = Promise.withResolvers();
    await page.route(/\/fonts\/space-grotesk-bold-latin\.[a-f0-9]+\.woff2$/, async route => {
        await release.promise;
        await route.continue();
    });
    const textBounds = () => page.evaluate(() => [...document.querySelectorAll('#marketing-title, .marketing-tagline span')].map(node => {
        const range = document.createRange();
        range.selectNodeContents(node);
        const { width, height, y } = range.getBoundingClientRect();
        return { width, height, y };
    }));
    try {
        await page.goto('/introduction', { waitUntil: 'domcontentloaded' });
        await page.locator('.marketing-rack img').evaluate(img => img.decode());
        const localBold = await page.evaluate(async () => {
            const probe = new FontFace('Test local bold', 'local("Arial Bold"), local("Arial-BoldMT"), local("Liberation Sans Bold")');
            try { await probe.load(); return true; } catch { return false; }
        });
        test.skip(!localBold, 'This browser has none of the local metric-compatible fallback fonts.');
        expect(await page.evaluate(() => document.fonts.check('700 40px "Space Grotesk"'))).toBe(false);
        await page.evaluate(() => document.fonts.load('700 40px "Introduction heading fallback"'));
        const before = await textBounds();
        release.resolve();
        await page.evaluate(() => document.fonts.ready);
        expect(await page.evaluate(() => document.fonts.check('700 40px "Space Grotesk"'))).toBe(true);
        const after = await textBounds();
        expect(after).toHaveLength(3);
        for (let i = 0; i < after.length; i++) {
            // size-adjust: 90.5% centers EURORACKJS (-3.3 px) and MODULAR (+3.5 px) unhinted,
            // while FreeType integer glyph rounding on Linux adds ~4 px to EURORACKJS (8 px vs ~43 px unadjusted).
            expect(Math.abs(after[i].width - before[i].width), `word ${i} width (${before[i].width} -> ${after[i].width})`).toBeLessThanOrEqual(10);
            expect(Math.abs(after[i].height - before[i].height), `word ${i} height`).toBeLessThanOrEqual(1);
            expect(Math.abs(after[i].y - before[i].y), `word ${i} y`).toBeLessThanOrEqual(1);
        }
    } finally {
        release.resolve();
    }
});
