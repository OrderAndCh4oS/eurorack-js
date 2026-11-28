// The Blackman-windowed low-pass is tabulated in output-sample units: pitching
// up expands the number of source taps without widening the output transition band.
const resolution = 512;
const radius = 16;
const wing = new Float32Array(radius * resolution + 1);
for (let i = 0; i < wing.length; i++) {
    const x = i / resolution;
    const phase = Math.PI * x / radius;
    const cutoff = Math.PI * 0.90 * x;
    const window = 0.42 + 0.5 * Math.cos(phase) + 0.08 * Math.cos(2 * phase);
    wing[i] = window * (i ? Math.sin(cutoff) / cutoff : 1);
}

export function readTransposedKit(pcm, start, end, position, speed, linear) {
    const extent = radius * speed;
    const first = Math.ceil(position - extent);
    const last = Math.floor(position + extent);
    const scale = resolution / speed;
    let sum = 0, weights = 0;
    for (let i = first; i <= last; i++) {
        const weight = wing[Math.round(Math.abs(i - position) * scale)];
        const at = Math.max(start, Math.min(end - 1, i));
        sum += weight * pcm[at];
        weights += weight;
    }
    // Continuous pitch CV crosses unity without switching readers abruptly.
    const mix = Math.min(1, (speed - 1) * 4);
    return linear + mix * (sum / weights - linear);
}
