import { getModulePort } from '../rack/module-contract.js';
import {
    createPeakHold,
    DEFAULT_PEAK_HOLD_MS,
    formatSocketTooltip
} from '../audio/socket-probe.js';

export const SOCKET_TOOLTIP_EVENT = 'socket-tooltip-provider';
export const SOCKET_TOOLTIP_KEY = '__eurorackSocketTooltipProvider';

function dispatchProvider(doc, provider) {
    const EventCtor = doc.defaultView?.CustomEvent || globalThis.CustomEvent;
    if (typeof EventCtor === 'function') {
        doc.dispatchEvent(new EventCtor(SOCKET_TOOLTIP_EVENT, { detail: provider }));
    }
}

export function resolveSocketSpec(host, jackEl) {
    const moduleId = jackEl?.dataset?.module;
    const direction = jackEl?.dataset?.dir;
    const port = jackEl?.dataset?.port;
    if (!moduleId || !port || (direction !== 'input' && direction !== 'output')) return null;

    const moduleState = host?.state?.getModule?.(moduleId);
    const definition = moduleState ? host.registry?.get?.(moduleState.type) : null;
    const portSpec = definition ? getModulePort(definition, direction, port) : null;
    if (!portSpec) return null;

    const connected = direction === 'input'
        ? host.state.hasInputConnection(moduleId, portSpec.port)
        : host.state.cables.some(cable => cable.fromModule === moduleId && cable.fromPort === portSpec.port);

    return {
        moduleId,
        port: portSpec.port,
        label: portSpec.label || portSpec.port,
        direction,
        signal: portSpec.signal,
        specMinV: portSpec.voltage?.min,
        specMaxV: portSpec.voltage?.max,
        normalV: portSpec.voltage?.normal,
        connected
    };
}

function isAudioLive(host) {
    return Boolean(host?.engine?.running && (!host.audioCtx || host.audioCtx.state === 'running'));
}

function shouldProbeLive(host, spec) {
    if (!spec || spec.signal === 'octo-link' || !isAudioLive(host)) return false;
    // Unpatched inputs on internally-normalled modules keep a static 0V buffer,
    // so only live-probe patched inputs and outputs.
    return spec.direction === 'output' || spec.connected;
}

export function createSocketInspector({
    host,
    document: doc = globalThis.document,
    now = () => performance.now(),
    holdMs = DEFAULT_PEAK_HOLD_MS
} = {}) {
    let nextProbeId = 1;
    let activeKey = null;
    let activeJack = null;
    let activeSpec = null;
    let activeProbeId = 0;
    let latestReading = null;
    let disposed = false;
    const peakHold = createPeakHold({ holdMs });

    function stopProbe() {
        if (activeProbeId !== 0) {
            activeProbeId = 0;
            host?.setSocketProbe?.(null);
        }
        latestReading = null;
        peakHold.reset();
    }

    function clear() {
        stopProbe();
        activeKey = null;
        activeJack = null;
        activeSpec = null;
    }

    function syncTarget(jackEl) {
        if (disposed || !jackEl) {
            clear();
            return null;
        }
        const spec = resolveSocketSpec(host, jackEl);
        if (!spec) {
            clear();
            return null;
        }
        const key = `${spec.moduleId}\u0000${spec.direction}\u0000${spec.port}`;
        const wantLive = shouldProbeLive(host, spec);
        const isLive = activeProbeId !== 0;
        if (key !== activeKey || wantLive !== isLive) {
            activeKey = key;
            activeJack = jackEl;
            activeSpec = spec;
            latestReading = null;
            peakHold.reset();
            if (wantLive) {
                activeProbeId = nextProbeId++;
                host?.setSocketProbe?.({
                    probeId: activeProbeId,
                    moduleId: spec.moduleId,
                    direction: spec.direction,
                    port: spec.port
                });
            } else if (isLive) {
                activeProbeId = 0;
                host?.setSocketProbe?.(null);
            }
        } else {
            activeJack = jackEl;
            activeSpec = spec;
        }
        return spec;
    }

    const provider = {
        inspect(jackEl) {
            syncTarget(jackEl);
        },
        getText(jackEl) {
            if (!jackEl) return null;
            if (jackEl !== activeJack) syncTarget(jackEl);
            if (!activeSpec) return null;
            return formatSocketTooltip(activeSpec, activeProbeId ? latestReading : null);
        },
        clear
    };

    const unsubscribe = host?.subscribe?.(event => {
        if (disposed || !event) return;
        if (event.type === 'socket-probe') {
            if (!event.reading) {
                latestReading = null;
                peakHold.reset();
                return;
            }
            if (activeProbeId === 0 || event.reading.probeId !== activeProbeId) return;
            latestReading = peakHold.update(event.reading, now());
            return;
        }
        if (
            event.type === 'audio-started' ||
            event.type === 'audio-stopped' ||
            event.type === 'cables-changed' ||
            event.type === 'module-removed' ||
            event.type === 'patch-loaded' ||
            event.type === 'registry'
        ) {
            if (activeJack?.isConnected) syncTarget(activeJack);
            else if (activeKey !== null) clear();
        }
    }) || null;

    if (doc) {
        doc[SOCKET_TOOLTIP_KEY] = provider;
        dispatchProvider(doc, provider);
    }

    return {
        provider,
        clear,
        dispose() {
            if (disposed) return;
            disposed = true;
            clear();
            unsubscribe?.();
            if (doc) {
                if (doc[SOCKET_TOOLTIP_KEY] === provider) delete doc[SOCKET_TOOLTIP_KEY];
                dispatchProvider(doc, null);
            }
        }
    };
}
