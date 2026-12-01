import { expect, test } from '@playwright/test';

test('a confirmed save updates both lists, previews and the playable rack before background reads finish', async ({ page, context, baseURL }) => {
    test.setTimeout(90000);
    const origin = new URL(baseURL).origin;
    expect(new URL(origin).hostname).toBe('127.0.0.1');
    await context.addCookies([{ name: 'eurorack-test-user', value: 'alice', url: origin }]);
    await page.goto('/?test=Test+-+VCO+Only');
    const pitch = page.locator('#module-vco .knob[data-param="coarse"]');
    await expect(pitch).toBeVisible();
    await page.waitForFunction(() => !!window.eurorackApp?.patchLibrary?.user);
    const name = 'Cache study ' + Date.now();
    const updatedName = name + ' revised';
    const dialog = page.getByRole('dialog');
    const tab = view => page.locator('a[data-patch-view="' + view + '"]');
    const write = (path, method) => page.waitForResponse(response =>
        new URL(response.url()).pathname === path && response.request().method() === method);
    let saved;
    const release = Promise.withResolvers();
    try {
        await page.locator('#savePatchCopy').click();
        await dialog.getByLabel('Save to').selectOption('cloud');
        await dialog.getByLabel('Patch name', { exact: true }).fill(name);
        const created = write('/api/patches', 'POST');
        await dialog.getByRole('button', { name: 'Save copy', exact: true }).click();
        saved = await (await created).json();
        await expect(dialog).toHaveCount(0);
        const id = saved.id;
        const path = '/api/patches/' + id;
        const card = page.locator('.patch-entry[data-patch-id="' + id + '"]');
        await tab('mine').click();
        await expect(card.getByRole('heading', { name, exact: true })).toBeVisible();
        const oldThumbnail = await card.locator('img').getAttribute('src');
        await tab('public').click();
        await expect(page.locator('#patchLibrary')).toHaveAttribute('aria-busy', 'false');
        await expect(card).toHaveCount(0);
        await tab('rack').click();
        await pitch.press('End');

        // Keep the HTTP responses pending so the saved body and both card
        // projections must come from the acknowledgement inside this tab.
        const reads = [];
        await page.route(url => ['/api/patches', '/api/public-patches', path].includes(url.pathname), async route => {
            if (route.request().method() === 'GET') {
                reads.push(new URL(route.request().url()).pathname);
                await release.promise;
            }
            await route.continue();
        });
        await page.locator('#savePatch').click();
        await dialog.getByLabel('Patch name', { exact: true }).fill(updatedName);
        await dialog.getByLabel('Visibility').selectOption('public');
        const published = write(path, 'PUT');
        await dialog.getByRole('button', { name: 'Save', exact: true }).click();
        const before = saved;
        saved = await (await published).json();
        expect(saved.revision).toBe(before.revision + 1);
        expect(saved.images.thumbnail).not.toBe(oldThumbnail);
        expect(saved.state.params.vco.coarse).not.toBe(before.state.params.vco.coarse);
        await expect(dialog).toHaveCount(0);

        for (const [view, listPath] of [['mine', '/api/patches'], ['public', '/api/public-patches']]) {
            await tab(view).click();
            await expect.poll(() => reads.includes(listPath)).toBe(true);
            await expect(card.getByRole('heading', { name: updatedName, exact: true })).toBeVisible();
            await expect(card).toHaveAttribute('data-patch-revision', String(saved.revision));
            await expect(card.locator('img')).toHaveAttribute('src', saved.images.thumbnail);
            await expect(card.getByRole('button', { name: 'Make private' })).toBeVisible();
            await expect(card.getByRole('button', { name: 'Delete', exact: true })).toBeVisible();
        }
        await card.getByRole('button', { name: 'Open in rack' }).click();
        await expect(page).toHaveURL(origin + '/patches/' + id);
        await expect(page.locator('#rackView')).toBeVisible();
        await expect(pitch).toHaveAttribute('data-value', String(saved.state.params.vco.coarse));
        expect(reads).not.toContain(path);

        await tab('public').click();
        const hidden = write(path + '/visibility', 'PUT');
        await card.getByRole('button', { name: 'Make private' }).click();
        saved = await (await hidden).json();
        expect(saved.visibility).toBe('private');
        await expect(card).toHaveCount(0);
        await tab('mine').click();
        await expect(card).toHaveAttribute('data-patch-revision', String(saved.revision));
        await expect(card.getByRole('button', { name: 'Make public' })).toBeVisible();
        expect(reads).not.toContain(path);
    } finally {
        release.resolve();
        await page.unrouteAll({ behavior: 'wait' });
        if (saved?.id) await context.request.delete('/api/patches/' + saved.id, {
            headers: { origin }, data: { expectedRevision: saved.revision }
        });
    }
});
