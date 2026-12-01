import {expect, test} from '@playwright/test';

async function bootWithTools(page, path = '/') {
    await page.addInitScript(() => {
        window.rackTools = {};
        Object.defineProperty(document, 'modelContext', {value: {
            registerTool: async (tool, {signal}) => {
                window.rackTools[tool.name] = tool;
                signal.addEventListener('abort', () => { delete window.rackTools[tool.name]; }, {once:true});
            }
        }});
    });
    await page.goto(path);
    await page.waitForFunction(() => window.rackTools.present_step);
}
const invoke = (page, name, input = {}) => page.evaluate(async ({name,input}) => window.rackTools[name].execute(input), {name,input});
const source = `patch().module('vco','osc',{coarse:Math.random()}).module('out','main').connect('osc.triangle','main.L')`;
const validate = async page => invoke(page, 'validate_script', {source, expectedRevision:(await invoke(page,'get_rack')).revision});

test('moving controls show their changing tooltips without hover and release them independently', async ({page}) => {
    await bootWithTools(page, '/?test=Test+-+VCO+Only');
    await page.locator('#startButton').click();
    await page.waitForFunction(() => window.eurorackApp.host.engine?.activeRevision);
    const rack = await invoke(page, 'get_rack');
    const mapped = await invoke(page, 'map_midi_cc', {expectedRevision: rack.revision, channel: 1, cc: 7,
        moduleId: 'out', paramId: 'volume'});
    const controls = [
        {moduleId: 'vco', paramId: 'coarse', value: 0.65, durationSeconds: 1.5},
        {channel: 1, cc: 7, value: 127, durationSeconds: 3, easing: 'ease-in-out'}
    ];
    const volume = page.locator('#module-out .knob[data-param="volume"]');
    const pitch = page.locator('#module-vco .knob[data-param="coarse"]');
    const gesture = invoke(page, 'perform_controls', {expectedRevision: mapped.revision, controls});
    await expect(page.getByRole('tooltip')).toHaveCount(2);
    const tipFor = async control => page.locator('#' + await control.getAttribute('aria-describedby'));
    const pitchTip = await tipFor(pitch);
    const volumeTip = await tipFor(volume);
    const first = await volumeTip.textContent();
    await expect(volumeTip).toHaveText(/^Vol 0\./);
    await expect(volumeTip).not.toHaveText(first);
    await expect(pitchTip).toBeVisible();
    await pitch.hover({force: true});
    await expect(page.getByRole('tooltip')).toHaveCount(2);
    await page.mouse.move(1, 1);
    await expect(pitchTip).toBeHidden();
    await expect(volumeTip).toBeVisible();
    await expect(page.locator('#agent-caption')).toBeHidden();
    expect(await gesture).toMatchObject({ok: true});
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await expect(volume).not.toHaveAttribute('aria-describedby', /agent-control-tooltip/);
    await expect(pitch).not.toHaveAttribute('aria-describedby', /agent-control-tooltip/);
});

test('a player taking over a sweep keeps the manual tooltip and clears the agent presentation', async ({page}) => {
    await bootWithTools(page, '/?test=Test+-+Fold+Percussion');
    await page.locator('#startButton').click();
    await page.waitForFunction(() => window.eurorackApp.host.engine?.activeRevision);
    const {revision} = await invoke(page, 'get_rack');
    const gesture = invoke(page, 'perform_controls', {expectedRevision: revision, caption: 'Opening the fold.',
        controls: [{moduleId: 'perc', paramId: 'mode', value: 2, durationSeconds: 5},
            {moduleId: 'perc', paramId: 'fold', value: 0.9, durationSeconds: 5}]});
    await expect(page.getByRole('tooltip').filter({hasText: 'Mode Liquid'})).toBeVisible();
    await expect(page.locator('#agent-caption')).toHaveText(/Opening the fold/);
    const fold = page.locator('#module-perc .knob[data-param="fold"]');
    await fold.press('Home');
    expect(await gesture).toMatchObject({ok: false, error: {code: 'rack-changed'}});
    await expect(page.locator('#agent-caption')).toBeHidden();
    await expect(page.locator('.agent-control-target')).toHaveCount(0);
    await expect(page.getByRole('tooltip')).toHaveText('Fold 0.00');
    await fold.press('Escape');
    await expect(page.getByRole('tooltip')).toHaveCount(0);
});

test('an agent fills, resizes, restyles and reclaims a row while the rack plays', async ({page}) => {
    await bootWithTools(page, '/?test=Test+-+VCO+Only');
    await page.locator('#startButton').click();
    await page.waitForFunction(() => window.eurorackApp.host.engine?.activeRevision);
    const graph = () => page.evaluate(() => window.eurorackApp.host.engine.activeRevision);
    const originalGraph = await graph();
    const before = await invoke(page, 'get_rack');
    const first = before.rows.find(item => item.row === 1);
    expect(first.freeHP + first.usedHP).toBe(84);
    const catalogue = await invoke(page, 'describe_modules');
    expect(catalogue.modules.find(def => def.id === 'spacer').hpRange).toEqual({min:1, max:84});
    const details = await invoke(page, 'describe_modules', {types:['spacer']});
    expect(details.modules[0].parameters.find(p => p.param === 'style').values).toHaveLength(6);

    const edit = input => invoke(page, 'edit_spacer', input);
    const added = await edit({action:'add', expectedRevision:before.revision, row:1, index:0, hp:'fill', style:'orbit'});
    expect(added).toMatchObject({ok:true, row:1, hp:first.freeHP, style:'orbit', freeHP:0});
    const panel = page.locator('#module-' + added.moduleId);
    await expect(panel).toHaveAttribute('data-spacer-style', 'orbit');
    const current = await invoke(page, 'get_rack');
    expect(current.patch.modules[0].id).toBe(added.moduleId);
    expect(current.rows[0].freeHP).toBe(0);
    expect((await edit({action:'add', expectedRevision:current.revision, row:1})).error.code).toBe('no-space');
    expect((await edit({action:'update', expectedRevision:before.revision, moduleId:added.moduleId, hp:1})).error.code).toBe('rack-changed');
    expect((await edit({action:'update', expectedRevision:current.revision, moduleId:added.moduleId, hp:1, style:'blue'})).ok).toBe(false);
    expect((await invoke(page, 'get_rack')).patch).toEqual(current.patch);
    const resized = await edit({action:'update', expectedRevision:current.revision, moduleId:added.moduleId, hp:1, style:'prism'});
    expect(resized).toMatchObject({ok:true, hp:1, freeHP:first.freeHP-1});
    await expect(panel).toHaveAttribute('data-spacer-style', 'prism');
    expect((await panel.boundingBox()).width).toBe(18);
    expect((await edit({action:'remove', expectedRevision:resized.revision, moduleId:before.patch.modules[0].id})).ok).toBe(false);
    const removed = await edit({action:'remove', expectedRevision:resized.revision, moduleId:added.moduleId});
    expect(removed).toMatchObject({ok:true, freeHP:first.freeHP});
    await expect(panel).toHaveCount(0);
    const after = await invoke(page, 'get_rack');
    expect(after.patch).toEqual(before.patch);
    expect(after.audioRunning).toBe(true);
    expect(await graph()).toBe(originalGraph);
});

test('performs consecutive gestures on the playing graph with panel mappings and MIDI-to-CV', async ({page}) => {
    await bootWithTools(page);
    const start = await invoke(page, 'get_rack');
    expect(start.audioRunning).toBe(false);
    const draft = await invoke(page, 'validate_script', {expectedRevision: start.revision, source: `patch()
        .module('vco','osc').module('midi-cc','cc').module('vca','amp').module('out','main',{volume:0})
        .connect('osc.triangle','amp.ch1In').connect('cc.cv1','amp.ch1CV')
        .connect('amp.ch1Out','main.L').connect('amp.ch1Out','main.R')`});
    expect(await invoke(page, 'apply_draft', {draftId: draft.draftId})).toEqual({ok: true, applied: true});
    await page.getByRole('button', {name: 'Close Code', exact: true}).click();
    const rack = await invoke(page, 'get_rack');
    const volume = {moduleId: 'main', paramId: 'volume'};
    const mappedCC = {channel: 1, cc: 74};
    expect(await invoke(page, 'perform_controls', {expectedRevision: rack.revision, controls: [{...volume, value: 1}]}))
        .toMatchObject({ok: false, error: {code: 'audio-not-running'}});
    await page.locator('#startButton').click();
    await page.waitForFunction(() => window.eurorackApp.host.engine?.running);
    const topology = await page.evaluate(() => window.eurorackApp.host.engine.activeRevision);
    const mapped = await invoke(page, 'map_midi_cc', {expectedRevision: rack.revision, ...mappedCC, ...volume, max: 0.6});
    expect(mapped).toMatchObject({ok: true, key: '0:74'});
    const knob = page.locator('#module-main .knob[data-param="volume"]');
    await expect(knob).toHaveClass(/midi-mapped/);
    const played = await invoke(page, 'perform_controls', {expectedRevision: mapped.revision, controls: [
        {...mappedCC, value: 127, durationSeconds: 0.35, easing: 'ease-in-out'},
        {channel: 1, cc: 1, value: 100}, // The MIDI-CC module opens the VCA.
        {moduleId: 'osc', paramId: 'coarse', value: 0.425, durationSeconds: 0.2, easing: 'ease-out'}
    ]});
    expect(played).toMatchObject({ok: true, controls: [{paramValue: 0.6}, {value: 100}, {paramValue: 0.425}]});
    await expect(knob).toHaveAttribute('data-value', '0.6');
    const loud = await invoke(page, 'measure_audio', {expectedRevision: played.revision, durationSeconds: 0.5});
    expect(loud).toMatchObject({ok: true, capture: {engineRevision: topology}});
    expect(loud.report.levels.left.rms).toBeGreaterThan(0.1);

    const faded = await invoke(page, 'perform_controls', {expectedRevision: played.revision, controls: [
        {...volume, value: 0.15, durationSeconds: 0.2, easing: 'ease-in'}
    ]});
    expect(faded).toMatchObject({ok: true, controls: [{paramValue: 0.15}]});
    const quiet = await invoke(page, 'measure_audio', {expectedRevision: faded.revision, durationSeconds: 0.5});
    expect(quiet).toMatchObject({ok: true, capture: {engineRevision: topology}});
    expect(quiet.report.levels.left.rms / loud.report.levels.left.rms).toBeCloseTo(0.25, 2);
    expect(await invoke(page, 'get_rack')).toMatchObject({audioRunning: true, hasUnsavedChanges: true,
        patch: {midiMappings: {'0:74': {...volume, min: 0, max: 0.6}}, params: {main: {volume: 0.15}}}});
    await expect(page.locator('#patch-workbench')).toBeHidden();
    await expect(page.locator('#activePatchLabel')).toContainText('Edited');
});

test('validates and applies 256 modules from exactly 128 KiB of UTF-8 source', async ({page}) => {
    await bootWithTools(page);
    const byteLimit = 128 * 1024;
    const {revision} = await invoke(page, 'get_rack');
    const script = "const p = patch(); for (let i = 0; i < 256; i++) p.module('mult');\n//é";
    const source = script + ' '.repeat(byteLimit - Buffer.byteLength(script));
    expect(await page.evaluate(() => window.rackTools.validate_script.inputSchema.properties.source.maxLength)).toBe(byteLimit);

    const draft = await invoke(page, 'validate_script', {source, expectedRevision: revision});
    expect(draft.ok).toBe(true);
    expect(draft.patch.modules).toHaveLength(256);
    const oversized = await invoke(page, 'validate_script', {source: source + '!', expectedRevision: revision});
    expect(oversized).toMatchObject({ok: false, error: {code: 'source-limit'}});

    expect(await invoke(page, 'apply_draft', {draftId: draft.draftId})).toEqual({ok: true, applied: true});
    expect((await invoke(page, 'get_rack')).patch).toEqual(draft.patch);
});

test('a desktop draft stays available when the rack switches to the phone player and back', async ({page}) => {
    await bootWithTools(page);
    const before = await invoke(page, 'get_rack');
    const draft = await validate(page);
    expect(draft.ok).toBe(true);
    await page.setViewportSize({width: 390, height: 844});
    await expect(page.locator('#playerFooter')).toBeVisible();
    await expect(page.locator('#patch-workbench')).toBeHidden();
    expect(await validate(page)).toMatchObject({ok: false, error: {code: 'player-read-only'}});
    expect(await invoke(page, 'apply_draft', {draftId: draft.draftId})).toMatchObject({ok: false, error: {code: 'player-read-only'}});
    expect((await invoke(page, 'get_rack')).patch).toEqual(before.patch);
    await page.setViewportSize({width: 1280, height: 720});
    await expect(page.locator('#sidebar')).toBeVisible();
    expect(await invoke(page, 'apply_draft', {draftId: draft.draftId})).toMatchObject({ok: true, applied: true});
});

test('registered tools validate isolated code, apply the exact draft and preserve unsaved patch identity', async ({page}) => {
    await bootWithTools(page);
    const before = await invoke(page,'get_rack');
    expect(before.hasUnsavedChanges).toBe(false);
    const draft = await validate(page);
    expect(draft.ok).toBe(true);
    expect(draft.draftId).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    await expect(page.locator('#patch-workbench')).toBeVisible();
    await expect(page.getByRole('textbox',{name:'Patch script editor',exact:true})).toHaveValue(source);
    expect((await invoke(page,'get_rack')).patch).toEqual(before.patch);
    expect(await invoke(page,'apply_draft',{draftId:draft.draftId})).toEqual({ok:true,applied:true});
    const applied = await invoke(page,'get_rack');
    expect(applied.patch).toEqual(draft.patch);
    expect(await page.evaluate(() => window.eurorackApp.patchLibrary.isDirty())).toBe(true);
    expect(await page.evaluate(() => window.eurorackApp.host.engine)).toBeNull();
    await expect(page.locator('#module-osc')).toBeVisible();

    // Applying Code to a saved rack remains an edit, preserving credit/identity and baseline.
    await page.evaluate(() => {
        const app = window.eurorackApp;
        app.patchLibrary.setActive({source:'local',id:'fixture-local',key:'Fixture',name:'Fixture',state:app.host.serializePatch(),canEdit:true});
        app.setParam('osc', 'coarse', 0.12);
    });
    const dirty = await invoke(page,'get_rack');
    expect(dirty.hasUnsavedChanges).toBe(true);
    const next = await validate(page);
    expect(await invoke(page,'apply_draft',{draftId:next.draftId})).toMatchObject({ok:false,error:{code:'unsaved-changes'}});
    await expect(page.getByRole('dialog',{name:'Unsaved rack changes'})).toHaveCount(0);
    expect(await invoke(page,'get_rack')).toEqual(dirty);
    expect(await invoke(page,'apply_draft',{draftId:next.draftId,discardUnsavedChanges:true})).toEqual({ok:true,applied:true});
    expect((await invoke(page,'get_rack')).patch).toEqual(next.patch);
    expect(await page.evaluate(() => ({id:window.eurorackApp.patchLibrary.active.id,dirty:window.eurorackApp.patchLibrary.isDirty()})))
        .toEqual({id:'fixture-local',dirty:true});
    await expect(page.locator('#activePatchLabel')).toContainText('Fixture');
    await expect(page.locator('#activePatchLabel')).toContainText('Edited');
});

test('stale tool retries and cancelled or stale manual applies preserve the rack', async ({page}) => {
    await bootWithTools(page);
    const first = await validate(page);
    await invoke(page,'apply_draft',{draftId:first.draftId});
    const stale = await validate(page);
    expect(await invoke(page,'apply_draft',{draftId:stale.draftId})).toMatchObject({ok:false,error:{code:'unsaved-changes'}});
    await page.evaluate(() => window.eurorackApp.setParam('osc','coarse',0.12));
    expect(await invoke(page,'apply_draft',{draftId:stale.draftId,discardUnsavedChanges:true})).toMatchObject({ok:false,error:{code:'rack-changed'}});
    await validate(page);
    const apply = page.locator('#patch-workbench [data-action="apply"]');
    await apply.click();
    const dialog = page.getByRole('dialog',{name:'Unsaved rack changes',exact:true});
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button',{name:'Cancel',exact:true}).click();
    await expect(dialog).toHaveCount(0);
    expect((await invoke(page,'get_rack')).patch.params.osc.coarse).toBe(0.12);
    await apply.click();
    await expect(dialog).toBeVisible();
    await page.evaluate(() => window.eurorackApp.setParam('osc','coarse',0.27));
    await dialog.getByRole('button',{name:'Discard changes',exact:true}).click();
    await expect(page.locator('#patch-workbench [data-role="status"]')).toContainText('rack changed');
    expect((await invoke(page,'get_rack')).patch.params.osc.coarse).toBe(0.27);
});

test('WebMCP save_patch requires sign-in, built-in modules, and explicit user approval to save, update, publish, or copy', async ({browser}) => {
    test.setTimeout(90000);
    const origin = 'http://127.0.0.1:4176';
    const installTools = async page => {
        await page.addInitScript(() => {
            window.rackTools = {};
            window.userInteractionCalls = 0;
            Object.defineProperty(document, 'modelContext', {value: {
                registerTool: async (tool, {signal}) => {
                    window.rackTools[tool.name] = tool;
                    signal.addEventListener('abort', () => { delete window.rackTools[tool.name]; }, {once:true});
                }
            }});
        });
    };
    const callWithClient = (page, name, input = {}) => page.evaluate(async ({name, input}) => {
        return window.rackTools[name].execute(input, {
            requestUserInteraction: async callback => {
                window.userInteractionCalls++;
                return callback();
            }
        });
    }, {name, input});

    const anonContext = await browser.newContext();
    const aliceContext = await browser.newContext();
    const bobContext = await browser.newContext();
    await aliceContext.addCookies([{name: 'eurorack-test-user', value: 'alice', url: origin}]);
    await bobContext.addCookies([{name: 'eurorack-test-user', value: 'bob', url: origin}]);
    try {
        // 1. Signed-out browser rejects without opening any dialog
        const anonPage = await anonContext.newPage();
        await installTools(anonPage);
        await anonPage.goto(origin);
        await anonPage.waitForFunction(() => window.rackTools.present_step && window.eurorackApp?.patchLibrary?.config?.enabled);
        const signedOutRack = await invoke(anonPage, 'get_rack');
        expect(signedOutRack.account).toEqual({available: true, signedIn: false});
        expect(await invoke(anonPage, 'save_patch', {expectedRevision: signedOutRack.revision, name: 'Blocked'}))
            .toMatchObject({ok: false, error: {code: 'not-signed-in'}});
        await expect(anonPage.locator('dialog[open]')).toHaveCount(0);

        // 2. Signed-in user reviews, cancels, aborts, approves create (with edits), and approves update + publish
        const page = await aliceContext.newPage();
        await installTools(page);
        await page.goto(origin);
        await page.waitForFunction(() => window.rackTools.present_step && window.eurorackApp?.patchLibrary?.user);
        const initial = await invoke(page, 'get_rack');
        expect(initial.account).toEqual({available: true, signedIn: true});
        expect(JSON.stringify(initial)).not.toContain('fixture-alice');

        const draft = await invoke(page, 'validate_script', {
            expectedRevision: initial.revision,
            source: `patch().module('vco','osc',{coarse:0.4}).module('out','main',{volume:0.25}).connect('osc.triangle','main.L')`
        });
        expect(await invoke(page, 'apply_draft', {draftId: draft.draftId})).toEqual({ok: true, applied: true});
        await page.getByRole('button', {name: 'Close Code', exact: true}).click();

        // Cancel denies permission and leaves rack unsaved
        const built = await invoke(page, 'get_rack');
        const deniedPromise = callWithClient(page, 'save_patch', {
            expectedRevision: built.revision,
            name: 'Agent Draft',
            description: 'Initial agent proposal',
            visibility: 'private'
        });
        let dialog = page.locator('dialog[data-agent-save-dialog]');
        await expect(dialog).toBeVisible();
        await expect(dialog.getByRole('heading', {name: 'Allow agent to save patch?', exact: true})).toBeVisible();
        const audition = dialog.getByRole('button', {name: '▶ Start audio', exact: true});
        await expect(audition).toBeVisible();
        await audition.click();
        await expect(dialog.getByRole('button', {name: 'Stop audio', exact: true})).toBeVisible();
        expect(await page.evaluate(() => Boolean(window.eurorackApp.host.engine?.running))).toBe(true);
        await dialog.getByRole('button', {name: 'Stop audio', exact: true}).click();
        await expect(dialog.getByRole('button', {name: '▶ Start audio', exact: true})).toBeVisible();
        await expect(dialog.getByLabel('Save to', {exact: true})).toBeDisabled();
        await expect(dialog.getByLabel('Save to', {exact: true})).toHaveValue('cloud');
        await dialog.getByRole('button', {name: 'Cancel', exact: true}).click();
        expect(await deniedPromise).toMatchObject({ok: false, error: {code: 'permission-denied'}});
        expect(await page.evaluate(() => window.userInteractionCalls)).toBe(1);
        expect((await invoke(page, 'get_rack')).hasUnsavedChanges).toBe(true);

        // AbortSignal closes open permission dialog cleanly
        const aborted = page.evaluate(() => {
            window.saveAbort = new AbortController();
            return window.rackTools.save_patch.execute({
                expectedRevision: window.eurorackApp.patchWorkbench.drafts.observe().revision,
                name: 'Will Abort'
            }, {signal: window.saveAbort.signal});
        });
        await expect(dialog).toBeVisible();
        await page.evaluate(() => window.saveAbort.abort());
        expect(await aborted).toMatchObject({ok: false, error: {code: 'cancelled'}});
        await expect(dialog).toHaveCount(0);

        // Approve creation after user edits the patch name
        const savedName = `Agent saved ${Date.now()}`;
        const createPromise = callWithClient(page, 'save_patch', {
            expectedRevision: built.revision,
            name: 'Original Suggestion',
            description: 'Built over WebMCP.',
            visibility: 'private'
        });
        await expect(dialog).toBeVisible();
        await dialog.getByLabel('Patch name', {exact: true}).fill(savedName);
        await dialog.getByRole('button', {name: 'Save to account', exact: true}).click();
        const created = await createPromise;
        await expect(dialog).toHaveCount(0, {timeout: 30000});
        expect(created).toMatchObject({
            ok: true,
            saved: true,
            action: 'created',
            patch: {
                name: savedName,
                description: 'Built over WebMCP.',
                visibility: 'private',
                revision: 1,
                previewReady: true,
                requiresSaveBeforePublish: false
            }
        });
        expect(created.patch.id).toMatch(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
        expect(created.patch.url).toBe(`${origin}/patches/${created.patch.id}`);
        expect(JSON.stringify(created)).not.toContain('fixture-alice');
        await expect(page).toHaveURL(`${origin}/patches/${created.patch.id}`);
        expect((await anonContext.request.get(`${origin}/api/patches/${created.patch.id}`)).status()).toBe(404);

        const afterCreate = await invoke(page, 'get_rack');
        expect(afterCreate.revision).toBe(created.revision);
        expect(afterCreate.hasUnsavedChanges).toBe(false);
        expect(afterCreate.activePatch).toMatchObject({source: 'cloud', id: created.patch.id, name: savedName, visibility: 'private', canEdit: true});

        // Update title, description, and publish over the open cloud patch in place (copy defaults to false)
        const renamedTitle = `${savedName} v2`;
        const updatePromise = callWithClient(page, 'save_patch', {
            expectedRevision: afterCreate.revision,
            name: renamedTitle,
            visibility: 'public',
            description: 'Published with user permission.'
        });
        await expect(dialog).toBeVisible();
        await expect(dialog.getByRole('heading', {name: 'Allow agent to update patch?', exact: true})).toBeVisible();
        await expect(dialog.getByLabel('Patch name', {exact: true})).toHaveValue(renamedTitle);
        await expect(dialog.getByLabel('Description (optional)', {exact: true})).toHaveValue('Published with user permission.');
        await dialog.getByRole('button', {name: 'Update and publish', exact: true}).click();
        const updated = await updatePromise;
        await expect(dialog).toHaveCount(0, {timeout: 30000});
        expect(updated).toMatchObject({
            ok: true,
            saved: true,
            action: 'updated',
            patch: {
                id: created.patch.id,
                name: renamedTitle,
                description: 'Published with user permission.',
                visibility: 'public',
                revision: 2,
                previewReady: true
            }
        });
        expect(updated.revision).toBeGreaterThan(afterCreate.revision);
        expect((await invoke(page, 'get_rack')).activePatch).toMatchObject({
            id: created.patch.id,
            name: renamedTitle,
            description: 'Published with user permission.',
            visibility: 'public',
            canEdit: true
        });
        const publicRecord = await (await anonContext.request.get(`${origin}/api/patches/${created.patch.id}`)).json();
        expect(publicRecord.visibility).toBe('public');
        expect(publicRecord.name).toBe(renamedTitle);
        expect(publicRecord.description).toBe('Published with user permission.');

        // 3. Another signed-in user opening Alice's public patch must save as a private copy first
        const bobPage = await bobContext.newPage();
        await installTools(bobPage);
        await bobPage.goto(`${origin}/patches/${created.patch.id}`);
        await bobPage.waitForFunction(() => window.rackTools.present_step && window.eurorackApp?.patchLibrary?.user && window.eurorackApp?.patchLibrary?.active?.id);
        const bobRack = await invoke(bobPage, 'get_rack');
        expect(bobRack.activePatch).toMatchObject({source: 'cloud', id: created.patch.id, canEdit: false});
        expect(await callWithClient(bobPage, 'save_patch', {expectedRevision: bobRack.revision, visibility: 'public'}))
            .toMatchObject({ok: false, error: {code: 'copy-starts-private'}});
        await expect(bobPage.locator('dialog[open]')).toHaveCount(0);

        const copyPromise = callWithClient(bobPage, 'save_patch', {
            expectedRevision: bobRack.revision,
            name: `${savedName} remix`
        });
        const bobDialog = bobPage.locator('dialog[data-agent-save-dialog]');
        await expect(bobDialog).toBeVisible();
        await expect(bobDialog.getByRole('heading', {name: 'Allow agent to save a copy?', exact: true})).toBeVisible();
        await expect(bobDialog.getByLabel('Visibility', {exact: true})).toBeDisabled();
        await bobDialog.getByRole('button', {name: 'Save copy', exact: true}).click();
        const copied = await copyPromise;
        await expect(bobDialog).toHaveCount(0, {timeout: 30000});
        expect(copied).toMatchObject({
            ok: true,
            saved: true,
            action: 'copied',
            patch: {
                name: `${savedName} remix`,
                visibility: 'private',
                requiresSaveBeforePublish: true
            }
        });
        expect(copied.patch.id).not.toBe(created.patch.id);
    } finally {
        await Promise.all([anonContext.close(), aliceContext.close(), bobContext.close()]);
    }
});
