import {expect, it} from 'vitest';
import {measurePlaybackHealth} from '../../src/js/audio/playback-health.js';

it('reports sustained underruns and recovers after two clean intervals', () => {
    const ctx = {state: 'running', currentTime: 0, playbackStats: {underrunEvents: 50}};
    const update = measurePlaybackHealth(ctx);
    expect(update(0, null)).toBeNull();
    ctx.currentTime = 1;
    expect(update(1000, 40).overloaded).toBe(false);
    ctx.playbackStats.underrunEvents++;
    ctx.currentTime = 2;
    expect(update(2000, 103)).toMatchObject({overloaded: true, underruns: 1, renderLoadPercent: 103});
    ctx.currentTime = 3;
    expect(update(3000, 45).overloaded).toBe(true);
    ctx.currentTime = 4;
    expect(update(4000, 45).overloaded).toBe(false);
});

it('detects a falling-behind audio clock without device stats and discards suspended intervals', () => {
    const ctx = {state: 'running', currentTime: 0};
    const update = measurePlaybackHealth(ctx);
    update(0, null);
    ctx.currentTime = 0.5;
    expect(update(1000, null)).toMatchObject({overloaded: true, underruns: null});
    ctx.state = 'suspended';
    expect(update(3000, null)).toBeNull();
    ctx.state = 'running';
    expect(update(4000, null)).toBeNull();
    ctx.currentTime = 1.5;
    expect(update(5000, null).overloaded).toBe(false);
});
