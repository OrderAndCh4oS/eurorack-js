// A sixteen-step phrase provides full accents and low-velocity ghost hits.
function track(steps, accents) {
    const velocities = Array(64).fill(10);
    for (let i = 0; i < steps.length; i++) velocities[steps[i] - 1] = accents[i];
    return {
        length: 16,
        ratio: 1,
        gateLength: 25,
        delay: 0,
        swing: 50,
        rotation: 0,
        probability: 100,
        mute: 0,
        cells: Array.from({ length: 64 }, (_, i) => (steps.includes(i + 1) ? 1 : -1)),
        velocities,
    };
}

export default {
    name: 'Test - Snare Pro',
    factory: true,
    state: {
        version: 3,
        plugins: { core: 1 },
        modules: [
            { id: 'clock', type: 'clk', row: 1, index: 0 },
            { id: 'gates', type: 'gate-seq', row: 1, index: 1 },
            { id: 'voice', type: 'snare-pro', row: 1, index: 2 },
            { id: 'out', type: 'out', row: 1, index: 3 },
        ],
        params: {
            clock: { rate: 0.38 },
            gates: {
                pattern: [
                    track([5, 8, 13, 15], [10, 2, 10, 4]),
                    track([3, 11], [8, 8]),
                    track([3, 5, 8, 11, 13, 15], [8, 10, 2, 8, 10, 4]),
                    track([], []),
                ],
            },
            voice: { drive: 0.32 },
            out: { volume: 0.74 },
        },
        cables: [
            { fromModule: 'clock', fromPort: 'clock', toModule: 'gates', toPort: 'clock' },
            { fromModule: 'gates', fromPort: 'a', toModule: 'voice', toPort: 'trig' },
            { fromModule: 'gates', fromPort: 'velC', toModule: 'voice', toPort: 'vel' },
            { fromModule: 'gates', fromPort: 'b', toModule: 'voice', toPort: 'rimTrig' },
            { fromModule: 'voice', fromPort: 'out', toModule: 'out', toPort: 'L' },
            { fromModule: 'voice', fromPort: 'out', toModule: 'out', toPort: 'R' },
        ],
        midiMappings: {},
    },
};
