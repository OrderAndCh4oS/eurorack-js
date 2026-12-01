// Rack, catalogue and foreground requests share a barrier with speculative reads.
const activity = new WeakMap();

export function beginForegroundLoad(doc) {
    if (!doc) return () => {};
    let state = activity.get(doc);
    if (!state) { state = { count: 0 }; activity.set(doc, state); }
    if (state.count === 0) state.done = new Promise(resolve => { state.resolve = resolve; });
    state.count++;
    let released = false;
    return () => {
        if (released) return;
        released = true;
        if (state.count > 0 && --state.count === 0) state.resolve();
    };
}

export async function waitForSpareCapacity(doc) {
    const win = doc.defaultView;
    if (doc.readyState !== 'complete') await new Promise(resolve => win.addEventListener('load', resolve, { once: true }));
    for (;;) {
        if (doc.hidden) await new Promise(resolve => doc.addEventListener('visibilitychange', resolve, { once: true }));
        const state = activity.get(doc);
        if (state?.count) await state.done;
        if (win.requestIdleCallback) await new Promise(resolve => win.requestIdleCallback(resolve));
        else await new Promise(resolve => win.setTimeout(resolve, 50));
        if (!doc.hidden && !activity.get(doc)?.count) return;
    }
}
