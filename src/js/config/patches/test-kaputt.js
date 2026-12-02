// One-based step numbers match the GATE SEQ panel. A cell of 1 fires once.
function track(hits, settings = {}) {
    return {
        length: 16, ratio: 1, gateLength: 25, delay: 0, swing: 50, rotation: 0, probability: 100, mute: 0,
        cells: Array.from({ length: 64 }, (_, i) => (hits.includes(i + 1) ? 1 : -1)),
        ...settings
    };
}
const run = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
// Four bars of pad gates. Full-length gates tie consecutive steps into one held press.
const held = steps => track(steps, { length: 64, gateLength: 100 });

export default {
    name: 'Test - KAPUTT',
    factory: true,
    state: {
        version: 3,
        plugins: { core: 1 },
        modules: [
            { id: 'clk', type: 'clk', row: 1, index: 0 },
            { id: 'drums', type: 'gate-seq', row: 1, index: 1 },
            { id: 'kick', type: 'kick', row: 1, index: 2 },
            { id: 'snare', type: 'snare', row: 1, index: 3 },
            { id: 'hat', type: 'hat', row: 1, index: 4 },
            { id: 'mix', type: 'mix', row: 1, index: 5 },
            { id: 'breaks', type: 'gate-seq', row: 2, index: 0 },
            { id: 'kaputt', type: 'kaputt', row: 2, index: 1 },
            { id: 'out', type: 'out', row: 2, index: 2 }
        ],
        params: {
            // 0.1 Hz × 100000^0.3806 = 8 Hz: sixteenth notes at 120 BPM.
            clk: { rate: 0.3806 },
            drums: {
                pattern: [
                    track([1, 7, 9, 11]),
                    track([5, 13, 16]),
                    track([1, 3, 5, 7, 9, 11, 13, 15]),
                    track([])
                ]
            },
            kick: { model: 1 }, snare: { model: 1 }, hat: { model: 1 },
            mix: { lvl1: 0.6, lvl2: 0.45, lvl3: 0.3 },
            breaks: {
                pattern: [
                    held([...run(15, 16), ...run(47, 48), ...run(61, 64)]),
                    held(run(29, 32)),
                    held(run(41, 44)),
                    held([...run(21, 24), ...run(53, 56)])
                ]
            },
            kaputt: { amtStutter: 0.5 },
            out: { volume: 0.7 }
        },
        cables: [
            { fromModule: 'clk', fromPort: 'clock', toModule: 'drums', toPort: 'clock' },
            { fromModule: 'clk', fromPort: 'clock', toModule: 'breaks', toPort: 'clock' },
            { fromModule: 'clk', fromPort: 'clock', toModule: 'kaputt', toPort: 'clk' },
            { fromModule: 'drums', fromPort: 'a', toModule: 'kick', toPort: 'trigger' },
            { fromModule: 'drums', fromPort: 'b', toModule: 'snare', toPort: 'trigger' },
            { fromModule: 'drums', fromPort: 'c', toModule: 'hat', toPort: 'trigClosed' },
            { fromModule: 'kick', fromPort: 'out', toModule: 'mix', toPort: 'in1' },
            { fromModule: 'snare', fromPort: 'out', toModule: 'mix', toPort: 'in2' },
            { fromModule: 'hat', fromPort: 'out', toModule: 'mix', toPort: 'in3' },
            { fromModule: 'mix', fromPort: 'out', toModule: 'kaputt', toPort: 'inL' },
            { fromModule: 'breaks', fromPort: 'a', toModule: 'kaputt', toPort: 'gStutter' },
            { fromModule: 'breaks', fromPort: 'b', toModule: 'kaputt', toPort: 'gReverse' },
            { fromModule: 'breaks', fromPort: 'c', toModule: 'kaputt', toPort: 'gScramble' },
            { fromModule: 'breaks', fromPort: 'd', toModule: 'kaputt', toPort: 'gCrush' },
            { fromModule: 'kaputt', fromPort: 'outL', toModule: 'out', toPort: 'L' },
            { fromModule: 'kaputt', fromPort: 'outR', toModule: 'out', toPort: 'R' }
        ],
        midiMappings: {}
    }
};
