import { openTestPatch } from './patch-library-helpers.js';
import { expect, test } from '@playwright/test';

test('toggles cable opacity beside Clear Cables without changing connections', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => window.eurorackApp?.host);
    await openTestPatch(page, 'Test - Chorus');
    await page.waitForFunction(() => window.eurorackApp.state.getModule('chorus'));

    const toggle = page.locator('#cableOpacityToggle');
    const cables = page.locator('#cable-svg .cable');
    const before = await page.evaluate(() => structuredClone(window.eurorackApp.state.cables));
    expect(await toggle.evaluate(element => element.previousElementSibling?.id)).toBe('clearCables');
    await expect(page.locator('#toolbar #cableOpacityToggle')).toBeVisible();
    await expect(toggle).toHaveText('Cables: Full');
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(cables.first()).toHaveCSS('opacity', '1');

    const dragSource = page.locator('.jack.output[data-module="vco"][data-port="triangle"]');
    const dragSourceBox = await dragSource.boundingBox();
    await page.mouse.move(
        dragSourceBox.x + dragSourceBox.width / 2,
        dragSourceBox.y + dragSourceBox.height / 2
    );
    await page.mouse.down();

    await expect(page.locator('body')).toHaveClass(/cable-drag-active/);
    await expect(page.locator('#cable-svg .cable-preview')).toHaveCSS('opacity', '1');
    await expect(
        page.locator('#cable-svg .cable:not(.cable-preview):not(.cable-detached)').first()
    ).toHaveCSS('opacity', '0.25');

    await page.keyboard.press('Escape');
    await page.mouse.up();

    await expect(page.locator('body')).not.toHaveClass(/cable-drag-active/);
    await expect(cables.first()).toHaveCSS('opacity', '1');

    await toggle.click();

    await expect(toggle).toHaveText('Cables: Dim');
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('body')).toHaveClass(/cables-dimmed/);
    await expect(cables.first()).toHaveCSS('opacity', '0.25');
    expect(await page.evaluate(() => window.eurorackApp.state.cables)).toEqual(before);

    await dragSource.scrollIntoViewIfNeeded();
    const dimDragSourceBox = await dragSource.boundingBox();
    await page.mouse.move(
        dimDragSourceBox.x + dimDragSourceBox.width / 2,
        dimDragSourceBox.y + dimDragSourceBox.height / 2
    );
    await page.mouse.down();
    await expect(page.locator('#cable-svg .cable-preview')).toHaveCSS('opacity', '1');
    await expect(
        page.locator('#cable-svg .cable:not(.cable-preview):not(.cable-detached)').first()
    ).toHaveCSS('opacity', '0.25');
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(cables.first()).toHaveCSS('opacity', '0.25');

    await toggle.click();

    await expect(toggle).toHaveText('Cables: Full');
    await expect(cables.first()).toHaveCSS('opacity', '1');
    expect(await page.evaluate(() => window.eurorackApp.state.cables)).toEqual(before);
});

test('connected cable ends can be preserved, moved, and extended with Shift', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => window.eurorackApp?.host);
    await openTestPatch(page, 'Test - Chorus');
    await page.waitForFunction(() => window.eurorackApp.state.getModule('chorus'));

    const source = page.locator('.jack.input[data-module="chorus"][data-port="inL"]');
    const destination = page.locator('.jack.input[data-module="out"][data-port="L"]');
    const before = await page.evaluate(() => structuredClone(window.eurorackApp.state.cables));

    await source.click();
    expect(await page.evaluate(() => window.eurorackApp.state.cables)).toEqual(before);

    const fromBox = await source.boundingBox();
    const toBox = await destination.boundingBox();
    await page.mouse.move(fromBox.x + fromBox.width / 2, fromBox.y + fromBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(toBox.x + toBox.width / 2, toBox.y + toBox.height / 2, { steps: 8 });
    await page.mouse.up();

    expect(await page.evaluate(() => window.eurorackApp.state.cables)).toEqual(before);

    await destination.click({ button: 'right' });
    await expect.poll(() => page.evaluate(() => window.eurorackApp.state.cables.some(cable => (
        cable.toModule === 'out' && cable.toPort === 'L'
    )))).toBe(false);

    await page.mouse.move(fromBox.x + fromBox.width / 2, fromBox.y + fromBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(toBox.x + toBox.width / 2, toBox.y + toBox.height / 2, { steps: 8 });
    await page.mouse.up();

    await expect.poll(() => page.evaluate(() => (
        window.eurorackApp.state.cables.some(cable => (
            cable.fromModule === 'vco' && cable.fromPort === 'triangle' &&
            cable.toModule === 'out' && cable.toPort === 'L'
        ))
    ))).toBe(true);
    expect(await page.evaluate(() => window.eurorackApp.state.cables.some(cable => (
        cable.fromModule === 'vco' && cable.toModule === 'chorus' && cable.toPort === 'inL'
    )))).toBe(false);

    await openTestPatch(page, 'Test - Chorus');
    await expect.poll(() => page.evaluate(() => window.eurorackApp.state.cables.some(cable => (
        cable.fromModule === 'vco' && cable.toModule === 'chorus' && cable.toPort === 'inL'
    )))).toBe(true);

    const connectedOutput = page.locator('.jack.output[data-module="vco"][data-port="triangle"]');
    const replacementOutput = page.locator('.jack.output[data-module="chorus"][data-port="outL"]');
    const connectedOutputBox = await connectedOutput.boundingBox();
    const replacementOutputBox = await replacementOutput.boundingBox();
    await page.locator('#startButton').click();
    await expect(page.locator('#startButton')).toHaveClass(/active/);
    const revisionBeforeOutputMove = await page.evaluate(() => window.eurorackApp.host.engine.revision);

    await page.mouse.move(
        connectedOutputBox.x + connectedOutputBox.width / 2,
        connectedOutputBox.y + connectedOutputBox.height / 2
    );
    await page.mouse.down();
    await page.mouse.move(
        replacementOutputBox.x + replacementOutputBox.width / 2,
        replacementOutputBox.y + replacementOutputBox.height / 2,
        { steps: 8 }
    );
    await page.mouse.up();

    await expect.poll(() => page.evaluate(() => window.eurorackApp.state.cables.some(cable => (
        cable.fromModule === 'chorus' && cable.fromPort === 'outL' &&
        cable.toModule === 'chorus' && cable.toPort === 'inL'
    )))).toBe(true);
    await expect.poll(() => page.evaluate(revision => (
        window.eurorackApp.host.engine?.revision === revision + 1
    ), revisionBeforeOutputMove)).toBe(true);
    expect(await page.evaluate(() => window.eurorackApp.state.cables.some(cable => (
        cable.fromModule === 'vco' && cable.toModule === 'chorus' && cable.toPort === 'inL'
    )))).toBe(false);

    await page.locator('#startButton').click();
    await expect(page.locator('#startButton')).not.toHaveClass(/active/);

    await openTestPatch(page, 'Test - Chorus');
    await expect.poll(() => page.evaluate(() => window.eurorackApp.state.cables.some(cable => (
        cable.fromModule === 'vco' && cable.toModule === 'chorus' && cable.toPort === 'inL'
    )))).toBe(true);

    const fanoutSource = page.locator('.jack.output[data-module="vco"][data-port="triangle"]');
    const fanoutDestination = page.locator('.jack.input[data-module="out"][data-port="L"]');
    const fanoutFromBox = await fanoutSource.boundingBox();
    const fanoutToBox = await fanoutDestination.boundingBox();
    const beforeBlockedFanout = await page.evaluate(() => structuredClone(window.eurorackApp.state.cables));

    await page.keyboard.down('Shift');
    await page.mouse.move(fanoutFromBox.x + fanoutFromBox.width / 2, fanoutFromBox.y + fanoutFromBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(fanoutToBox.x + fanoutToBox.width / 2, fanoutToBox.y + fanoutToBox.height / 2, { steps: 8 });
    await page.mouse.up();
    await page.keyboard.up('Shift');

    expect(await page.evaluate(() => window.eurorackApp.state.cables)).toEqual(beforeBlockedFanout);

    await fanoutDestination.click({ button: 'right' });
    await page.keyboard.down('Shift');
    await page.mouse.move(fanoutFromBox.x + fanoutFromBox.width / 2, fanoutFromBox.y + fanoutFromBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(fanoutToBox.x + fanoutToBox.width / 2, fanoutToBox.y + fanoutToBox.height / 2, { steps: 8 });
    await page.mouse.up();
    await page.keyboard.up('Shift');

    await expect.poll(() => page.evaluate(() => window.eurorackApp.state.cables)).toEqual(expect.arrayContaining([
        expect.objectContaining({ fromModule: 'vco', fromPort: 'triangle', toModule: 'chorus', toPort: 'inL' }),
        expect.objectContaining({ fromModule: 'vco', fromPort: 'triangle', toModule: 'chorus', toPort: 'inR' }),
        expect.objectContaining({ fromModule: 'vco', fromPort: 'triangle', toModule: 'out', toPort: 'L' })
    ]));
    expect(await page.evaluate(() => window.eurorackApp.state.cables.filter(cable => (
        cable.toModule === 'out' && cable.toPort === 'L'
    )))).toHaveLength(1);
});

test('clears cables only after confirmation and preserves the rest of the rack', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => window.eurorackApp?.host);
    await openTestPatch(page, 'Test - VCO Only');
    const snapshot = () => page.evaluate(() => window.eurorackApp.host.serializePatch());
    const before = await snapshot();
    expect(before.cables.length).toBeGreaterThan(0);
    const clear = page.locator('#clearCables');
    const cables = page.locator('#cable-svg .cable');
    const dialog = page.getByRole('dialog', { name: 'Clear all cables?', exact: true });

    await clear.click();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('This will remove all cables from the rack. Are you sure?', { exact: true })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
    expect(await snapshot()).toEqual(before);
    await expect(cables).toHaveCount(before.cables.length);

    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(clear).toBeFocused();
    expect(await snapshot()).toEqual(before);

    await clear.click();
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(clear).toBeFocused();
    expect(await snapshot()).toEqual(before);
    await expect(cables).toHaveCount(before.cables.length);

    await clear.click();
    await dialog.getByRole('button', { name: 'Clear cables', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(clear).toBeFocused();
    await expect.poll(snapshot).toEqual({ ...before, cables: [] });
    await expect(cables).toHaveCount(0);
    await expect(page.locator('#activePatchLabel')).toContainText('Edited');
});
