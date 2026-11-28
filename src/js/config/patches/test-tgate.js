export default {
    name: 'Test - Transient Gate',
    factory: true,
    state: {
        version: 3,
        plugins: { core: 1 },
        modules: [
            { id: 'clock', type: 'clk', row: 1, index: 0 },
            { id: 'rhythm', type: 'euclid', row: 1, index: 1 },
            { id: 'osc', type: 'vco', row: 1, index: 2 },
            { id: 'gate', type: 'tgate', row: 1, index: 3 },
            { id: 'out', type: 'out', row: 1, index: 4 }
        ],
        params: {
            clock: { rate: 0.4 },
            rhythm: { length: 8, hits: 3 },
            osc: { coarse: 0.45 },
            gate: { threshold: -20, hold: 26, release: 145, range: -60, punch: 0.75 },
            out: { volume: 0.57 }
        },
        cables: [
            { fromModule: 'clock', fromPort: 'clock', toModule: 'rhythm', toPort: 'clock' },
            { fromModule: 'rhythm', fromPort: 'trig', toModule: 'gate', toPort: 'key' },
            { fromModule: 'osc', fromPort: 'ramp', toModule: 'gate', toPort: 'in' },
            { fromModule: 'gate', fromPort: 'out', toModule: 'out', toPort: 'L' },
            { fromModule: 'gate', fromPort: 'out', toModule: 'out', toPort: 'R' }
        ],
        midiMappings: {}
    }
};
