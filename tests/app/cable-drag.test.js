import { afterEach, describe, expect, it, vi } from 'vitest';
import { EurorackApp } from '../../src/js/app/app.js';

function createJack({ direction, module, port, left }) {
    const jack = document.createElement('div');
    jack.className = `jack ${direction}`;
    Object.assign(jack.dataset, { dir: direction, module, port });
    jack.getBoundingClientRect = () => ({ left, top: 20, width: 20, height: 20 });
    document.body.appendChild(jack);
    return jack;
}

function setupCable() {
    document.body.innerHTML = '<svg id="cable-svg"></svg><div id="rack-container"></div>';
    const app = new EurorackApp(document);
    app.cacheElements();
    const fromEl = createJack({ direction: 'output', module: 'vco', port: 'triangle', left: 20 });
    const toEl = createJack({ direction: 'input', module: 'vcf', port: 'audio', left: 120 });
    const pathEl = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    pathEl.style.stroke = '#ff4a0a';
    app.cableSvg.appendChild(pathEl);
    const cable = {
        fromModule: 'vco', fromPort: 'triangle', toModule: 'vcf', toPort: 'audio',
        fromEl, toEl, pathEl
    };
    app.visualCables = [cable];
    return { app, cable, fromEl, toEl };
}

describe('cable endpoint dragging', () => {
    afterEach(() => {
        document.body.innerHTML = '';
        vi.restoreAllMocks();
    });

    it('loads cabled modules whose instance IDs contain quotes and backslashes', async () => {
        document.body.innerHTML = '<div id="rack-container"><div id="rack-row-1"></div></div><svg id="cable-svg"></svg>';
        const app = new EurorackApp(document);
        app.cacheElements();
        await app.host.init();
        const source = 'voice "one"';
        const destination = 'speaker\\main';
        const cable = { fromModule: source, fromPort: 'out1', toModule: destination, toPort: 'L' };
        await app.loadPatchState({
            version: 3, plugins: { core: 1 },
            modules: [{ id: source, type: 'atten', row: 1, index: 0 }, { id: destination, type: 'out', row: 1, index: 1 }],
            params: { [source]: { offset1: 0.8 }, [destination]: { volume: 0.4 } },
            cables: [cable], midiMappings: {}
        });

        const [visual] = app.visualCables;
        expect(visual.fromEl).toBe(document.getElementById('jack-' + source + '-out1'));
        expect(visual.toEl).toBe(document.getElementById('jack-' + destination + '-L'));
        expect(visual.pathEl.parentNode).toBe(app.cableSvg);
        expect(visual.toEl.classList.contains('connected')).toBe(true);
        expect(document.getElementById('knob-' + source + '-offset1').dataset.value).toBe('0.8');
        expect(app.host.serializePatch().cables).toEqual([cable]);
        await app.host.destroy();
    });

    it('restores an existing cable when its endpoint is only clicked', () => {
        const { app, cable, toEl } = setupCable();
        const remove = vi.spyOn(app, 'removeCable');

        app.startCableDrag(toEl, { clientX: 130, clientY: 30, shiftKey: false, ctrlKey: false, metaKey: false });
        expect(cable.pathEl.classList.contains('cable-detached')).toBe(true);
        expect(document.body.classList.contains('cable-drag-active')).toBe(true);
        app.endCableDrag(toEl);

        expect(remove).not.toHaveBeenCalled();
        expect(cable.pathEl.classList.contains('cable-detached')).toBe(false);
        expect(app.dragState).toBeNull();
        expect(document.body.classList.contains('cable-drag-active')).toBe(false);
    });

    it('commits an endpoint move only after a valid drag', () => {
        const { app, cable, toEl } = setupCable();
        const nextInput = createJack({ direction: 'input', module: 'vca', port: 'ch1In', left: 220 });
        const move = vi.spyOn(app, 'moveCable').mockImplementation(() => ({}));

        app.startCableDrag(toEl, { clientX: 130, clientY: 30, shiftKey: false, ctrlKey: false, metaKey: false });
        app.updateCablePreview({ clientX: 230, clientY: 30 });
        app.endCableDrag(nextInput);

        expect(move).toHaveBeenCalledWith(cable, cable.fromEl, nextInput);
    });

    it('leaves a moved cable untouched when the target input is occupied', () => {
        const { app, cable, toEl } = setupCable();
        const occupiedInput = createJack({ direction: 'input', module: 'vca', port: 'ch1In', left: 220 });
        const move = vi.spyOn(app, 'moveCable').mockReturnValue(null);

        app.startCableDrag(toEl, { clientX: 130, clientY: 30, shiftKey: false, ctrlKey: false, metaKey: false });
        app.updateCablePreview({ clientX: 230, clientY: 30 });
        app.endCableDrag(occupiedInput);

        expect(move).toHaveBeenCalledWith(cable, cable.fromEl, occupiedInput);
        expect(cable.pathEl.classList.contains('cable-detached')).toBe(false);
    });

    it.each([true, false])('cleans up a rejected LINK drop with shift-drag %s', shiftKey => {
        const { app, cable, toEl, fromEl } = setupCable();
        const link = createJack({ direction: 'input', module: 'B', port: 'link', left: 220 });
        const reject = () => { throw new Error('Incompatible LINK cable'); };
        vi.spyOn(app.host, 'connect').mockImplementation(reject);
        vi.spyOn(app.host, 'moveCable').mockImplementation(reject);
        const start = shiftKey ? fromEl : toEl;
        app.startCableDrag(start, { clientX: 130, clientY: 30, shiftKey });
        app.updateCablePreview({ clientX: 230, clientY: 30 });
        app.endCableDrag(link);
        expect(app.visualCables).toEqual([cable]);
        expect(cable.pathEl.isConnected).toBe(true);
        expect(cable.pathEl.classList.contains('cable-detached')).toBe(false);
        expect(app.dragState).toBeNull();
        expect(app.previewPath).toBeNull();
        expect(document.body.classList.contains('cable-drag-active')).toBe(false);
    });

    it('adds another cable when a connected output is shift-dragged', () => {
        const { app, cable, fromEl } = setupCable();
        const nextInput = createJack({ direction: 'input', module: 'vca', port: 'ch1In', left: 220 });
        const remove = vi.spyOn(app, 'removeCable');
        const add = vi.spyOn(app, 'addCable').mockImplementation(() => ({}));

        app.startCableDrag(fromEl, { clientX: 30, clientY: 30, shiftKey: true, ctrlKey: false, metaKey: false });
        app.updateCablePreview({ clientX: 230, clientY: 30 });
        app.endCableDrag(nextInput);

        expect(remove).not.toHaveBeenCalled();
        expect(cable.pathEl.classList.contains('cable-detached')).toBe(false);
        expect(add).toHaveBeenCalledWith(fromEl, nextInput, expect.objectContaining({ color: expect.any(String) }));
    });

    it('keeps an occupied input cable when another connection is rejected', () => {
        const { app, cable } = setupCable();
        const nextOutput = createJack({ direction: 'output', module: 'lfo', port: 'primary', left: 220 });
        app.host.connect = vi.fn(() => null);
        app.host.disconnect = vi.fn();

        const result = app.addCable(nextOutput, cable.toEl);

        expect(result).toBeNull();
        expect(app.visualCables).toEqual([cable]);
        expect(cable.pathEl.isConnected).toBe(true);
        expect(app.host.disconnect).not.toHaveBeenCalled();
    });

    it('deletes an existing cable only after dragging its endpoint to empty space', () => {
        const { app, cable, toEl } = setupCable();
        const remove = vi.spyOn(app, 'removeCable').mockImplementation(() => {});

        app.startCableDrag(toEl, { clientX: 130, clientY: 30, shiftKey: false, ctrlKey: false, metaKey: false });
        app.updateCablePreview({ clientX: 180, clientY: 80 });
        app.endCableDrag(null);

        expect(remove).toHaveBeenCalledWith(cable);
    });

    it('restores a pending cable move when cancelled', () => {
        const { app, cable, toEl } = setupCable();
        app.startCableDrag(toEl, { clientX: 130, clientY: 30, shiftKey: false, ctrlKey: false, metaKey: false });
        app.updateCablePreview({ clientX: 180, clientY: 80 });

        app.cancelCableDrag();

        expect(cable.pathEl.classList.contains('cable-detached')).toBe(false);
        expect(app.dragState).toBeNull();
        expect(app.previewPath).toBeNull();
        expect(document.body.classList.contains('cable-drag-active')).toBe(false);
    });

    it('moves a source end when its connected output is dragged', () => {
        const { app, cable, fromEl, toEl } = setupCable();
        const nextOutput = createJack({ direction: 'output', module: 'lfo', port: 'primary', left: 220 });
        const move = vi.spyOn(app, 'moveCable').mockImplementation(() => ({}));

        app.startCableDrag(fromEl, { clientX: 30, clientY: 30, shiftKey: false, ctrlKey: false, metaKey: false });
        app.updateCablePreview({ clientX: 230, clientY: 30 });
        app.endCableDrag(nextOutput);

        expect(move).toHaveBeenCalledWith(cable, nextOutput, toEl);
    });

    it('cycles cables sharing a socket on repeated ctrl-clicks', () => {
        const { app, cable, fromEl } = setupCable();
        const otherInput = createJack({ direction: 'input', module: 'vca', port: 'ch1In', left: 220 });
        const otherPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        app.cableSvg.appendChild(otherPath);
        const otherCable = {
            fromModule: 'vco', fromPort: 'triangle', toModule: 'vca', toPort: 'ch1In',
            fromEl, toEl: otherInput, pathEl: otherPath
        };
        app.visualCables.push(otherCable);

        const event = { clientX: 30, clientY: 30, shiftKey: false, ctrlKey: true, metaKey: false };
        app.startCableDrag(fromEl, event);
        expect(app.dragState.detachedCable).toBe(cable);
        app.endCableDrag(fromEl);

        app.startCableDrag(fromEl, event);
        expect(app.dragState.detachedCable).toBe(otherCable);
        app.endCableDrag(fromEl);
    });
});
