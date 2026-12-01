import { afterEach, describe, expect, it, vi } from 'vitest';
import { RackActivity } from '../../src/js/app/rack-activity.js';
import { initMidiSetup } from '../../src/js/ui/midi-setup.js';
import { renderMeasurement } from '../../src/js/ui/measurement-report.js';
import { initRackAnalysis } from '../../src/js/ui/rack-analysis.js';
import { renderModule, syncParamToModuleUI } from '../../src/js/ui/renderer.js';
import { createActionButton, createButtonBank } from '../../src/js/ui/toolkit/components.js';
import { DRAFT_KEY, PatchLibrary } from '../../src/js/patch-library/index.js';

afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    document.body.innerHTML = '';
});

describe('Batch 4: UI accessibility, lifecycle, retry bounds, and copy', () => {
    it('displays a human-readable label for edit_gate_velocity in RackAnalysis and cleans up listeners on dispose', async () => {
        document.body.innerHTML = `
            <div id="rackView">
                <button id="analysisToggle" type="button">Analysis <span id="analysisIndicator" hidden></span></button>
                <div id="agent-caption" hidden><p></p></div>
                <aside id="rack-analysis" hidden>
                    <button type="button" data-action="close">Close</button>
                    <p class="analysis-status"></p>
                    <span data-field="count"></span>
                    <button role="tab" aria-selected="true" aria-controls="measurement-view">Measurement</button>
                    <button role="tab" aria-selected="false" aria-controls="activity-view">Activity</button>
                    <div id="measurement-view">
                        <form><input name="duration" type="number" value="2" /><button type="submit">Measure</button><button type="button" data-action="cancel" hidden>Cancel</button></form>
                        <div data-field="measurement"></div>
                    </div>
                    <div id="activity-view" hidden><p data-field="empty"></p><ol></ol></div>
                </aside>
            </div>
        `;
        const activity = new RackActivity();
        const host = { audioCtx: null, engine: null, subscribe: () => () => {} };
        const analysis = { measure: vi.fn(), cancel: vi.fn() };
        const panel = initRackAnalysis({ document, host, analysis, activity, redrawCables: () => {} });

        await activity.run('agent', 'edit_gate_velocity', { track: 1 }, async () => ({ ok: true }));
        document.getElementById('analysisToggle').click();
        document.querySelector('[aria-controls="activity-view"]').click();
        expect(document.querySelector('.activity-title').textContent).toBe('Agent · Edit gate velocity');
        expect(document.querySelector('.analysis-status').textContent).toContain('Edit gate velocity');

        panel.dispose();
        const wasHidden = document.getElementById('rack-analysis').hidden;
        document.getElementById('analysisToggle').click();
        expect(document.getElementById('rack-analysis').hidden).toBe(wasHidden);
    });

    it('handles malformed measurement JSON gracefully instead of crashing', () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const container = document.createElement('div');
        expect(() => renderMeasurement(container, { response: '{invalid json' })).not.toThrow();
        expect(container.textContent).toContain('Could not display the last measurement');
    });

    it('labels disconnected MIDI outputs accurately and tears down listeners on dispose', () => {
        document.body.innerHTML = `
            <button id="midiSetupBtn" type="button">MIDI</button>
            <dialog id="midiSetup">
                <select id="midiInputPort"></select>
                <select id="midiOutputPort"></select>
                <button id="midiAccessRetry" type="button" hidden></button>
                <p id="midiConnectionStatus"></p>
                <div id="midiInputActivity"><span data-note></span><span data-clock></span></div>
                <details id="midiConnectionHelp"></details>
                <button id="midiStarter" type="button">Starter</button>
            </dialog>
        `;
        const dialog = document.getElementById('midiSetup');
        dialog.showModal = () => { dialog.open = true; };
        dialog.close = () => { dialog.open = false; };
        const setOutput = vi.fn();
        const app = {
            document,
            midiManager: {
                accessState: 'ready',
                inputId: 'missing-in',
                outputId: 'missing-out',
                isConnected: false,
                getInputs: () => [],
                getOutputs: () => [],
                getDeviceNames: () => [],
                setInput: vi.fn(),
                setOutput
            }
        };
        const setup = initMidiSetup(app);
        document.getElementById('midiSetupBtn').click();
        expect([...document.getElementById('midiInputPort').options].map(o => o.textContent)).toContain('Disconnected input');
        expect([...document.getElementById('midiOutputPort').options].map(o => o.textContent)).toContain('Disconnected output');

        setup.dispose();
        document.getElementById('midiOutputPort').dispatchEvent(new Event('change'));
        expect(setOutput).not.toHaveBeenCalled();
    });

    it('supports keyboard activation on momentary action buttons and ARIA pressed state on toggles and button banks', () => {
        const changes = [];
        const momentary = createActionButton({
            id: 'hold', label: 'Hold', moduleId: 'm1', mode: 'momentary', value: 0,
            onChange: value => changes.push(value)
        });
        expect(momentary.type).toBe('button');
        expect(momentary.getAttribute('aria-pressed')).toBe('false');
        momentary.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
        expect(momentary.getAttribute('aria-pressed')).toBe('true');
        momentary.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
        expect(momentary.getAttribute('aria-pressed')).toBe('false');
        expect(changes).toEqual([1, 0]);

        const bankEl = createButtonBank({
            id: 'oct', label: 'Octave', moduleId: 'm1', values: [-1, 0, 1], defaultValue: 0
        });
        const bank = bankEl.querySelector('.button-bank');
        expect(bank.getAttribute('role')).toBe('group');
        expect(bank.getAttribute('aria-label')).toBe('Octave');
        const buttons = [...bank.querySelectorAll('button')];
        expect(buttons.every(b => b.type === 'button')).toBe(true);
        expect(buttons.map(b => b.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false']);

        const panel = renderModule({
            id: 'gate-test', name: 'Gate Test', hp: 4, color: 'module-color-one', category: 'utility',
            ui: { buttons: [{ id: 'g1', label: 'Gate 1', param: 'g1', default: 0 }] }
        }, 'g1', { onParamChange: vi.fn() });
        const toggle = panel.querySelector('.toggle-btn');
        expect(toggle.type).toBe('button');
        expect(toggle.getAttribute('aria-label')).toBe('Gate 1');
        expect(toggle.getAttribute('aria-pressed')).toBe('false');
        syncParamToModuleUI(panel, 'g1', 'g1', 1);
        expect(toggle.getAttribute('aria-pressed')).toBe('true');
    });

    it('bounds PatchLibrary cloud preview backfill retries and tolerates corrupt/blocked sessionStorage', async () => {
        vi.useFakeTimers();
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const ensurePreviews = vi.fn(async () => ({ pending: true }));
        const surface = document.createElement('div');
        surface.innerHTML = '<p class="patch-preview-status"></p>';
        const library = Object.create(PatchLibrary.prototype);
        library.window = window;
        library.document = document;
        library.surface = surface;
        library.view = 'public';
        library.publicPatches = [{ id: '01J0000000000000000000000A', revision: 1, images: { thumbnail: '/x' } }];
        library.accountPatches = [];
        library.cloud = { ensurePreviews };

        const controller = new AbortController();
        await library.fillCloudPreviews(library.publicPatches, controller.signal);
        await vi.advanceTimersByTimeAsync(120000);
        expect(ensurePreviews).toHaveBeenCalledTimes(6);

        // Corrupt draft is cleared cleanly without throwing
        window.sessionStorage.setItem(DRAFT_KEY, '{not valid json');
        expect(await library.restoreDraft()).toBe(false);
        expect(window.sessionStorage.getItem(DRAFT_KEY)).toBeNull();
    });
});
