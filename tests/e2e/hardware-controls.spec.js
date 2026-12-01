import { openTestPatch } from './patch-library-helpers.js';
import { expect, test } from '@playwright/test';

const loadFactoryPatch = async (page, name, moduleId) => {
    await openTestPatch(page, name);
    await page.waitForFunction(id => window.eurorackApp.state.getModule(id), moduleId);
};

async function setRackMode(page, mode) {
    const toggle = page.locator('#themeModeToggle');
    const pressed = String(mode === 'dark');
    if (await toggle.getAttribute('aria-pressed') !== pressed) await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', pressed);
    await expect(page.locator('body')).toHaveClass(new RegExp(`\\btheme-${mode}\\b`));
}

for (const mode of ['light', 'dark']) {
    test(`Industrial ${mode} keeps clearance between rotary controls and across rack seams`, async ({ page }) => {
        await page.goto('/patch-preview.html');
        const crowded = await page.evaluate(async mode => {
            const { MODULE_MANIFEST } = await import('/js/rack/module-manifest.js');
            const { renderPatchPreview } = await import('/js/previews/patch-preview-frame.js');
            const failures = [];
            const leftOfSeam = [], rightOfSeam = [];
            function compare(a, b) {
                const gap = Math.hypot(b.x - a.x, b.y - a.y) - a.radius - b.radius;
                if (gap < 7.99) failures.push({ first: a.name, second: b.name, gap });
            }
            for (const { id } of MODULE_MANIFEST) {
                const modules = ['first', 'second'].map((name, index) => ({ id: name, type: id, row: 1, index }));
                const preview = await renderPatchPreview({ version: 3, plugins: { core: 1 }, params: {},
                    midiMappings: {}, cables: [], modules }, { mode });
                try {
                    const first = document.querySelector('#module-first');
                    const second = document.querySelector('#module-second');
                    const seam = second.getBoundingClientRect().left;
                    const faces = panel => [...panel.querySelectorAll('.knob')].map(knob => {
                        const box = knob.getBoundingClientRect();
                        // Knobs rotate inside their unchanging circular face and have a 1px Industrial rim.
                        return { x: box.x + box.width / 2 - seam, y: box.y + box.height / 2,
                            radius: knob.offsetWidth / 2 + 1, name: id + '.' + knob.dataset.param, visible: box.width > 0 };
                    }).filter(face => face.visible);
                    const firstFaces = faces(first);
                    if (id === 'seq') {
                        const length = firstFaces.find(face => face.name === 'seq.length');
                        const gate = first.querySelector('button[data-param="gate7"]').getBoundingClientRect();
                        const x = length.x + seam;
                        const dx = Math.max(0, gate.left - x, x - gate.right);
                        const dy = Math.max(0, gate.top - length.y, length.y - gate.bottom);
                        const gap = Math.hypot(dx, dy) - length.radius;
                        if (gap < 4) failures.push({ id, first: 'gate7', second: 'length', gap });
                    }
                    if (id === 'clk') {
                        const dial = first.querySelector('.knob');
                        const box = dial.getBoundingClientRect();
                        const x = box.x + box.width / 2, y = box.y + box.height / 2;
                        for (const [dx, dy] of [[15, 0], [-15, 0], [0, 15], [0, -15]]) {
                            if (!dial.contains(document.elementFromPoint(x + dx, y + dy))) {
                                failures.push({ id, hitTarget: [dx, dy] });
                            }
                        }
                    }
                    for (const [i, a] of firstFaces.entries()) {
                        for (const b of firstFaces.slice(i + 1)) compare(a, b);
                    }
                    // Only faces within 8px of a seam can approach a dial in the next panel.
                    leftOfSeam.push(...firstFaces.filter(a => a.x + a.radius > -8));
                    rightOfSeam.push(...faces(second).filter(b => b.x - b.radius < 8));
                } finally { preview.dispose(); }
            }
            for (const left of leftOfSeam) for (const right of rightOfSeam) compare(left, right);
            return failures;
        }, mode);
        expect(crowded).toEqual([]);
    });
}

test('module menus share the compact panel type size and the gate has a short header', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => window.eurorackApp?.host);
    const types = ['comp', 'clap', 'warm', 'gate-seq', 'prob-seq', 'slice-sampler', 'tgate'];
    await page.evaluate(types => window.eurorackApp.loadPatchState({
        version: 3, plugins: { core: 1 }, midiMappings: {}, params: {}, cables: [],
        modules: types.map((type, index) => ({ id: type, type, row: 1, index }))
    }, { managed: true }), types);

    await expect(page.locator('#module-tgate .module-label')).toHaveText('T-GATE');
    await expect(page.locator('.sidebar-module[data-module-type="tgate"]')).toContainText('TRANSIENT GATE');
    for (const mode of ['light', 'dark']) {
        await setRackMode(page, mode);
        for (const type of types.filter(type => type !== 'tgate')) {
            const menus = page.locator(`#module-${type} select`);
            await expect(menus.first()).toBeAttached();
            expect(await menus.evaluateAll(selects => [...new Set(selects.map(select =>
                getComputedStyle(select).fontSize
            ))])).toEqual(['9px']);
        }
    }
});

test('ANVIL, T-GATE and FOLD PERC use the standard COMP knob label size', async ({ page }) => {
    const types = ['comp', 'anvil', 'tgate', 'fold-perc'];
    await page.goto('/');
    await page.waitForFunction(() => window.eurorackApp?.host);
    await page.evaluate(types => window.eurorackApp.loadPatchState({
        version: 3, plugins: { core: 1 }, midiMappings: {}, params: {}, cables: [],
        modules: types.map((type, index) => ({ id: type, type, row: 1, index }))
    }, { managed: true }), types);
    for (const mode of ['light', 'dark']) {
        await setRackMode(page, mode);
        for (const type of types) {
            const labels = page.locator(`#module-${type} .knob + .knob-label`);
            const sizes = await labels.evaluateAll(items => items.map(label => getComputedStyle(label).fontSize));
            expect([...new Set(sizes)], type).toEqual(['7px']);
        }
    }
});

async function measurePanelGeometry(panel) {
    await document.fonts.ready;
    const bounds = panel.getBoundingClientRect();
    const controls = [...panel.querySelectorAll('.knob, select, .jack')];
    const labels = [...panel.querySelectorAll('.module-label, .knob-label, .jack-label, .socket-column-label')];
    const boxes = controls.map(control => {
        let box = control.getBoundingClientRect();
        // The pointer rotates with the knob. Its circular face keeps its diameter
        // while getBoundingClientRect includes the rotated square's transparent corners.
        if (control.matches('.knob')) {
            const size = control.offsetWidth * bounds.width / panel.offsetWidth;
            box = new DOMRect(box.x + (box.width - size) / 2, box.y + (box.height - size) / 2, size, size);
        }
        return { name: control.dataset.param ?? control.dataset.port, box };
    });
    for (const label of labels) {
        const range = document.createRange();
        range.selectNodeContents(label);
        boxes.push({ name: label.textContent, box: range.getBoundingClientRect() });
    }
    const context = document.createElement('canvas').getContext('2d');
    const clippedOptions = [];
    for (const menu of panel.querySelectorAll('select')) {
        const style = getComputedStyle(menu);
        context.font = [style.fontStyle, style.fontWeight, style.fontSize, style.fontFamily].join(' ');
        const available = menu.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        for (const option of menu.options) {
            if (context.measureText(option.text).width > available + 1) clippedOptions.push(option.text);
        }
    }
    const outside = boxes.filter(({ box }) => !box.width || !box.height ||
        box.left < bounds.left || box.right > bounds.right ||
        box.top < bounds.top || box.bottom > bounds.bottom);
    const overlaps = [];
    for (const [i, first] of boxes.entries()) {
        for (const second of boxes.slice(i + 1)) {
            const width = Math.min(first.box.right, second.box.right) - Math.max(first.box.left, second.box.left);
            const height = Math.min(first.box.bottom, second.box.bottom) - Math.max(first.box.top, second.box.top);
            if (width > 1 && height > 1) overlaps.push([first.name, second.name]);
        }
    }
    const obstructed = controls.filter(control => {
        const { x, y, width, height } = control.getBoundingClientRect();
        return !control.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    });
    const offCenter = [];
    function rows(selector) {
        const grouped = new Map();
        for (const control of panel.querySelectorAll(selector)) {
            const { top, height, left } = control.getBoundingClientRect();
            const y = Math.round(top + height / 2);
            if (!grouped.has(y)) grouped.set(y, []);
            grouped.get(y).push({ left, name: control.dataset.param ?? control.dataset.port });
        }
        return [...grouped].sort(([y1], [y2]) => y1 - y2)
            .map(([, row]) => {
                if (row.length === 1) {
                    const { name } = row[0];
                    const box = boxes.find(control => control.name === name).box;
                    if (Math.abs(box.x + box.width / 2 - bounds.x - bounds.width / 2) > 3) offCenter.push(name);
                }
                return row.sort((a, b) => a.left - b.left).map(item => item.name);
            });
    }
    return {
        overlaps, clippedOptions, offCenter,
        outside: outside.map(item => item.name),
        obstructed: obstructed.map(control => control.id),
        knobs: rows('.knob'),
        jacks: rows('.jack'),
        menus: controls.filter(control => control.matches('select')).map(control => control.dataset.param)
    };
}

test('joystick and granulita bottom jack labels fit and MUTES hold pads stay separated', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => window.eurorackApp?.host);
    await page.evaluate(() => window.eurorackApp.loadPatchState({
        version: 3, plugins: { core: 1 }, midiMappings: {}, params: {}, cables: [],
        modules: ['joystick', 'granulita', 'mutes'].map((type, index) => ({ type, id: type, row: 1, index }))
    }, { managed: true }));
    for (const mode of ['light', 'dark']) {
        await setRackMode(page, mode);
        for (const id of ['joystick', 'granulita']) {
            const panel = page.locator(`#module-${id}`);
            const geometry = await panel.evaluate(measurePanelGeometry);
            expect(geometry.outside, id).toEqual([]);
        }
        const pads = page.locator('#module-mutes .action-row button');
        await expect(pads).toHaveCount(4);
        const boxes = await pads.evaluateAll(buttons => buttons.map(button => {
            const { left, right, top } = button.getBoundingClientRect();
            return { left, right, top };
        }));
        for (let channel = 1; channel < boxes.length; channel++) {
            expect(boxes[channel].top).toBe(boxes[0].top);
            expect(boxes[channel].left).toBeGreaterThan(boxes[channel - 1].right);
        }
    }
});

const compactPanelLayouts = [
    {
        type: 'warm',
        hp: 6,
        knobs: [['drive', 'comp', 'hiCut'], ['gate', 'mix', 'outLvl']],
        jacks: [['inL', 'inR', 'sidechain'], ['driveCV', 'hiCutCV', 'mixCV'], ['outL', 'outR']],
        menus: ['distType', 'loCut']
    },
    {
        type: 'bd9', hp: 6,
        knobs: [['pitch', 'decay'], ['sweepAmt', 'sweepDecay'], ['click', 'scoop'], ['drive']],
        jacks: [['trig', 'vel', 'vOct'], ['decayCV', 'driveCV', 'out']],
        menus: []
    },
    {
        type: 'snare-pro', hp: 6,
        knobs: [['tune', 'body'], ['snappy', 'wireDecay'], ['tone', 'drive']],
        jacks: [['trig', 'rimTrig', 'vel'], ['tuneCV', 'snappyCV', 'wireDecayCV'], ['out']],
        menus: []
    },
    {
        type: 'anvil', hp: 8,
        knobs: [['pitch', 'morph', 'harm', 'fold'], ['attack', 'decay', 'noise']],
        jacks: [['trig', 'vel', 'vOct'], ['morphCV', 'harmCV', 'foldCV', 'decayCV'], ['out']],
        menus: ['mode']
    },
    {
        type: 'clap', hp: 4,
        knobs: [['tone', 'spread'], ['decay', 'res'], ['drive']],
        jacks: [['trig', 'vel'], ['toneCV', 'decayCV'], ['outL', 'outR']],
        menus: ['mode']
    },
    {
        type: 'strip', hp: 4,
        knobs: [['gain', 'hpf'], ['low', 'midFreq'], ['midGain', 'high']],
        jacks: [['in', 'out'], ['gainCV', 'midFreqCV']],
        menus: []
    }
];

test('compact drum and bus panels keep their controls and patch rows accessible', async ({ page }) => {
    const types = compactPanelLayouts.map(layout => layout.type);
    await page.goto('/');
    await page.waitForFunction(() => window.eurorackApp?.host);
    await page.evaluate(types => window.eurorackApp.loadPatchState({
        version: 3, plugins: { core: 1 }, midiMappings: {}, params: {}, cables: [],
        modules: types.map((type, index) => ({ id: type, type, row: 1, index }))
    }, { managed: true }), types);

    for (const mode of ['light', 'dark']) {
        await setRackMode(page, mode);
        for (const layout of compactPanelLayouts) {
            await test.step(`${layout.type} in Industrial ${mode}`, async () => {
                const panel = page.locator(`#module-${layout.type}`);
                await expect(panel).toHaveClass(new RegExp(`\\bmodule-${layout.hp}hp\\b`));
                await panel.scrollIntoViewIfNeeded();
                const geometry = await panel.evaluate(measurePanelGeometry);
                expect.soft(geometry.outside).toEqual([]);
                expect.soft(geometry.overlaps).toEqual([]);
                expect.soft(geometry.clippedOptions).toEqual([]);
                expect.soft(geometry.obstructed).toEqual([]);
                expect.soft(geometry.offCenter).toEqual([]);
                expect.soft(geometry.knobs).toEqual(layout.knobs);
                expect.soft(geometry.jacks).toEqual(layout.jacks);
                expect.soft(geometry.menus).toEqual(layout.menus);
            });
        }
    }
});

test('the Oct switch changes the pitches captured at the running worklet output', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => window.eurorackApp?.host);
    await page.evaluate(() => window.eurorackApp.loadPatchState({
        version: 3, plugins: { core: 1 }, midiMappings: {},
        modules: ['lfo', 'arp', 'out', 'granulita'].map((type, index) => ({ id: type, type, row: 1, index })),
        params: { lfo: { rateKnob: 1, range: 1, waveKnob: 1 }, arp: { chord: 0, octaves: 1 }, out: { volume: 1 } },
        cables: [
            { fromModule: 'lfo', fromPort: 'primary', toModule: 'arp', toPort: 'trigger' },
            { fromModule: 'arp', fromPort: 'cv', toModule: 'out', toPort: 'L' }
        ]
    }, { managed: true }));
    const dir = page.locator('#module-granulita select[data-param="direction"]');
    await dir.selectOption({ label: 'FWD' });
    expect(await page.evaluate(() => window.eurorackApp.state.getParam('granulita', 'direction'))).toBe(2);
    await page.locator('#startButton').click();
    await page.waitForFunction(() => window.eurorackApp.host.engine?.running);
    const pitches = () => page.evaluate(async () => {
        const { left } = await window.eurorackApp.host.engine.captureOutput({ durationSeconds: 0.2 });
        // OUT sends 5 V as full scale, and ARP sends 12 semitones per volt.
        return [...new Set(left.map(value => Math.round(value * 60)))].sort((a, b) => a - b);
    });
    const oct = page.getByRole('button', { name: 'Oct', exact: true });
    await expect(oct).toHaveAttribute('aria-pressed', 'false');
    expect(await pitches()).toEqual([0, 4, 7]);
    await oct.click();
    await expect(oct).toHaveAttribute('aria-pressed', 'true');
    expect(await pitches()).toEqual([0, 4, 7, 12, 16, 19]);
    await oct.click();
    expect(await pitches()).toEqual([0, 4, 7]);
});

test('learns joystick axes and switches without moving them during assignment', async ({ page }) => {
    await page.addInitScript(() => {
        const input = { name: 'Test controller' };
        Object.defineProperty(navigator, 'requestMIDIAccess', {
            value: async () => ({ inputs: new Map([['test', input]]) })
        });
        window.sendTestCC = (cc, value) => input.onmidimessage({ data: [0xb0, cc, value] });
    });
    await page.goto('/');
    await page.waitForFunction(() => window.eurorackApp?.midiManager?.isConnected);
    await page.evaluate(() => window.eurorackApp.loadPatchState({
        version: 3, plugins: { core: 1 }, midiMappings: {}, params: {},
        modules: [{ id: 'stick', type: 'joystick', row: 1, index: 0 }, { id: 'arp', type: 'arp', row: 1, index: 1 }], cables: []
    }, { managed: true }));
    const params = () => page.evaluate(() => {
        const state = window.eurorackApp.state;
        return [state.getParam('stick', 'x'), state.getParam('stick', 'y'), state.getParam('arp', 'octaves')];
    });
    const initial = await params();
    await page.locator('#midiLearnBtn').click();
    for (const [cc, selector] of [[10, '#module-stick button[data-param="x"]'], [11, '#module-stick button[data-param="y"]'], [12, '#module-arp .switch[data-param="octaves"]']]) {
        await page.locator(selector).click();
        await page.evaluate(n => window.sendTestCC(n, 63), cc);
        await expect(page.locator(selector)).toHaveClass(/midi-mapped/);
        expect(await params()).toEqual(initial);
    }
    await page.locator('#midiLearnBtn').click();
    await page.evaluate(() => { window.sendTestCC(10, 0); window.sendTestCC(11, 127); window.sendTestCC(12, 127); });
    expect(await params()).toEqual([-1, 1, 2]);
});

test('zooms frozen spectrogram history captured by the audio worklet', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => window.eurorackApp?.host);
    await page.evaluate(() => window.eurorackApp.loadPatchState({
        version: 3, plugins: { core: 1 }, midiMappings: {}, params: {},
        modules: [{ id: 'osc', type: 'vco', row: 1, index: 0 }, { id: 'spec', type: 'spectrogram', row: 1, index: 1 }],
        cables: [{ fromModule: 'osc', fromPort: 'triangle', toModule: 'spec', toPort: 'audio' }]
    }, { managed: true }));
    await page.locator('#startButton').click();
    await page.waitForFunction(() => window.eurorackApp.state.getModule('spec').instance.history.length >= 24);
    await page.locator('#module-spec .switch[data-param="freeze"]').click();
    const knob = page.locator('#module-spec .knob[data-param="time"]');
    const count = () => page.evaluate(() => window.eurorackApp.state.getModule('spec').instance.getExportData().history.length);
    const box = await knob.boundingBox();
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    for (const dy of [180, -180]) {
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x, y + dy);
        await page.mouse.up();
        if (dy > 0) await expect.poll(count).toBe(20);
        else await expect.poll(count).toBeGreaterThanOrEqual(24);
    }
});

test('keeps recent-module hardware controls consistent in Industrial Light', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));

    await page.goto('/');
    await page.waitForFunction(() => window.eurorackApp?.host);
    await loadFactoryPatch(page, 'Test - Probability Sequencer', 'probSeq');

    const panel = page.locator('#module-probSeq');
    await expect(panel.locator('input[type="range"]')).toHaveCount(0);
    await expect(panel.locator('.prob-seq-editor-knob .knob')).toHaveCount(2);
    await expect(panel.locator('.hardware-button')).toHaveCount(9);
    await expect(panel.locator('.hardware-select')).toHaveCount(1);

    const statusCenters = await panel.locator('.prob-seq-status-row > span').evaluateAll(items => (
        items.map(item => {
            const box = item.getBoundingClientRect();
            return box.x + box.width / 2;
        })
    ));
    expect(statusCenters).toHaveLength(4);
    expect(statusCenters[3] - statusCenters[0]).toBeGreaterThan(100);
    expect(statusCenters).toEqual([...statusCenters].sort((a, b) => a - b));

    const styles = await panel.evaluate(element => {
        const readStyle = selector => {
            const style = getComputedStyle(element.querySelector(selector));
            return {
                backgroundImage: style.backgroundImage,
                borderRadius: style.borderTopLeftRadius,
                boxShadow: style.boxShadow,
                transform: style.transform
            };
        };
        const button = element.querySelector('.prob-seq-step:not(.selected)');
        const idleButton = readStyle('.prob-seq-step:not(.selected)');
        button.classList.add('active');
        const activeButton = readStyle('.prob-seq-step.active');
        button.classList.remove('active');
        return {
            button: idleButton,
            activeButton,
            select: readStyle('.hardware-select')
        };
    });

    expect(styles.button.borderRadius).toBe('0px');
    expect(styles.button.transform).toBe('none');
    expect(styles.activeButton.transform).toBe('none');
    expect(styles.button.backgroundImage).toBe('none');
    expect(styles.button.boxShadow).toBe('none');
    expect(styles.select.boxShadow).toBe('none');

    await loadFactoryPatch(page, 'Test - CV Recorder', 'recorder');
    await expect(page.locator('#module-recorder .action-btn')).toHaveCount(4);
    await expect(page.locator('#module-recorder .switch')).toHaveCount(3);
    const establishedIndustrialStyles = await page.locator('#module-recorder').evaluate(element => {
        const action = getComputedStyle(element.querySelector('.action-btn'));
        const toggle = element.querySelector('.switch');
        const toggleStyle = getComputedStyle(toggle);
        const toggleCap = getComputedStyle(toggle, '::after');
        return {
            action: {
                backgroundImage: action.backgroundImage,
                borderRadius: action.borderTopLeftRadius
            },
            toggle: {
                height: toggleStyle.height,
                width: toggleStyle.width,
                capBackgroundImage: toggleCap.backgroundImage,
                capBorderRadius: toggleCap.borderTopLeftRadius,
                capBoxShadow: toggleCap.boxShadow
            }
        };
    });
    expect(establishedIndustrialStyles.action).toEqual({
        backgroundImage: 'none',
        borderRadius: '0px'
    });
    expect(establishedIndustrialStyles.toggle).toEqual({
        height: '22px',
        width: '14px',
        capBackgroundImage: 'none',
        capBorderRadius: '0px',
        capBoxShadow: 'none'
    });

    await loadFactoryPatch(page, 'Test - Pitch Tracker', 'tracker');
    await expect(page.locator('#module-tracker .switch')).toHaveCount(1);

    await loadFactoryPatch(page, 'Test - Shimmer', 'inputShimmer');
    await expect(page.locator('#module-inputShimmer .action-btn')).toHaveCount(2);
    await expect(page.locator('#module-inputShimmer .switch')).toHaveCount(1);

    expect(pageErrors).toEqual([]);
});
