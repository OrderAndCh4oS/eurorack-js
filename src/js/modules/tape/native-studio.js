import { createNativeDspKernel } from '../../utils/native-dsp-kernel.js';

const feedbackNormalization = Math.tanh(1.5);

export function createNativeStudioRecorders() {
    const kernel = createNativeDspKernel();
    if (!kernel) return null;
    return [0, 1].map(channel => {
        let lastDrive = NaN, gain = 1, normalization = 1;
        return {
            process(input, tail, drive, feedback, noise) {
                if (drive !== lastDrive) {
                    lastDrive = drive;
                    gain = 1 + drive * 6;
                    normalization = Math.tanh(gain);
                }
                return kernel.tape_record(channel, input, tail, drive, gain, normalization, feedback, noise, feedbackNormalization);
            },
            reset() { kernel.tape_reset(channel); }
        };
    });
}
