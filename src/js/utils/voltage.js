export function softLimitVoltage(value, limit, kneeRatio = 0.96) {
    if (!Number.isFinite(value)) return 0;
    const safeLimit = Math.max(0, Number.isFinite(limit) ? limit : 0);
    if (safeLimit === 0) return 0;

    const safeKneeRatio = Number.isFinite(kneeRatio) ? kneeRatio : 0.96;
    const ratio = Math.min(0.999999, Math.max(0, safeKneeRatio));
    const knee = safeLimit * ratio;
    const amount = Math.abs(value);
    if (amount <= knee) return value;

    const width = safeLimit - knee;
    const limited = knee + width * (1 - Math.exp(-(amount - knee) / width));
    return Math.sign(value) * Math.min(safeLimit, limited);
}

/** Protect a ±5 V audio bus while keeping the passband linear through 4.5 V. */
export function softLimitBusAudio(value) {
    if (!Number.isFinite(value)) return 0;
    const magnitude = Math.abs(value);
    if (magnitude <= 4.5) return value;
    const excess = magnitude - 4.5;
    // The shoulder starts at unit slope with zero curvature on both sides.
    return Math.sign(value) * (4.5 + 0.5 * (excess / Math.hypot(0.5, excess)));
}
