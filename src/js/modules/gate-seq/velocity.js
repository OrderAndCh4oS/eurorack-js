// An omitted cell in a v3 pattern or preset has the original full-strength strike.
export function velocityAt(levels, step) {
    const voltage = levels?.[step];
    return Number.isFinite(voltage) ? Math.min(10, Math.max(0, voltage)) : 10;
}

export function setStepVelocity(pattern, lane, step, volts) {
    const next = Array.isArray(pattern) ? pattern.slice() : [];
    const track = next[lane];
    const velocities = Array.from({ length: 64 }, (_, i) => velocityAt(track?.velocities, i));
    velocities[step] = volts;
    // Keep partial patterns valid JSON even when the first edit addresses a later lane.
    while (next.length <= lane) next.push({});
    next[lane] = { ...track, velocities };
    return next;
}
