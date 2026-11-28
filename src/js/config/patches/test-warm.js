// Unequal snare and hat sends leave a stereo image for the shared kick detector.
function track(steps) {
    return {
        length: 16,
        ratio: 1,
        gateLength: 25,
        swing: 50,
        delay: 0,
        probability: 100,
        rotation: 0,
        mute: 0,
        cells: Array.from({ length: 64 }, (_, i) => (steps[i + 1] ? 1 : -1)),
        velocities: Array.from({ length: 64 }, (_, i) => steps[i + 1] ?? 10)
    };
}
export default {
    name: 'Test - Stereo Warming Unit',
    factory: true,
    state: {
        version: 3,
        plugins: { core: 1 },
        modules: [
            { id: 'clk', type: 'clk', row: 1, index: 0 },
            { id: 'rhythm', type: 'gate-seq', row: 1, index: 1 },
            { id: 'kick', type: 'kick', row: 1, index: 2 },
            { id: 'snare', type: 'snare', row: 1, index: 3 },
            { id: 'hat', type: 'hat', row: 1, index: 4 },
            { id: 'left', type: 'mix', row: 2, index: 0 },
            { id: 'right', type: 'mix', row: 2, index: 1 },
            { id: 'bus', type: 'warm', row: 2, index: 2 },
            { id: 'out', type: 'out', row: 2, index: 3 }
        ],
        params: {
            clk: { rate: 0.36 },
            rhythm: {
                pattern: [
                    track({ 1: 10, 8: 6.5, 11: 9 }),
                    track({ 5: 10, 10: 3, 13: 10, 16: 4 }),
                    track({ 1: 8, 3: 5, 5: 8, 7: 5, 9: 8, 11: 5, 13: 8, 15: 5 }),
                    track({})
                ]
            },
            kick: { model: 1, decay: 0.35 },
            snare: { model: 1, decay: 0.32 },
            hat: { model: 1, decay: 0.22 },
            left: { lvl1: 0.65, lvl2: 0.57, lvl3: 0.18 },
            right: { lvl1: 0.65, lvl2: 0.38, lvl3: 0.43 },
            bus: { distType: 1, drive: 0.55, comp: 0.55, loCut: 1, hiCut: 0.93, mix: 0.7, outLvl: 0.8 },
            out: { volume: 0.62 }
        },
        cables: [
            ['clk', 'clock', 'rhythm', 'clock'],
            ['rhythm', 'a', 'kick', 'trigger'],
            ['rhythm', 'b', 'snare', 'trigger'],
            ['rhythm', 'c', 'hat', 'trigClosed'],
            ['rhythm', 'velA', 'kick', 'vel'],
            ['rhythm', 'velB', 'snare', 'vel'],
            ['rhythm', 'velC', 'hat', 'vel'],
            ['kick', 'out', 'left', 'in1'],
            ['kick', 'out', 'right', 'in1'],
            ['snare', 'out', 'left', 'in2'],
            ['snare', 'out', 'right', 'in2'],
            ['hat', 'out', 'left', 'in3'],
            ['hat', 'out', 'right', 'in3'],
            ['left', 'out', 'bus', 'inL'],
            ['right', 'out', 'bus', 'inR'],
            ['kick', 'out', 'bus', 'sidechain'],
            ['bus', 'outL', 'out', 'L'],
            ['bus', 'outR', 'out', 'R']
        ].map(([fromModule, fromPort, toModule, toPort]) => ({ fromModule, fromPort, toModule, toPort })),
        midiMappings: {}
    }
};
