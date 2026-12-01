import { expect } from '@playwright/test';
import sharp from 'sharp';
import { ulid } from 'ulid';

export async function openTestPatch(page, name) {
    await page.locator('[data-patch-view="tests"]').click();
    await page.getByRole('searchbox').fill(name);
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await page.locator(`.patch-entry[data-patch-name=${JSON.stringify(name)}]`).first().getByRole('button', { name: 'Open in rack', exact: true }).click();
    const discard = page.getByRole('button', { name: 'Discard changes', exact: true });
    if (await discard.isVisible()) await discard.click();
    await page.locator('#rackView').waitFor({ state: 'visible' });
}

// Musical examples remain regression fixtures, outside the product catalogue.
export async function openArchivedPatch(page, name) {
    await page.evaluate(async patchName => {
        const { ARCHIVED_DEMO_PATCHES } = await import('/js/config/factory-patches.js');
        await window.eurorackApp.loadPatchState(ARCHIVED_DEMO_PATCHES[patchName].state, { managed: true });
    }, name);
}

const state = {
    version: 3, plugins: { core: 1 }, modules: [{ id: 'osc', type: 'vco', row: 1, index: 0 }],
    params: {}, cables: [], midiMappings: {}
};

export async function withPublicPatches(request, origin, run) {
    const headers = { origin, cookie: 'eurorack-test-user=bob' };
    const png = background => sharp({ create: { width: 200, height: 80, channels: 3, background } })
        .composite([{ input: { create: { width: 60, height: 50, channels: 3, background: '#937151' } } }]).png().toBuffer();
    const upload = await request.post('/api/patch-previews', { headers, multipart: {
        state: JSON.stringify(state), image: { name: 'light.png', mimeType: 'image/png', buffer: await png('#eae6de') },
        darkImage: { name: 'dark.png', mimeType: 'image/png', buffer: await png('#161513') }
    } });
    expect(upload.status(), await upload.text()).toBe(201);
    const preview = await upload.json();
    const saved = [];
    async function publish() {
        const response = await request.post('/api/patches', { headers, data: {
            requestId: ulid(), name: 'Catalogue preload ' + ulid(), state, visibility: 'public', previewId: preview.id
        } });
        expect(response.status(), await response.text()).toBe(201);
        const record = await response.json();
        saved.push(record);
        return record;
    }
    try {
        await run(publish);
    } finally {
        for (const record of saved) {
            await request.delete('/api/patches/' + record.id, { headers, data: { expectedRevision: record.revision } });
        }
    }
}
