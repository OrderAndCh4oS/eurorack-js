// The device clock and underrun counter are available on the main thread.
export function measurePlaybackHealth(context) {
    let previous = null, healthyIntervals = 2;
    return (wallMs, renderLoadPercent) => {
        if (context.state !== 'running') {
            previous = null;
            healthyIntervals = 2;
            return null;
        }
        const audio = context.currentTime;
        const events = context.playbackStats?.underrunEvents ?? null;
        const prior = previous;
        previous = {wallMs, audio, events};
        if (!prior || wallMs <= prior.wallMs) return null;
        const underruns = events === null || prior.events === null ? null : Math.max(0, events - prior.events);
        const clockRatio = (audio - prior.audio) * 1000 / (wallMs - prior.wallMs);
        if (underruns > 0 || clockRatio < 0.94 || renderLoadPercent >= 100) healthyIntervals = 0;
        else healthyIntervals++;
        return {renderLoadPercent, clockRatio, underruns, overloaded: healthyIntervals < 2};
    };
}
