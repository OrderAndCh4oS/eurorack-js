// Per-step voltages keep quiet pickups audible when the backbeat saturates.
function drumTrack(hits) {
    return {
        length: 16, ratio: 1, gateLength: 25, swing: 50, delay: 0, probability: 100, rotation: 0, mute: 0,
        cells: Array.from({ length: 64 }, (_, i) => hits[i + 1] ? 1 : -1),
        velocities: Array.from({ length: 64 }, (_, i) => hits[i + 1] ?? 10)
    };
}

export default {
    name: 'Test - Stereo Saturation',
    factory: true,
    state: {
        version: 3,
        plugins: { core: 1 },
        modules: [
            { id: 'clock', type: 'clk', row: 1, index: 0 },
            { id: 'gates', type: 'gate-seq', row: 1, index: 1 },
            { id: 'kick', type: 'kick', row: 1, index: 2 },
            { id: 'snare', type: 'snare', row: 1, index: 3 },
            { id: 'hat', type: 'hat', row: 1, index: 4 },
            { id: 'bus', type: 'mix', row: 1, index: 5 },
            { id: 'color', type: 'sat', row: 1, index: 6 },
            { id: 'out', type: 'out', row: 1, index: 7 }
        ],
        params: {
            clock: { rate: 0.38 },
            gates: { pattern: [
                drumTrack({ 1: 10, 8: 6.5, 11: 9 }),
                drumTrack({ 5: 10, 10: 3, 12: 4, 13: 10, 16: 3.5 }),
                drumTrack({ 1: 8, 3: 5, 5: 7, 7: 5, 9: 8, 11: 5, 13: 7, 15: 6 }),
                drumTrack({})
            ] },
            kick: { model: 1, decay: 0.32 }, snare: { model: 1, decay: 0.28 }, hat: { model: 1, decay: 0.22 },
            bus: { lvl1: 0.64, lvl2: 0.46, lvl3: 0.28 },
            color: { drive: 0.58, bias: 0.2, mix: 0.76 }, out: { volume: 0.55 }
        },
        cables: [
            { fromModule: 'clock', fromPort: 'clock', toModule: 'gates', toPort: 'clock' },
            { fromModule: 'gates', fromPort: 'a', toModule: 'kick', toPort: 'trigger' },
            { fromModule: 'gates', fromPort: 'b', toModule: 'snare', toPort: 'trigger' },
            { fromModule: 'gates', fromPort: 'c', toModule: 'hat', toPort: 'trigClosed' },
            { fromModule: 'gates', fromPort: 'velA', toModule: 'kick', toPort: 'vel' },
            { fromModule: 'gates', fromPort: 'velB', toModule: 'snare', toPort: 'vel' },
            { fromModule: 'gates', fromPort: 'velC', toModule: 'hat', toPort: 'vel' },
            { fromModule: 'kick', fromPort: 'out', toModule: 'bus', toPort: 'in1' },
            { fromModule: 'snare', fromPort: 'out', toModule: 'bus', toPort: 'in2' },
            { fromModule: 'hat', fromPort: 'out', toModule: 'bus', toPort: 'in3' },
            { fromModule: 'bus', fromPort: 'out', toModule: 'color', toPort: 'inL' },
            { fromModule: 'color', fromPort: 'outL', toModule: 'out', toPort: 'L' },
            { fromModule: 'color', fromPort: 'outR', toModule: 'out', toPort: 'R' }
        ],
        midiMappings: {}
    }
};
