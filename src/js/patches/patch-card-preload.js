const bindings = new WeakMap();
const cardSelector = '.patch-grid .patch-entry[data-patch-source="cloud"][data-patch-id]';

// Shared by the early rack entry and the live library. Only authorized catalogue
// results produce these cards. The patch endpoint also checks each individual read.
export function setupPatchCardPreload(surface, cloud) {
    if (!surface || !cloud?.preloadPatchId) return;
    const previous = bindings.get(surface);
    if (previous?.cloud === cloud) return previous.disconnect;
    previous?.disconnect();
    const win = surface.ownerDocument.defaultView;
    let frame = 0, hover, hoverTimer, waitingForScroll = false;
    const doc = surface.ownerDocument;
    const available = () => !surface.hidden && !doc.hidden && !win.navigator.connection?.saveData;
    const warm = (card, reason) => {
        if (available() && card && surface.contains(card)) {
            cloud.preloadPatchId(card.dataset.patchId, Number(card.dataset.patchRevision) || undefined, reason);
        }
    };
    const firstRow = () => {
        frame = 0;
        waitingForScroll = false;
        if (!available()) return;
        const first = surface.querySelector(cardSelector);
        if (!first) return;
        const { top, width, bottom } = first.getBoundingClientRect();
        if (!width) return;
        const bounds = surface.getBoundingClientRect();
        if (top >= Math.min(win.innerHeight, bounds.bottom || win.innerHeight) || bottom <= Math.max(0, bounds.top)) {
            waitingForScroll = true;
            return;
        }
        for (const card of first.parentElement.children) {
            if (Math.abs(card.getBoundingClientRect().top - top) > 1) break;
            if (card.matches(cardSelector)) warm(card, 'row');
        }
    };
    const schedule = () => { if (!frame) frame = win.requestAnimationFrame(firstRow); };
    const scrolled = () => { if (waitingForScroll) schedule(); };
    const cancelHover = () => { clearTimeout(hoverTimer); hover = null; };
    const pointerOver = event => {
        if (event.pointerType === 'touch') return;
        const card = event.target.closest?.(cardSelector);
        if (card === hover) return;
        cancelHover();
        if (card) { hover = card; hoverTimer = setTimeout(() => warm(card, 'intent'), 100); }
    };
    const pointerOut = event => { if (hover && !hover.contains(event.relatedTarget)) cancelHover(); };
    const focus = event => warm(event.target.closest?.(cardSelector), 'intent');
    const visibility = () => {
        if (doc.hidden) { cancelHover(); cloud.reconcilePatchList([]); }
        else schedule();
    };
    const observer = new win.MutationObserver(schedule);
    // Headers and grids are attached as whole sections. Preview thumbnail changes
    // inside cards do not affect which rack states are worth fetching.
    observer.observe(surface, { childList: true, attributes: true, attributeFilter: ['hidden'] });
    surface.addEventListener('pointerover', pointerOver);
    surface.addEventListener('pointerout', pointerOut);
    surface.addEventListener('focusin', focus);
    doc.addEventListener('visibilitychange', visibility);
    win.addEventListener('resize', schedule);
    win.addEventListener('scroll', scrolled, { capture: true, passive: true });
    schedule();
    const disconnect = () => {
        observer.disconnect(); win.cancelAnimationFrame(frame); cancelHover();
        surface.removeEventListener('pointerover', pointerOver);
        surface.removeEventListener('pointerout', pointerOut);
        surface.removeEventListener('focusin', focus);
        doc.removeEventListener('visibilitychange', visibility);
        win.removeEventListener('resize', schedule);
        win.removeEventListener('scroll', scrolled, true);
        if (bindings.get(surface)?.disconnect === disconnect) bindings.delete(surface);
    };
    bindings.set(surface, { cloud, disconnect });
    return disconnect;
}
