import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    EurorackApp,
    PATCH_EXPORT_SCHEMA,
    PATCH_EXPORT_VERSION,
    createPatchExport
} from '../../src/js/app/app.js';
import { createPatchUrlHash, parsePatchUrlHash } from '../../src/js/app/patch-format.js';
import { loadCorePlugin, pluginRegistry, registerPlugin } from '../../src/js/rack/registry.js';

vi.mock('../../src/js/previews/patch-preview.js', () => ({ cacheLocalPatchPreviews: vi.fn() }));

const testModule = {
    id: 'filetest',
    name: 'File Test',
    hp: 4,
    color: 'module-color-five',
    category: 'utility',
    createDSP() {
        return {
            params: { level: 0.5 },
            inputs: {},
            outputs: {},
            leds: {},
            process() {},
            reset() {}
        };
    },
    ui: {
        knobs: [{ id: 'level', label: 'Level', param: 'level', min: 0, max: 1, default: 0.5 }]
    }
};

function setupDOM() {
    document.body.innerHTML = `
        <button id="startButton"></button>
        <button id="clearCables"></button>
        <button id="sharePatch"></button>
        <input id="patchName" type="text">
        <button id="savePatch"></button>
        <button id="midiLearnBtn"></button>
        <button id="midiControllerBtn"></button>
        <button id="midiDrumControllerBtn"></button>
        <div id="rack-container">
            <div class="rack rack-row" id="rack-row-1"></div>
            <div class="rack rack-row" id="rack-row-2"></div>
            <div class="cable-hints"></div>
        </div>
        <svg id="cable-svg"></svg>
    `;
}

function readBlobText(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsText(blob);
    });
}

describe('patch URL sharing and JSON export', () => {
    let alertSpy;

    beforeAll(async () => {
        await loadCorePlugin();
        await registerPlugin({
            id: 'filetest-plugin',
            name: 'File Test Plugin',
            version: '1.0.0',
            apiVersion: 1,
            patchVersion: 1,
            workletUrl: 'test://filetest-worklet.js',
            modules: [{ id: 'filetest', definition: testModule }]
        });
    });

    beforeEach(() => {
        setupDOM();
        localStorage.clear();
        window.history.replaceState(null, '', '/');
        alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {});
    });

    afterEach(() => {
        alertSpy.mockRestore();
        vi.restoreAllMocks();
        document.body.innerHTML = '';
    });

    it('loads a shared patch URL hash into the rack', async () => {
        const sharedState = {
            version: 3, plugins: { 'filetest-plugin': 1 },
            modules: [{ id: 'filetest_1', type: 'filetest', row: 2, index: 0 }],
            params: { filetest_1: { level: 0.22 } },
            cables: [],
            midiMappings: {}
        };
        window.history.replaceState(null, '', `/#${await createPatchUrlHash(
            { name: 'URL Patch', state: sharedState },
            { registry: pluginRegistry }
        )}`);

        const app = new EurorackApp(document);
        app.cacheElements();

        expect(await app.loadPatchFromUrlHash()).toBe(true);
        expect(app.state.getModule('filetest_1').row).toBe(2);
        expect(app.state.getModule('filetest_1').params.level).toBe(0.22);
        expect(document.getElementById('patchName').value).toBe('URL Patch');
        expect(document.getElementById('module-filetest_1').parentNode.id).toBe('rack-row-2');
    });

    it('copies a share URL with the current patch encoded in the hash', async () => {
        const app = new EurorackApp(document);
        app.cacheElements();
        app.state.addModule('filetest', pluginRegistry, {
            id: 'filetest_1',
            row: 1,
            params: { level: 0.77 }
        });
        document.getElementById('patchName').value = 'Clipboard Patch';

        const writeText = vi.fn(() => Promise.resolve());
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: { writeText }
        });

        expect(await app.sharePatchUrl()).toBe(true);

        const copiedUrl = writeText.mock.calls[0][0];
        const parsed = new URL(copiedUrl);
        const sharedPatch = await parsePatchUrlHash(parsed.hash, { registry: pluginRegistry });
        expect(parsed.hash).toMatch(/^#patch=/);
        expect(window.location.hash).toBe(parsed.hash);
        expect(sharedPatch.name).toBe('Clipboard Patch');
        expect(sharedPatch.state.version).toBe(3);
        expect(sharedPatch.state.params.filetest_1.level).toBe(0.77);
    });

    it('roots snapshot links outside the saved patch route', async () => {
        const app = new EurorackApp(document);
        window.history.replaceState(null, '', '/patches/01K00000000000000000000000?view=rack');
        const url = new URL(await app.getPatchUrl({ name: 'Snapshot', state: {
            version: 3, plugins: {}, modules: [], params: {}, cables: [], midiMappings: {}
        } }));
        expect(url.pathname).toBe('/'); expect(url.search).toBe('');
        expect(url.hash).toMatch(/^#patch=gz1\./);
        expect((await parsePatchUrlHash(url.hash, { registry: pluginRegistry })).name).toBe('Snapshot');
    });

    it('exports the current rack as a named JSON download', async () => {
        const app = new EurorackApp(document);
        app.cacheElements();
        app.state.addRow();
        app.state.addModule('filetest', pluginRegistry, {
            id: 'filetest_1',
            row: 3,
            params: { level: 0.6 }
        });
        document.getElementById('patchName').value = 'Bass Lead';

        const downloads = [];
        const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function click() {
            downloads.push(this.download);
        });
        Object.defineProperty(URL, 'createObjectURL', {
            configurable: true,
            value: vi.fn(() => 'blob:patch')
        });
        Object.defineProperty(URL, 'revokeObjectURL', {
            configurable: true,
            value: vi.fn()
        });

        app.exportCurrentPatchToFile();

        const exportedBlob = URL.createObjectURL.mock.calls[0][0];
        const exported = JSON.parse(await readBlobText(exportedBlob));

        expect(downloads).toEqual(['bass-lead.json']);
        expect(exported.schema).toBe(PATCH_EXPORT_SCHEMA);
        expect(exported.version).toBe(PATCH_EXPORT_VERSION);
        expect(exported.patchVersion).toBe(3);
        expect(exported.patch.name).toBe('Bass Lead');
        expect(exported.patch.factory).toBe(false);
        expect(exported.patch.state.modules).toEqual([
            { id: 'filetest_1', type: 'filetest', row: 3, index: 0 }
        ]);
        expect(exported.patch.state.params.filetest_1.level).toBe(0.6);
        expect(clickSpy).toHaveBeenCalled();
        expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:patch');
    });

    it('rejects unsupported patch records before export wrapping', () => {
        expect(() => createPatchExport({
            name: 'Legacy Export',
            factory: false,
            state: {
                modules: [{ type: 'filetest', instanceId: 'filetest', row: 1 }],
                knobs: { filetest: { level: 0.42 } },
                cables: []
            }
        }, { exportedAt: '2026-07-09T00:00:00.000Z' })).toThrow('Unsupported patch state version: missing');
    });
});
