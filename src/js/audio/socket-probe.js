export const DEFAULT_PEAK_HOLD_MS = 400;

export function createSocketAccumulator() {
    return {
        samples: 0,
        finiteCount: 0,
        nonFiniteCount: 0,
        currentV: 0,
        currentFinite: false,
        minV: Infinity,
        maxV: -Infinity,
        sumV: 0,
        sumSq: 0
    };
}

export function resetSocketAccumulator(acc) {
    acc.samples = 0;
    acc.finiteCount = 0;
    acc.nonFiniteCount = 0;
    acc.currentV = 0;
    acc.currentFinite = false;
    acc.minV = Infinity;
    acc.maxV = -Infinity;
    acc.sumV = 0;
    acc.sumSq = 0;
}

export function accumulateSocketBuffer(acc, buffer) {
    const length = buffer.length;
    if (length === 0) return;
    let finiteCount = acc.finiteCount;
    let nonFiniteCount = acc.nonFiniteCount;
    let minV = acc.minV;
    let maxV = acc.maxV;
    let sumV = acc.sumV;
    let sumSq = acc.sumSq;
    for (let i = 0; i < length; i += 1) {
        const value = buffer[i];
        if (Number.isFinite(value)) {
            if (value < minV) minV = value;
            if (value > maxV) maxV = value;
            sumV += value;
            sumSq += value * value;
            finiteCount += 1;
        } else {
            nonFiniteCount += 1;
        }
    }
    const last = buffer[length - 1];
    acc.samples += length;
    acc.finiteCount = finiteCount;
    acc.nonFiniteCount = nonFiniteCount;
    acc.currentFinite = Number.isFinite(last);
    acc.currentV = acc.currentFinite ? last : 0;
    acc.minV = minV;
    acc.maxV = maxV;
    acc.sumV = sumV;
    acc.sumSq = sumSq;
}

export function snapshotSocketAccumulator(acc, probeId, sampleRate) {
    if (acc.samples === 0) return null;
    const hasFinite = acc.finiteCount > 0;
    return {
        probeId,
        samples: acc.samples,
        windowMs: sampleRate > 0 ? (acc.samples * 1000) / sampleRate : 0,
        currentV: acc.currentFinite ? acc.currentV : null,
        minV: hasFinite ? acc.minV : null,
        maxV: hasFinite ? acc.maxV : null,
        rmsV: hasFinite ? Math.sqrt(acc.sumSq / acc.finiteCount) : null,
        dcOffsetV: hasFinite ? acc.sumV / acc.finiteCount : null,
        nonFiniteCount: acc.nonFiniteCount
    };
}

function formatSpecBound(value, { signed = false } = {}) {
    if (!Number.isFinite(value)) return '?';
    const rounded = Math.round(value * 100) / 100;
    const clean = Object.is(rounded, -0) ? 0 : rounded;
    const text = String(clean);
    return signed && clean > 0 ? `+${text}` : text;
}

export function formatSignedVolts(value) {
    if (!Number.isFinite(value)) return 'NaN';
    const clean = Math.abs(value) < 0.005 ? 0 : value;
    const sign = clean < 0 ? '-' : '+';
    return `${sign}${Math.abs(clean).toFixed(2)}V`;
}

export function formatVolts(value) {
    if (!Number.isFinite(value)) return 'NaN';
    const clean = Math.abs(value) < 0.005 ? 0 : value;
    return `${clean.toFixed(2)}V`;
}

export function formatSocketSpecLine(spec) {
    const endpoint = `${spec.moduleId}.${spec.port}`;
    if (spec.signal === 'octo-link') {
        return `${endpoint} · octo-link · 8 lanes`;
    }
    const min = formatSpecBound(spec.specMinV);
    const max = formatSpecBound(spec.specMaxV, { signed: true });
    const base = `${endpoint} · ${spec.signal} · ${min}..${max}V`;
    if (spec.direction === 'input' && !spec.connected) {
        const normal = formatSpecBound(spec.normalV ?? 0);
        return `${base} · unpatched (norm ${normal}V)`;
    }
    return base;
}

export function createPeakHold({ holdMs = DEFAULT_PEAK_HOLD_MS } = {}) {
    let minV = null;
    let maxV = null;
    let minAt = -Infinity;
    let maxAt = -Infinity;

    return {
        update(reading, nowMs) {
            if (!reading) return null;
            if (reading.minV !== null && Number.isFinite(reading.minV)) {
                if (minV === null || reading.minV <= minV || nowMs - minAt >= holdMs) {
                    minV = reading.minV;
                    minAt = nowMs;
                }
            } else if (nowMs - minAt >= holdMs) {
                minV = null;
            }
            if (reading.maxV !== null && Number.isFinite(reading.maxV)) {
                if (maxV === null || reading.maxV >= maxV || nowMs - maxAt >= holdMs) {
                    maxV = reading.maxV;
                    maxAt = nowMs;
                }
            } else if (nowMs - maxAt >= holdMs) {
                maxV = null;
            }
            return {
                ...reading,
                minV,
                maxV
            };
        },
        reset() {
            minV = null;
            maxV = null;
            minAt = -Infinity;
            maxAt = -Infinity;
        }
    };
}

export function formatSocketLiveLine(spec, reading) {
    if (!reading) return null;
    if (reading.minV === null && reading.maxV === null) {
        return reading.nonFiniteCount > 0 ? 'NaN / non-finite' : null;
    }
    const parts = [
        `now ${formatSignedVolts(reading.currentV)}`,
        `min ${formatSignedVolts(reading.minV)}`,
        `max ${formatSignedVolts(reading.maxV)}`
    ];
    if (spec.signal === 'audio' || spec.signal === 'any') {
        parts.push(`RMS ${formatVolts(reading.rmsV)}`);
    }
    if (reading.nonFiniteCount > 0) {
        parts.push('NaN');
    }
    return parts.join(' · ');
}

export function formatSocketTooltip(spec, reading = null) {
    const header = formatSocketSpecLine(spec);
    const live = formatSocketLiveLine(spec, reading);
    return live ? `${header}\n${live}` : header;
}
