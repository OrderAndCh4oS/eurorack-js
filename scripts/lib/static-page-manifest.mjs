import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CATALOGUE_PAGE_SIZE } from '../../src/js/patches/catalogue-state.js';

const docsPage = /^\/docs(?:\/(?!index$)[a-z0-9-]+|\/modules\/[a-z0-9-]+)?$/;
const firstPages = ['/patches/modules', '/docs', '/docs/modules'];
const demoFilters = ['q', 'category', 'cursor'];
const previewName = /^[a-f0-9]{64}\.webp$/;

export const pageDigest = bytes => createHash('sha256').update(bytes).digest('hex');

export function staticPageCacheControl(url) {
    if (url.pathname === '/static-page-manifest.json') return 'public, max-age=0, must-revalidate';
    if (docsPage.test(url.pathname) || (url.pathname === '/patches/modules' && !demoFilters.some(key => url.searchParams.has(key)))) {
        return 'public, max-age=0, stale-while-revalidate=86400';
    }
}

export async function writeStaticPageManifest(out, demos) {
    const others = (await readdir(join(out, 'docs'), { recursive: true }))
        .filter(file => file.endsWith('.html'))
        .map(file => '/docs/' + file.slice(0, -5))
        .filter(path => docsPage.test(path) && !firstPages.includes(path))
        .sort();
    const pages = Object.fromEntries(await Promise.all([...firstPages, ...others].map(async path =>
        [path, pageDigest(await readFile(join(out, path + '.html')))])));
    const demoThumbnails = demos.slice(0, CATALOGUE_PAGE_SIZE)
        .filter(demo => previewName.test(demo.thumbnail))
        .map(({ thumbnail, darkThumbnail }) => ({
            light: '/patch-previews/' + thumbnail,
            dark: '/patch-previews/' + (previewName.test(darkThumbnail) ? darkThumbnail : thumbnail)
        }));
    await writeFile(join(out, 'static-page-manifest.json'), JSON.stringify({ pages, demoThumbnails }));
}
