/**
 * WAV file encoder for stereo audio
 * Encodes Float32 audio buffers to 16-bit PCM WAV format
 *
 * Note: Eurorack uses ±5V for audio signals. WAV files use ±1.0 normalized.
 * This encoder normalizes by dividing by 5 so 5V eurorack = 0dBFS in WAV.
 */

// Eurorack audio standard: ±5V peak
const EURORACK_AUDIO_VOLTAGE = 5;

/**
 * Encode arrays of audio buffers to a WAV blob
 * @param {Float32Array[]} buffersL - Array of left channel buffers (eurorack ±5V)
 * @param {Float32Array[]} buffersR - Array of right channel buffers (eurorack ±5V)
 * @param {number} sampleRate - Sample rate (default 44100)
 * @param {number} totalSamples - Valid samples across the buffers; the final buffer may be padded
 * @returns {Blob} WAV file as Blob
 */
export function encodeWav(buffersL, buffersR, sampleRate = 44100, totalSamples = null) {
    if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
        throw new RangeError('WAV sampleRate must be a positive finite number');
    }
    const safeSampleRate = Math.round(sampleRate);
    const leftBuffers = Array.isArray(buffersL) ? buffersL : [];
    const rightBuffers = Array.isArray(buffersR) ? buffersR : [];
    const availableSamples = leftBuffers.reduce((sum, buffer) => sum + (buffer?.length || 0), 0);
    if (totalSamples !== null && totalSamples !== undefined && !Number.isFinite(totalSamples)) {
        throw new RangeError('WAV totalSamples must be finite when provided');
    }
    const samplesToEncode = totalSamples === null || totalSamples === undefined
        ? availableSamples
        : Math.max(0, Math.min(availableSamples, Math.floor(totalSamples)));
    const numChannels = 2;
    const bitsPerSample = 16;
    const bytesPerSample = bitsPerSample / 8;
    const blockAlign = numChannels * bytesPerSample;
    const byteRate = safeSampleRate * blockAlign;
    const dataSize = samplesToEncode * blockAlign;
    const headerSize = 44;
    const fileSize = headerSize + dataSize;

    // Create buffer for entire file
    const buffer = new ArrayBuffer(fileSize);
    const view = new DataView(buffer);

    // Write RIFF header
    writeString(view, 0, 'RIFF');
    view.setUint32(4, fileSize - 8, true);  // File size minus RIFF header
    writeString(view, 8, 'WAVE');

    // Write fmt subchunk
    writeString(view, 12, 'fmt ');
    view.setUint32(16, 16, true);           // Subchunk size (16 for PCM)
    view.setUint16(20, 1, true);            // Audio format (1 = PCM)
    view.setUint16(22, numChannels, true);  // Number of channels
    view.setUint32(24, safeSampleRate, true);   // Sample rate
    view.setUint32(28, byteRate, true);     // Byte rate
    view.setUint16(32, blockAlign, true);   // Block align
    view.setUint16(34, bitsPerSample, true); // Bits per sample

    // Write data subchunk header
    writeString(view, 36, 'data');
    view.setUint32(40, dataSize, true);     // Data size

    // Write interleaved audio data
    // Normalize from eurorack ±5V to WAV ±1.0
    let offset = headerSize;
    let writtenSamples = 0;
    for (let i = 0; i < leftBuffers.length && writtenSamples < samplesToEncode; i++) {
        const bufL = leftBuffers[i];
        if (!bufL?.length) continue;
        const bufR = rightBuffers[i];
        const chunkSamples = Math.min(bufL.length, samplesToEncode - writtenSamples);
        for (let j = 0; j < chunkSamples; j++) {
            // Normalize eurorack voltage to -1..1 range, then convert to 16-bit int
            const rawL = Number.isFinite(bufL[j]) ? bufL[j] : 0;
            const rawR = bufR && j < bufR.length && Number.isFinite(bufR[j]) ? bufR[j] : 0;
            const normalizedL = rawL / EURORACK_AUDIO_VOLTAGE;
            const normalizedR = rawR / EURORACK_AUDIO_VOLTAGE;
            const sampleL = Math.max(-1, Math.min(1, normalizedL));
            const sampleR = Math.max(-1, Math.min(1, normalizedR));
            view.setInt16(offset, sampleL * 0x7FFF, true);
            offset += 2;
            view.setInt16(offset, sampleR * 0x7FFF, true);
            offset += 2;
            writtenSamples++;
        }
    }

    return new Blob([buffer], { type: 'audio/wav' });
}

/**
 * Write a string to DataView at specified offset
 */
function writeString(view, offset, string) {
    for (let i = 0; i < string.length; i++) {
        view.setUint8(offset + i, string.charCodeAt(i));
    }
}

/**
 * Trigger download of a WAV blob
 * @param {Blob} blob - WAV file blob
 * @param {string} filename - Download filename
 */
export function downloadWav(blob, filename = 'recording.wav') {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}
