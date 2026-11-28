import { beforeAll, describe, expect, it } from 'vitest';
import { EurorackApp } from '../../src/js/app/app.js';
import { RackHost } from '../../src/js/app/rack-host.js';
import { executePatchScript } from '../../src/js/patch-script/builder.js';
import { compilePatchDescription } from '../../src/js/patch-script/compiler.js';
import { formatPatchScript } from '../../src/js/patch-script/formatter.js';
import { loadCorePlugin, pluginRegistry } from '../../src/js/rack/registry.js';

beforeAll(() => loadCorePlugin());

function roundTrip(patch) {
    const description = executePatchScript(formatPatchScript(patch, pluginRegistry));
    return compilePatchDescription(description, { registry: pluginRegistry, blockSize: 128 }).patch;
}

describe('inserting an expressive drum', () => {
    it.each(['kick', 'snare', 'hat'])('adds the upgraded %s from the sidebar and retains explicit add settings', type => {
        document.body.innerHTML = '<div id="sidebar"></div><div id="rack-container"></div>';
        const app = new EurorackApp(document);
        app.cacheElements();
        app.populateSidebar();
        document.querySelector(`[data-module-type="${type}"]`).click();
        const [id] = app.state.getRow(1);
        const module = app.state.getModule(id);
        expect(module.params.model).toBe(1);
        expect(module.instance.params.model).toBe(1);
        expect(module.element.querySelector('[data-param="model"]').getAttribute('aria-pressed')).toBe('true');
        expect(roundTrip(app.host.serializePatch()).params[id].model).toBe(1);

        const classic = app.host.addModule(type, { params: { model: 0, decay: 0.34 } });
        expect(classic.params).toMatchObject({ model: 0, decay: 0.34 });
        expect(app.host.addModule(type, { params: { decay: 0.34 } }).params).toMatchObject({ model: 1, decay: 0.34 });
    });

    it('restores omitted Classic models through v3 import, copy/paste and Patch Script', async () => {
        const host = new RackHost();
        const types = ['kick', 'snare', 'hat'];
        const legacy = {
            version: 3, plugins: { core: 1 },
            modules: types.map((type, index) => ({ id: type, type, index, row: 1 })),
            params: { kick: { decay: 0.31 } }, cables: [], midiMappings: {}
        };
        await host.loadPatch(legacy);
        for (const type of types) expect(host.state.getParam(type, 'model')).toBe(0);
        const copies = await host.pasteModules(legacy, { row: 2 });
        expect(copies.modules.map(module => module.params.model)).toEqual([0, 0, 0]);
        const scriptPatch = roundTrip(legacy);
        for (const type of types) expect(scriptPatch.params[type].model).toBe(0);
    });
});
