export default {
    name: 'Test - Drone Voice',
    factory: true,
    state: {
        version: 3, plugins: { core: 1 },
        modules: [
            { id: 'scan', type: 'lfo', row: 1, index: 0 },
            { id: 'drone', type: 'drone-voice', row: 1, index: 1 },
            { id: 'out', type: 'out', row: 1, index: 2 }
        ],
        params: {
            scan: { rateKnob: 0.09, waveKnob: 0, range: 0 },
            drone: { root: 0.433, spread: 0.5, morph: 0.48, scan: 0.45, seed: 11, feedback: 0.7 },
            out: { volume: 0.72 }
        },
        cables: [
            { fromModule: 'scan', fromPort: 'primary', toModule: 'drone', toPort: 'scanCv' },
            { fromModule: 'drone', fromPort: 'outL', toModule: 'out', toPort: 'L' },
            { fromModule: 'drone', fromPort: 'outR', toModule: 'out', toPort: 'R' }
        ], midiMappings: {}
    }
};
