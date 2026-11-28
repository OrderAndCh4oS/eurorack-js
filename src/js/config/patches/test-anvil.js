const rhythm = [1, -1, 1, 1, 1, -1, 2, 1];
const accents = [10, 10, 4, 7, 9, 10, 3, 6];

export default {
    name: 'Test - Anvil',
    factory: true,
    state: {
        version: 3,
        plugins: { core: 1 },
        modules: [
            { id: 'clock', type: 'clk', row: 1, index: 0 },
            { id: 'steps', type: 'gate-seq', row: 1, index: 1 },
            { id: 'metal', type: 'anvil', row: 1, index: 2 },
            { id: 'out', type: 'out', row: 1, index: 3 }
        ],
        params: {
            clock: { rate: 0.4 },
            steps: {
                pattern: [
                    {
                        length: 8,
                        ratio: 1,
                        gateLength: 22,
                        cells: Array.from({ length: 64 }, (_, i) => rhythm[i % 8]),
                        velocities: Array.from({ length: 64 }, (_, i) => accents[i % 8])
                    }
                ]
            },
            metal: {
                mode: 2,
                pitch: 0.34,
                morph: 0.15,
                harm: 0.72,
                fold: 0.31,
                attack: 0.03,
                decay: 0.65,
                noise: 0.18
            },
            out: { volume: 0.65 }
        },
        cables: [
            { fromModule: 'clock', fromPort: 'clock', toModule: 'steps', toPort: 'clock' },
            { fromModule: 'steps', fromPort: 'a', toModule: 'metal', toPort: 'trig' },
            { fromModule: 'steps', fromPort: 'velA', toModule: 'metal', toPort: 'vel' },
            { fromModule: 'metal', fromPort: 'out', toModule: 'out', toPort: 'L' },
            { fromModule: 'metal', fromPort: 'out', toModule: 'out', toPort: 'R' }
        ],
        midiMappings: {}
    }
};
