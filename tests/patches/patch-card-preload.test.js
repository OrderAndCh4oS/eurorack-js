import { afterEach, expect, it, vi } from 'vitest';
import { setupPatchCardPreload } from '../../src/js/patches/patch-card-preload.js';

let disconnect;
afterEach(() => { disconnect?.(); document.body.replaceChildren(); vi.useRealTimers(); });

it('warms precisely the rendered cloud row, then explicit card intent across rerenders', async () => {
    vi.useFakeTimers();
    const cloud = { preloadPatchId: vi.fn(), reconcilePatchList: vi.fn() };
    const surface = document.createElement('section');
    const grid = document.createElement('div'); grid.className = 'patch-grid';
    surface.append(grid); document.body.append(surface);
    let scrollOffset = 0;
    const add = (id, top) => {
        const card = document.createElement('article');
        card.className = 'patch-entry'; card.dataset.patchSource = 'cloud';
        card.dataset.patchId = id; card.dataset.patchRevision = '3';
        card.getBoundingClientRect = () => ({ top: top - scrollOffset, bottom: top - scrollOffset + 170, width: 300 });
        const link = document.createElement('a'); link.href = '/patches/' + id;
        card.append(link); grid.append(card);
        return link;
    };
    const names = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth'];
    names.forEach(name => add(name, 1000));
    const seventh = add('seventh', 1200);
    disconnect = setupPatchCardPreload(surface, cloud);
    expect(setupPatchCardPreload(surface, cloud)).toBe(disconnect);
    await vi.advanceTimersByTimeAsync(20);
    expect(cloud.preloadPatchId).not.toHaveBeenCalled();
    scrollOffset = 920;
    surface.dispatchEvent(new Event('scroll'));
    await vi.advanceTimersByTimeAsync(20);
    expect(cloud.preloadPatchId.mock.calls).toEqual(names.map(name => [name, 3, 'row']));
    seventh.focus();
    expect(cloud.preloadPatchId).toHaveBeenLastCalledWith('seventh', 3, 'intent');
    cloud.preloadPatchId.mockClear();
    const eighth = add('eighth', 1200);
    eighth.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }));
    await vi.advanceTimersByTimeAsync(110);
    expect(cloud.preloadPatchId.mock.calls).toEqual([['eighth', 3, 'intent']]);
    surface.hidden = true;
    eighth.dispatchEvent(new Event('focusin', { bubbles: true }));
    await vi.advanceTimersByTimeAsync(20);
    expect(cloud.preloadPatchId).toHaveBeenCalledOnce();
});
