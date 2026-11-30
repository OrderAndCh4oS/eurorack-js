import { expect, it } from 'vitest';
import { createStudioRecorder } from '../../src/js/modules/tape/index.js';
import { createNativeStudioRecorders } from '../../src/js/modules/tape/native-studio.js';

it('matches the original 4× Studio record transfer and keeps private stereo histories', () => {
    const native = createNativeStudioRecorders();
    expect(native).toHaveLength(2);
    const reference = [createStudioRecorder(), createStudioRecorder()];
    let maxError = 0;
    for (let i = 0; i < 16384; i++) {
        if (i === 5589) {
            native[1].reset();
            reference[1].reset();
        }
        for (let ch = 0; ch < 2; ch++) {
            const input = i % 79 === 0 ? (ch ? -30 : 30) : 4.9 * Math.sin(i * (ch ? .031 : .19));
            const feedbackSignal = (ch ? -.43 : .44) + 4 * Math.cos(i * (ch ? .21 : .071));
            const drive = i < 4000 ? 0 : i > 8500 ? 1 : (i - 4000) / 4500;
            const feedback = i < 2000 ? 0 : .98;
            const noise = .003 * Math.sin(i * 1.347);
            const expected = reference[ch].process(input, feedbackSignal, drive, feedback, noise);
            const actual = native[ch].process(input, feedbackSignal, drive, feedback, noise);
            maxError = Math.max(maxError, Math.abs(actual - expected));
        }
    }
    expect(maxError).toBeLessThan(2e-14);
});
