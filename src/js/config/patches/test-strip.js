export default {
    name: 'Test - Console Strip',
    factory: true,
    state: {
        version: 3,
        plugins: { core: 1 },
        modules: [
            { id: 'clock', type: 'clk', row: 1, index: 0 },
            { id: 'notes', type: 'seq', row: 1, index: 1 },
            { id: 'string', type: 'pluck', row: 1, index: 2 },
            { id: 'channel', type: 'strip', row: 1, index: 3 },
            { id: 'out', type: 'out', row: 1, index: 4 }
        ],
        params: {
            clock: { rate: 0.31 },
            notes: {
                step1: 0,
                step2: 0.25,
                step3: 0.5,
                step4: 0.2,
                step5: 0.75,
                step6: 0.5,
                step7: 0.25,
                step8: 0.08,
                range: 1,
                length: 8
            },
            string: { pitch: 0.35, decay: 0.77, damp: 0.73, position: 0.36 },
            channel: {
                gain: 0.72,
                hpf: 35,
                low: 2,
                midFreq: Math.log(350 / 150) / Math.log(4000 / 150),
                midGain: -5,
                high: 3
            },
            out: { volume: 0.63 }
        },
        cables: [
            ['clock', 'clock', 'notes', 'clock'],
            ['clock', 'clock', 'string', 'trigger'],
            ['notes', 'cv', 'string', 'vOct'],
            ['string', 'out', 'channel', 'in'],
            ['channel', 'out', 'out', 'L'],
            ['channel', 'out', 'out', 'R']
        ].map(([fromModule, fromPort, toModule, toPort]) => ({ fromModule, fromPort, toModule, toPort })),
        midiMappings: {}
    }
};
