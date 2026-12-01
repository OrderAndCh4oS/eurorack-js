import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { writeStaticPageManifest, staticPageCacheControl } from '../../scripts/lib/static-page-manifest.mjs';

const pagePolicy = 'public, max-age=0, stale-while-revalidate=86400';
const manifestPolicy = 'public, max-age=0, must-revalidate';
const preview = char => char.repeat(64) + '.webp';

describe('build-time static page manifest', () => {
    it('hashes the served bytes in priority order and includes only docs, module demos and their first-page preview pairs', async () => {
        const out = await mkdtemp(join(tmpdir(), 'static-pages-'));
        try {
            const pages = ['/patches/modules', '/docs', '/docs/modules', '/docs/midi', '/docs/modules/vco'];
            for (const path of [...pages, '/patch-library-mine', '/patches', '/private', '/docs/index', '/patches/secret']) {
                const file = join(out, path + '.html');
                await mkdir(dirname(file), { recursive: true });
                await writeFile(file, '<!-- final preload assets -->\r\n' + path + ' β');
            }
            const demos = Array.from({ length: 25 }, () => ({}));
            demos[0] = { thumbnail: preview('a'), darkThumbnail: preview('b') };
            demos[1] = { thumbnail: '../private.webp' };
            demos[23] = { thumbnail: preview('c') };
            demos[24] = { thumbnail: preview('d') };
            const manifest = () => readFile(join(out, 'static-page-manifest.json'), 'utf8').then(JSON.parse);
            await writeStaticPageManifest(out, demos);
            const first = await manifest();
            expect(Object.keys(first.pages)).toEqual(pages);
            for (const path of pages) {
                const bytes = await readFile(join(out, path + '.html'));
                expect(first.pages[path]).toBe(createHash('sha256').update(bytes).digest('hex'));
            }
            expect(first.demoThumbnails).toEqual([
                { light: '/patch-previews/' + preview('a'), dark: '/patch-previews/' + preview('b') },
                { light: '/patch-previews/' + preview('c'), dark: '/patch-previews/' + preview('c') }
            ]);
            await writeFile(join(out, 'docs/midi.html'), 'Rebuilt guide');
            await writeStaticPageManifest(out, demos);
            const second = await manifest();
            expect(second.pages['/docs/midi']).not.toBe(first.pages['/docs/midi']);
            expect({ ...second.pages, '/docs/midi': first.pages['/docs/midi'] }).toEqual(first.pages);
        } finally { await rm(out, { recursive: true, force: true }); }
    });

    it('matches local and Vercel cache rules and keeps filtered or personal catalogues out of the warmable routes', async () => {
        const config = JSON.parse(await readFile('vercel.json', 'utf8'));
        const policy = path => staticPageCacheControl(new URL(path, 'https://rack.example'));
        for (const path of ['/docs', '/docs/midi', '/docs/modules/vco', '/patches/modules']) expect(policy(path)).toBe(pagePolicy);
        for (const path of ['/', '/patches', '/patches?view=mine', '/patches?view=tests&q=drums', '/patches/modules?category=source',
            '/patches/modules?cursor=123', '/patches/modules?q=midi', '/api/patches', '/patch-library-mine.html']) expect(policy(path)).toBeUndefined();
        expect(policy('/static-page-manifest.json')).toBe(manifestPolicy);
        for (const [path, expected] of [['/docs/:path*', pagePolicy], ['/patches/modules', pagePolicy], ['/static-page-manifest.json', manifestPolicy]]) {
            const rule = config.headers.find(rule => rule.source === path);
            expect(rule.headers).toContainEqual({ key: 'Cache-Control', value: expected });
            // A separate CDN policy lets browsers receive Vercel's custom SWR directive.
            expect(rule.headers.some(header => header.key === 'Vercel-CDN-Cache-Control')).toBe(true);
        }
        expect(config.headers.find(rule => rule.source === '/patches/modules').missing.map(item => item.key)).toEqual(['q', 'category', 'cursor']);
        expect(config.rewrites.find(rule => rule.source === '/patches' && !rule.has)?.destination).toBe('/api/site?__path=/patches');
    });
});
