import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { playableFile, playableRewrites } from '../../scripts/playable-demo-pages.mjs';
import { playablePatchAt } from '../../src/js/site/playable-demos.js';

it('routes the same exact query values to static files in Vercel and in the player', async () => {
    const config = JSON.parse(await readFile('vercel.json', 'utf8'));
    const rewrites = playableRewrites();
    const fallback = { source: '/', destination: '/rack-home.html' };
    expect(config.rewrites.filter(rule => rule.source === '/')).toEqual([...rewrites, fallback]);
    expect(new Set(rewrites.map(rule => rule.destination)).size).toBe(rewrites.length);
    const root = path => new URL(path, 'https://rack.example');
    const select = url => rewrites.find(({ has: [condition] }) =>
        url.searchParams.get(condition.key) === condition.value.eq)?.destination ?? fallback.destination;
    for (const { has: [condition], destination } of rewrites) {
        const url = root('/?' + new URLSearchParams({ [condition.key]: condition.value.eq, utm_source: 'share' }));
        expect(select(url)).toBe(destination);
        expect(playableFile(playablePatchAt(url))).toBe(destination);
    }
    for (const path of ['/', '/?new=1', '/?test=constructor', '/?test=Test+-+Missing', '/?demo=unknown']) {
        expect(select(root(path))).toBe(fallback.destination);
        expect(playablePatchAt(root(path))).toBeNull();
    }
    expect(select(root('/?test=Test+-+VCO+Only&demo=introduction'))).toBe('/playable-demos/introduction.html');
});
