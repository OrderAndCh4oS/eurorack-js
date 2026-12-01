import { createHash, webcrypto } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { getStaticPages } from '../../src/js/patches/static-pages.js';

const digest = value => createHash('sha256').update(value).digest('hex');

function browser(fetch) {
    const win = Object.assign(new EventTarget(), {
        fetch, localStorage, crypto: webcrypto, requestIdleCallback: queueMicrotask,
        location: new URL('https://eurorack.invalid/')
    });
    const doc = Object.assign(new EventTarget(), { defaultView: win, readyState: 'complete' });
    return getStaticPages(doc);
}

afterEach(() => localStorage.clear());

it('rechecks the manifest between visits and retries only changed or mismatched files', async () => {
    const pages = { '/docs': digest('Index'), '/docs/webmcp': digest('First') };
    let guide = 'First';
    const fetch = vi.fn(async path => path === '/static-page-manifest.json'
        ? Response.json({ pages }) : new Response(path === '/docs' ? 'Index' : guide));
    const requests = () => fetch.mock.calls.map(([path]) => path);
    await browser(fetch).preload();
    expect(requests()).toEqual(['/static-page-manifest.json', '/docs', '/docs/webmcp']);
    fetch.mockClear();
    await browser(fetch).preload();
    expect(requests()).toEqual(['/static-page-manifest.json']);

    // During rollout an older edge response may still arrive for the new manifest.
    pages['/docs/webmcp'] = digest('Second');
    for (const content of ['First', 'Second']) {
        guide = content;
        fetch.mockClear();
        await browser(fetch).preload();
        expect(requests()).toEqual(['/static-page-manifest.json', '/docs/webmcp']);
    }
    fetch.mockClear();
    await browser(fetch).preload();
    expect(requests()).toEqual(['/static-page-manifest.json']);
});

it('shares a foreground read, serves cached HTML without a network lookup, and forgets removed guides', async () => {
    const deferred = Promise.withResolvers();
    const fetch = vi.fn().mockReturnValueOnce(deferred.promise);
    const loader = browser(fetch);
    const reads = [loader.read('/docs'), loader.read('/docs')];
    expect(fetch).toHaveBeenCalledTimes(1);
    deferred.resolve(new Response('Guide'));
    expect(await Promise.all(reads)).toEqual(['Guide', 'Guide']);
    fetch.mockResolvedValueOnce(new Response('Guide'));
    expect(await loader.cached('/docs')).toBe('Guide');
    expect(fetch).toHaveBeenLastCalledWith('/docs', { cache: 'only-if-cached', mode: 'same-origin' });
    fetch.mockResolvedValueOnce(new Response(null, { status: 410 }));
    await expect(loader.read('/docs')).rejects.toMatchObject({ status: 410 });
    expect(await loader.cached('/docs')).toBeNull();
    await expect(loader.read('/api/patches')).rejects.toThrow('Unknown static page');
    expect(fetch).toHaveBeenCalledTimes(3);
});
