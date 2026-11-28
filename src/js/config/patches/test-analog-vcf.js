export default {
    name: 'Test - Stereo Analog Filter',
    factory: true,
    state: {
        version: 3, plugins: { core: 1 },
        modules: [
            { id: 'pulse', type: 'clk', row: 1, index: 0 },
            { id: 'notes', type: 'seq', row: 1, index: 1 },
            { id: 'bass', type: 'vco', row: 1, index: 2 },
            { id: 'accent', type: 'adsr', row: 1, index: 3 },
            { id: 'filter', type: 'analog-vcf', row: 1, index: 4 },
            { id: 'out', type: 'out', row: 1, index: 5 }
        ],
        params: {
            pulse: {rate: .35},
            notes: {range: 0, step2: .25, step4: .58, step5: 1, step7: .25, step8: .83},
            bass: {coarse: .23},
            accent: {attack: 0, decay: .24, sustain: .3, release: .17},
            filter: {cutoff: .32, resonance: .83, drive: .48, cvAmt: .8},
            out: {volume: .65}
        },
        cables: [
            {fromModule: 'pulse', fromPort: 'clock', toModule: 'notes', toPort: 'clock'},
            {fromModule: 'notes', fromPort: 'cv', toModule: 'bass', toPort: 'vOct'},
            {fromModule: 'notes', fromPort: 'gate', toModule: 'accent', toPort: 'gate'},
            {fromModule: 'bass', fromPort: 'ramp', toModule: 'filter', toPort: 'inL'},
            {fromModule: 'accent', fromPort: 'env', toModule: 'filter', toPort: 'cutoffCV'},
            {fromModule: 'filter', fromPort: 'outL', toModule: 'out', toPort: 'L'},
            {fromModule: 'filter', fromPort: 'outR', toModule: 'out', toPort: 'R'}
        ],
        midiMappings: {}
    }
};
