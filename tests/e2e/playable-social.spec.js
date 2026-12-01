import { createHash } from 'node:crypto';
import { expect, test } from '@playwright/test';
import sharp from 'sharp';
import { DOCS_PAGES } from '../../scripts/docs-manifest.mjs';
import { MODULE_DEMOS } from '../../src/js/config/module-demos.js';
import { TEST_PATCHES } from '../../src/js/config/test-patches.js';
import socialCards from '../../src/social-cards/manifest.json' with { type: 'json' };
import { siteOrigin } from '../../server/rendering/sitemaps.js';

const demoUrl = name => '/?' + new URLSearchParams({ test: name });

test('every playable rack and guide serves a single matching card to a crawler', async ({ request, page }) => {
    test.setTimeout(120000);
    const routes = [
        ['/?demo=introduction', 'Introduction'],
        ...Object.keys(TEST_PATCHES).map(name => [demoUrl(name), name]),
        ...DOCS_PAGES.map(({ path, title }) => [path, title]),
        ['/docs/modules', 'Module guides'],
        ...MODULE_DEMOS.map(({ id, title }) => ['/docs/modules/' + id, title])
    ];
    const images = new Set();
    for (const [path, title] of routes) {
        const response = await request.get(path, { headers: { 'user-agent': 'Twitterbot/1.0' } });
        expect(response.status(), path).toBe(200);
        const html = await response.text();
        for (const tag of ['<title>', '<link rel="canonical"', '<meta property="og:title"', '<meta property="og:image"',
            '<meta name="twitter:title"', '<meta name="twitter:image"', '<meta name="twitter:description"']) {
            expect(html.split(tag).length - 1, path + ' ' + tag).toBe(1);
        }
        // Parse the raw response in an inert document, without running its app.
        const card = await page.evaluate(source => {
            const doc = new DOMParser().parseFromString(source, 'text/html');
            const meta = key => doc.head.querySelector(`meta[property="${key}"],meta[name="${key}"]`)?.content;
            return {
                canonical: doc.head.querySelector('link[rel=canonical]')?.href, url: meta('og:url'),
                title: doc.title, ogTitle: meta('og:title'), twitterTitle: meta('twitter:title'),
                description: meta('description'), ogDescription: meta('og:description'), twitterDescription: meta('twitter:description'),
                image: meta('og:image'), twitterImage: meta('twitter:image'), type: meta('twitter:card')
            };
        }, html);
        expect(card.canonical, path).toBe(siteOrigin + path);
        expect(card.url, path).toBe(card.canonical);
        expect(card.title, path).toBe(title + ' · Eurorack');
        expect(card.ogTitle, path).toBe(card.title);
        expect(card.twitterTitle, path).toBe(card.title);
        expect(card.description, path).toBeTruthy();
        expect(card.ogDescription, path).toBe(card.description);
        expect(card.twitterDescription, path).toBe(card.description);
        expect(card.type, path).toBe('summary_large_image');
        expect(card.twitterImage, path).toBe(card.image);
        expect(card.image, path).toMatch(/^https:\/\/eurorackjs\.orderandchaos\.xyz\/social-cards\/[a-f0-9]{64}\.png$/);
        expect(images.has(card.image), path + ' reused another page’s artwork').toBe(false);
        images.add(card.image);

        const image = await request.get(new URL(card.image).pathname);
        expect(image.status(), path).toBe(200);
        expect(image.headers()['content-type'], path).toContain('image/png');
        const bytes = await image.body();
        expect(new URL(card.image).pathname, path).toBe('/social-cards/' + createHash('sha256').update(bytes).digest('hex') + '.png');
        const { info } = await sharp(bytes).raw().toBuffer({ resolveWithObject: true });
        expect([info.width, info.height], path).toEqual([1200, 630]);
    }
});

test('keeps the original artwork for the empty rack, unknown selectors, and Introduction page', async ({ request }) => {
    for (const [path, canonical] of [['/', '/'], ['/?new=1', '/'], ['/?test=Unknown', '/'], ['/?demo=Unknown', '/'], ['/introduction', '/introduction']]) {
        const response = await request.get(path, { headers: { 'user-agent': 'Twitterbot/1.0' } });
        expect(response.status(), path).toBe(200);
        const html = await response.text();
        const image = siteOrigin + socialCards.cards[canonical].url;
        expect(html, path).toContain(`<meta name="twitter:image" content="${image}">`);
        expect(html, path).toContain(`<meta property="og:image" content="${image}">`);
        expect(html, path).toContain(`<link rel="canonical" href="${siteOrigin}${canonical}">`);
    }
});

test('preserves demo metadata through hydration, rack navigation and direct static filenames', async ({ page }) => {
    const path = demoUrl('Test - VCO Only');
    await page.goto('/playable-demos/vco-only.html');
    await expect(page).toHaveURL(url => url.pathname + url.search === path);
    await expect(page.locator('#module-vco')).toBeVisible();
    const canonical = page.locator('head link[rel=canonical]');
    const twitter = page.locator('head meta[name="twitter:image"]');
    await expect(canonical).toHaveAttribute('href', siteOrigin + path);
    const original = await twitter.getAttribute('content');
    await page.getByRole('link', { name: 'Docs', exact: true }).click();
    await expect(canonical).toHaveAttribute('href', siteOrigin + '/docs');
    await page.getByRole('link', { name: 'Rack', exact: true }).click();
    await expect(canonical).toHaveAttribute('href', siteOrigin + path);
    await expect(twitter).toHaveAttribute('content', original);
    await page.goto('/?demo=introduction');
    await expect(page.locator('#module-clock')).toBeVisible();
    await expect(canonical).toHaveAttribute('href', siteOrigin + '/?demo=introduction');
    await expect(twitter).not.toHaveAttribute('content', original);
});
