import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createRackTools, registerRackTools } from '../../src/js/app/webmcp.js';
import { RackActivity } from '../../src/js/app/rack-activity.js';
import { loadCorePlugin, pluginRegistry } from '../../src/js/rack/registry.js';

beforeAll(() => loadCorePlugin());
const id = '01M7BFD4Q75HAXTR0K74V5KMKP';
const savedPatchId = '01K00000000000000000000000';
function fixture() {
    let revision = 3;
    const rack = {revision, patch: {version: 3, plugins: {core: 1}, modules: [], params: {}, cables: [], midiMappings: {}}, source: 'patch()', diagnostics: {issues: [], moduleCount: 0, cableCount: 0}};
    const patchLibrary = {
        config: {enabled: true},
        user: {id: 'user-alice', name: 'Alice', email: 'alice@example.com'},
        active: null,
        ready: Promise.resolve(),
        window: {location: {origin: 'https://eurorack.example'}},
        document: {querySelector: () => null},
        updateActiveLabel: vi.fn(),
        requestAccountSave: vi.fn(async ({initialFields}) => {
            revision++;
            return {
                saved: true,
                action: 'created',
                record: {
                    id: savedPatchId,
                    name: initialFields?.name || 'Untitled',
                    description: initialFields?.description || '',
                    visibility: initialFields?.visibility || 'private',
                    revision: 1,
                    previewId: '01K00000000000000000000001',
                    requiresSaveBeforePublish: false,
                    ownerId: 'user-alice',
                    requestId: 'secret-req'
                }
            };
        })
    };
    const workbench = {
        app: {
            state: {getModule: moduleId => rack.patch.modules.find(module => module.id === moduleId)},
            patchLibrary
        },
        drafts: {
            getRack: vi.fn(() => ({...rack, revision})),
            observe: vi.fn(() => ({patch: rack.patch, revision})),
            exclusive: vi.fn(fn => fn()),
            requireCurrentEditor: vi.fn(expected => {
                if (!Number.isInteger(expected) || expected < 1) throw Object.assign(new Error('Provide the revision from get_rack.'), {code: 'invalid-input'});
                if (expected !== revision) throw Object.assign(new Error('The rack changed. Read it again before editing.'), {code: 'rack-changed'});
            })
        },
        stageAgentScript: vi.fn(), validateDraft: vi.fn(async () => ({draftId: id})),
        applyDraft: vi.fn(async () => ({applied: true}))
    };
    const analysis = {measure: vi.fn(async () => ({report: {schemaVersion: 1}}))};
    const activity = new RackActivity();
    const tools = Object.fromEntries(createRackTools({workbench, registry: pluginRegistry, analysis, activity}).map(tool => [tool.name, tool]));
    return {tools, workbench, rack, patchLibrary, analysis, activity};
}

describe('Eurorack WebMCP tools', () => {
    it('describes both literal and indexed switch values in panel order', async () => {
        const { tools } = fixture();
        const { modules } = await tools.describe_modules.execute({ types: ['changes', 'comp'] });
        const param = (type, id) => modules.find(module => module.id === type).parameters.find(p => p.param === id);
        expect(param('changes', 'chordDiv')).toMatchObject({ values: [1, 2, 4, 8], positions: ['1×', '2×', '4×', '8×'], default: 1 });
        expect(param('comp', 'filterMode')).toMatchObject({ values: [0, 1, 2], positions: ['Off', 'HP', 'LP'] });
    });
    it('reads rack and port contracts without changing state', async () => {
        const {tools, workbench} = fixture();
        expect((await tools.get_rack.execute({})).revision).toBe(3);
        expect((await tools.debug_rack.execute({})).issues).toEqual([]);
        const catalogue = await tools.describe_modules.execute({});
        expect(catalogue.modules.find(module => module.id === 'vco')).toBeTruthy();
        const details = await tools.describe_modules.execute({types:['vco', 'out']});
        expect(details.modules[0].outputs.some(port => port.port === 'triangle')).toBe(true);
        expect(details.modules[1].inputs.some(port => port.port === 'L')).toBe(true);
        expect(details.modules[0].parameters.find(param => param.param === 'coarse')).toHaveProperty('min');
        details.modules[0].outputs[0].port = 'changed';
        expect((await tools.describe_modules.execute({types:['vco']})).modules[0].outputs[0].port).not.toBe('changed');
        expect(workbench.stageAgentScript).not.toHaveBeenCalled();
        expect(workbench.applyDraft).not.toHaveBeenCalled();
    });

    it('validates visible source and forwards cancellation to both mutations', async () => {
        const {tools, workbench} = fixture();
        const controller = new AbortController();
        const result = await tools.validate_script.execute({source:'patch()', expectedRevision:3}, {signal:controller.signal});
        expect(result).toEqual({ok:true, draftId:id});
        expect(workbench.stageAgentScript).toHaveBeenCalledWith('patch()');
        expect(workbench.validateDraft).toHaveBeenCalledWith({signal:controller.signal, expectedRevision:3});
        expect(await tools.apply_draft.execute({draftId:id}, {signal:controller.signal})).toEqual({ok:true, applied:true});
        expect(workbench.applyDraft).toHaveBeenCalledWith(id, {signal:controller.signal, onUnsavedChanges:'keep'});
        controller.abort();
        expect(await tools.apply_draft.execute({draftId:id}, {signal:controller.signal})).toMatchObject({ok:false,error:{code:'cancelled'}});
        expect(workbench.applyDraft).toHaveBeenCalledOnce();
    });

    it('edits only the addressed accent in a legacy pattern and keeps the rack running', async () => {
        const { rack, tools, workbench } = fixture();
        const pattern = [{cells:[1], velocities:[7]}, {cells:[3]}, {}, {}];
        rack.patch.modules = [{id:'rhythm', type:'gate-seq', params:{pattern}}];
        workbench.drafts.exclusive = fn => fn();
        workbench.drafts.requireCurrentEditor = vi.fn();
        workbench.drafts.observe = () => ({revision:4});
        workbench.app.setParam = vi.fn();
        const input = {expectedRevision:3, moduleId:'rhythm', track:'B', step:3, volts:4.7};
        expect(await tools.edit_gate_velocity.execute(input)).toMatchObject({ok:true, revision:4, volts:4.7});
        expect(workbench.drafts.requireCurrentEditor).toHaveBeenCalledWith(3);
        const [id, param, next] = workbench.app.setParam.mock.calls[0];
        expect([id,param]).toEqual(['rhythm','pattern']);
        expect(next[0]).toBe(pattern[0]);
        expect(next[1].cells).toEqual([3]);
        expect(next[1].velocities.slice(0,3)).toEqual([10,10,4.7]);
        expect(pattern[1].velocities).toBeUndefined();
        expect(await tools.edit_gate_velocity.execute({...input, step:65})).toMatchObject({ok:false});
        expect(workbench.app.setParam).toHaveBeenCalledOnce();
    });

    it('requires a boolean to explicitly replace unsaved edits', async () => {
        const {tools, workbench} = fixture();
        for (const value of ['true', 1, null]) {
            expect(await tools.apply_draft.execute({draftId:id, discardUnsavedChanges:value}))
                .toMatchObject({ok:false, error:{code:'invalid-input'}});
        }
        expect(workbench.applyDraft).not.toHaveBeenCalled();
        expect(await tools.apply_draft.execute({draftId:id, discardUnsavedChanges:true})).toEqual({ok:true, applied:true});
        expect(workbench.applyDraft).toHaveBeenCalledWith(id, {signal:undefined, onUnsavedChanges:'discard'});
    });

    it('includes module development guides in catalogue and contract responses', async () => {
        const {tools} = fixture();
        const catalogue = await tools.describe_modules.execute({});
        const details = await tools.describe_modules.execute({types: ['vco']});
        expect(catalogue.documentation).toEqual({
            architecture: '/docs/architecture',
            creatingModules: '/docs/creating-modules'
        });
        expect(details.documentation).toEqual(catalogue.documentation);
        catalogue.documentation.architecture = '/changed';
        expect((await tools.describe_modules.execute({})).documentation).toEqual(details.documentation);
    });

    it('rejects stale reads, unknown module IDs, malformed arguments and unexpected fields', async () => {
        const {tools, workbench} = fixture();
        expect(await tools.validate_script.execute({source:'patch()',expectedRevision:2})).toMatchObject({ok:false,error:{code:'rack-changed'}});
        expect(workbench.stageAgentScript).not.toHaveBeenCalled();
        expect(await tools.describe_modules.execute({types:['unknown']})).toMatchObject({ok:false,error:{code:'unknown-module'}});
        expect(await tools.describe_modules.execute({types:'vco'})).toMatchObject({ok:false,error:{code:'invalid-input'}});
        expect(await tools.apply_draft.execute({draftId:'bad'})).toMatchObject({ok:false,error:{code:'invalid-input'}});
        expect(await tools.get_rack.execute({publish:true})).toMatchObject({ok:false,error:{code:'invalid-input'}});
        expect(await tools.validate_script.execute({source:'patch()'})).toMatchObject({ok:false,error:{code:'invalid-input'}});
    });

    it('returns useful structured errors instead of rejected tool promises', async () => {
        const {tools, workbench} = fixture();
        workbench.applyDraft.mockRejectedValueOnce(Object.assign(new Error('The rack changed. Read it again.'),{code:'rack-changed'}));
        expect(await tools.apply_draft.execute({draftId:id})).toEqual({ok:false,error:{code:'rack-changed',message:'The rack changed. Read it again.'}});
    });

    it('validates measurement arguments and forwards duration, revision and cancellation', async () => {
        const {tools, analysis} = fixture();
        const controller = new AbortController();
        expect(await tools.measure_audio.execute({expectedRevision: 3}, {signal: controller.signal})).toEqual({ok: true, report: {schemaVersion: 1}});
        expect(analysis.measure).toHaveBeenCalledWith({durationSeconds: 5, expectedRevision: 3, signal: controller.signal, onPhase: expect.any(Function)});
        for (const input of [{}, {durationSeconds: 11, expectedRevision: 3}, {durationSeconds: '5', expectedRevision: 3}, {expectedRevision: 3, upload: true}]) {
            expect(await tools.measure_audio.execute(input)).toMatchObject({ok: false, error: {code: 'invalid-input'}});
        }
        expect(analysis.measure).toHaveBeenCalledOnce();
        expect(tools.measure_audio.annotations.readOnlyHint).toBe(true);
        expect(tools.measure_audio.description).toContain('hard-clipped');
        expect(tools.measure_audio.description).not.toMatch(/\blimit(ed|er)\b/i);
    });

    it('keeps a caption visible for the requested hold, including through other calls, and releases it on cancellation', async () => {
        vi.useFakeTimers();
        try {
            const {tools, activity} = fixture();
            const present = tools.present_step.execute;
            const step = present({caption: 'Listen to the filter open.', holdSeconds: 1.5});
            const entry = activity.entries[0];
            expect(entry).toMatchObject({source: 'agent', phase: 'presenting', status: 'running', step: {caption: 'Listen to the filter open.'}});
            expect(await present({caption: 'Too soon'})).toMatchObject({ok: false, error: {code: 'busy'}});
            for (let i = 0; i < 18; i++) await tools.get_rack.execute({});
            expect(activity.entries).toContain(entry);
            await vi.advanceTimersByTimeAsync(1499);
            expect(entry.status).toBe('running');
            await vi.advanceTimersByTimeAsync(1);
            expect(await step).toEqual({ok: true, caption: entry.step.caption, holdSeconds: 1.5});
            expect(entry.status).toBe('complete');
            expect(activity.entries).toHaveLength(16);
            expect(activity.entries).toContain(entry);
            const controller = new AbortController();
            const pending = present({caption: 'Next stage'}, {signal: controller.signal});
            controller.abort();
            expect(await pending).toMatchObject({ok: false, error: {code: 'cancelled'}});
            expect(activity.entries[0].status).toBe('cancelled');
            expect(vi.getTimerCount()).toBe(0);
        } finally { vi.useRealTimers(); }
    });

    it('reports invalid presentation inputs and retains the exact tool response', async () => {
        const {tools, activity} = fixture();
        for (const input of [{caption: ' '}, {caption: 'x'.repeat(241)}, {caption: 'Ready', holdSeconds: 31}, {caption: 'Ready', holdSeconds: 0}]) {
            const result = await tools.present_step.execute(input);
            expect(result).toMatchObject({ok: false, error: {code: 'invalid-input'}});
            expect(JSON.parse(activity.entries[0].response)).toEqual(result);
        }
        const rack = await tools.get_rack.execute({});
        expect(JSON.parse(activity.entries[0].response)).toEqual(rack);
        expect(await tools.present_step.execute({caption: 'Focus', moduleId: 'missing'})).toMatchObject({ok: false, error: {code: 'unknown-module'}});
    });

    it('keeps large visible responses whole and the last successful measurement after history rolls over', async () => {
        const {tools, activity, rack} = fixture();
        const measurement = await tools.measure_audio.execute({expectedRevision: 3});
        rack.source = 'x'.repeat(1024 * 1024);
        let latest;
        for (let i = 0; i < 5; i++) latest = await tools.get_rack.execute({});
        expect(activity.entries.length).toBeLessThan(5);
        expect(JSON.parse(activity.entries[0].response)).toEqual(latest);
        expect(activity.entries).not.toContain(activity.lastMeasurement);
        expect(JSON.parse(activity.lastMeasurement.response)).toEqual(measurement);
    });

    it('uses document.modelContext and an AbortSignal to register and dispose every tool', async () => {
        const {workbench} = fixture();
        const registerTool = vi.fn(async () => {});
        const prepareEvaluator = vi.fn(async () => {expect(registerTool).not.toHaveBeenCalled();});
        const adapter = await registerRackTools({document: {modelContext:{registerTool}}, workbench, registry:pluginRegistry, prepareEvaluator});
        expect(prepareEvaluator).toHaveBeenCalledOnce();
        expect(adapter.supported).toBe(true);
        expect(registerTool.mock.calls.map(([tool]) => tool.name)).toEqual(['get_rack','describe_modules','validate_script','apply_draft','save_patch','edit_spacer','edit_gate_velocity','map_midi_cc','perform_controls','debug_rack','measure_audio','present_step']);
        const signal = registerTool.mock.calls[0][1].signal;
        expect(signal.aborted).toBe(false);
        expect(registerTool.mock.calls.every(([,options]) => options.signal === signal)).toBe(true);
        adapter.dispose();
        expect(signal.aborted).toBe(true);
    });

    it('is inert without support and cleans up a partial registration failure', async () => {
        const {workbench} = fixture();
        expect((await registerRackTools({document:{},workbench,registry:pluginRegistry})).supported).toBe(false);
        const warn = vi.spyOn(console,'warn').mockImplementation(() => {});
        const registerTool = vi.fn().mockResolvedValueOnce().mockRejectedValueOnce(new Error('permission denied'));
        const adapter = await registerRackTools({document:{modelContext:{registerTool}},workbench,registry:pluginRegistry,prepareEvaluator:async()=>{}});
        expect(adapter.supported).toBe(false);
        expect(registerTool.mock.calls[0][1].signal.aborted).toBe(true);
        warn.mockRestore();
    });

    it('keeps tools across BFCache and leaves shared measurement lifecycle to the rack', async () => {
        const {workbench} = fixture();
        const view = Object.assign(new EventTarget(), {AbortController});
        const registerTool = vi.fn(async () => {});
        const analysis = {dispose: vi.fn()};
        await registerRackTools({document: {defaultView:view,modelContext:{registerTool}},workbench,registry:pluginRegistry,analysis,prepareEvaluator:async()=>{}});
        const signal = registerTool.mock.calls[0][1].signal;
        const present = registerTool.mock.calls.find(([tool]) => tool.name === 'present_step')[0];
        const pending = present.execute({caption: 'Hold this stage.', holdSeconds: 30});
        view.dispatchEvent(new PageTransitionEvent('pagehide', {persisted:true}));
        expect(signal.aborted).toBe(false); expect(analysis.dispose).not.toHaveBeenCalled();
        view.dispatchEvent(new PageTransitionEvent('pagehide', {persisted:false}));
        expect(signal.aborted).toBe(true); expect(analysis.dispose).not.toHaveBeenCalled();
        expect(await pending).toMatchObject({ok: false, error: {code: 'cancelled'}});
    });

    it('does not expose tools if the isolated evaluator cannot be prepared', async () => {
        const {workbench} = fixture();
        const registerTool = vi.fn();
        const warn = vi.spyOn(console,'warn').mockImplementation(() => {});
        const adapter = await registerRackTools({document:{modelContext:{registerTool}},workbench,registry:pluginRegistry,
            prepareEvaluator:async()=>{throw new Error('sandbox unavailable');}});
        expect(adapter.supported).toBe(false);
        expect(registerTool).not.toHaveBeenCalled();
        warn.mockRestore();
    });

    it('requests user permission via requestUserInteraction, returns safe metadata, and formats activity summaries', async () => {
        const {tools, patchLibrary, activity} = fixture();
        const requestUserInteraction = vi.fn(callback => callback());
        const result = await tools.save_patch.execute({
            expectedRevision: 3,
            name: '  Acid Study  ',
            description: 'Resonant bassline.',
            visibility: 'private'
        }, {requestUserInteraction});
        expect(requestUserInteraction).toHaveBeenCalledOnce();
        expect(patchLibrary.requestAccountSave).toHaveBeenCalledWith(expect.objectContaining({
            copy: false,
            initialFields: {name: 'Acid Study', description: 'Resonant bassline.', visibility: 'private'}
        }));
        expect(result).toEqual({
            ok: true,
            saved: true,
            action: 'created',
            revision: 4,
            patch: {
                id: savedPatchId,
                name: 'Acid Study',
                description: 'Resonant bassline.',
                visibility: 'private',
                revision: 1,
                url: `https://eurorack.example/patches/${savedPatchId}`,
                previewReady: true,
                requiresSaveBeforePublish: false
            }
        });
        expect(JSON.stringify(result)).not.toContain('user-alice');
        expect(JSON.stringify(result)).not.toContain('alice@example.com');
        expect(JSON.stringify(result)).not.toContain('secret-req');
        expect(activity.entries[0].summary).toBe('Saved “Acid Study” (private)');
        expect(activity.entries[0].status).toBe('complete');
        expect(tools.save_patch.annotations).toEqual({readOnlyHint: false, untrustedContentHint: true});
    });

    it('rejects invalid save_patch arguments, signed-out accounts, non-core plugins, forced copies, and open dialogs before prompting', async () => {
        const {tools, rack, patchLibrary} = fixture();
        for (const bad of [
            {},
            {expectedRevision: 3, name: '   '},
            {expectedRevision: 3, name: 'line1\nline2'},
            {expectedRevision: 3, name: 'x'.repeat(129)},
            {expectedRevision: 3, description: 'x'.repeat(1001)},
            {expectedRevision: 3, description: 'bad\u0007text'},
            {expectedRevision: 3, visibility: 'unlisted'},
            {expectedRevision: 3, copy: 'yes'},
            {expectedRevision: 3, copy: true, visibility: 'public'},
            {expectedRevision: 3, extra: true}
        ]) {
            expect(await tools.save_patch.execute(bad)).toMatchObject({ok: false, error: {code: 'invalid-input'}});
        }
        expect(await tools.save_patch.execute({expectedRevision: 2})).toMatchObject({ok: false, error: {code: 'rack-changed'}});

        patchLibrary.user = null;
        expect(await tools.save_patch.execute({expectedRevision: 3})).toMatchObject({ok: false, error: {code: 'not-signed-in'}});

        patchLibrary.config.enabled = false;
        expect(await tools.save_patch.execute({expectedRevision: 3})).toMatchObject({ok: false, error: {code: 'account-unavailable'}});

        patchLibrary.config.enabled = true;
        patchLibrary.user = {id: 'user-alice', name: 'Alice'};
        patchLibrary.document.querySelector = () => ({open: true});
        expect(await tools.save_patch.execute({expectedRevision: 3})).toMatchObject({ok: false, error: {code: 'busy'}});
        patchLibrary.document.querySelector = () => null;

        rack.patch.plugins = {core: 1, 'local-mod': 1};
        expect(await tools.save_patch.execute({expectedRevision: 3})).toMatchObject({ok: false, error: {code: 'non-core-modules'}});
        rack.patch.plugins = {core: 1};

        patchLibrary.active = {source: 'test', name: 'Test - VCO Only'};
        expect(await tools.save_patch.execute({expectedRevision: 3, visibility: 'public'})).toMatchObject({ok: false, error: {code: 'copy-starts-private'}});

        patchLibrary.active = {source: 'cloud', id: savedPatchId, name: 'Other user patch', canEdit: false};
        expect(await tools.save_patch.execute({expectedRevision: 3, visibility: 'public'})).toMatchObject({ok: false, error: {code: 'copy-starts-private'}});

        expect(patchLibrary.requestAccountSave).not.toHaveBeenCalled();
    });

    it('reports permission-denied, account-changed, and AbortSignal cancellation cleanly', async () => {
        const {tools, patchLibrary, activity} = fixture();
        patchLibrary.requestAccountSave.mockResolvedValueOnce({saved: false, reason: 'cancelled'});
        expect(await tools.save_patch.execute({expectedRevision: 3})).toMatchObject({ok: false, error: {code: 'permission-denied'}});
        expect(activity.entries[0].status).toBe('cancelled');

        patchLibrary.requestAccountSave.mockResolvedValueOnce({saved: false, reason: 'account-changed', message: 'You signed out.'});
        expect(await tools.save_patch.execute({expectedRevision: 3})).toMatchObject({ok: false, error: {code: 'account-changed', message: 'You signed out.'}});
        expect(activity.entries[0].status).toBe('failed');

        const controller = new AbortController();
        patchLibrary.ready = new Promise(() => {});
        const pending = tools.save_patch.execute({expectedRevision: 3}, {signal: controller.signal});
        controller.abort();
        expect(await pending).toMatchObject({ok: false, error: {code: 'cancelled'}});
        expect(activity.entries[0].status).toBe('cancelled');
    });
});
