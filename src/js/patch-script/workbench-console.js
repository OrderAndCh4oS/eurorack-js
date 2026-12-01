/** Formatting, console output buffer, and slash-style command dispatch for PatchWorkbench. */
export function stringifyConsoleValue(value) {
    try {
        return JSON.stringify(value, (_key, item) => {
            if (item instanceof ArrayBuffer) return `<ArrayBuffer ${item.byteLength} bytes>`;
            if (ArrayBuffer.isView(item)) return `<${item.constructor.name} ${item.byteLength} bytes>`;
            return item;
        });
    } catch {
        return String(value);
    }
}

export function appendWorkbenchLog(workbench, kind, message) {
    const stamp = new Date().toLocaleTimeString();
    workbench.logEntries.push({ kind, message: String(message), stamp });
    if (workbench.logEntries.length > 500) {
        workbench.logEntries.splice(0, workbench.logEntries.length - 500);
    }
    workbench.output.textContent = workbench.logEntries
        .map(entry => `[${entry.stamp}] ${entry.kind.toUpperCase()} ${entry.message}`)
        .join('\n');
    workbench.output.scrollTop = workbench.output.scrollHeight;
}

export async function runWorkbenchCommand(workbench, rawCommand, { guideUrl, referenceUrl }) {
    const command = rawCommand.trim();
    if (!command) return;
    workbench.log('command', command);
    const [name, ...args] = command.split(/\s+/);
    if (name === ':help') {
        workbench.log('info', ':modules :describe :rack :json :validate :apply :snapshot :profile start|stop|report :clear');
        workbench.log('info', `Guide: ${guideUrl} · Reference: ${referenceUrl}`);
    } else if (name === ':modules') {
        const filter = args.join(' ').toLowerCase();
        workbench.registry.getAllDefinitions()
            .filter(def => !filter || `${def.id} ${def.name}`.toLowerCase().includes(filter))
            .forEach(def => workbench.log('info', `${def.id} — ${def.name} · ${def.category} · ${def.hp}HP`));
    } else if (name === ':describe') {
        const id = args[0];
        const state = workbench.app.state.getModule(id);
        const def = workbench.registry.get(state?.type || id);
        if (!def) workbench.log('error', `Unknown module type or instance "${id || ''}"`);
        else workbench.log('info', stringifyConsoleValue({ id: state?.id, type: def.id, params: state?.params, ui: def.ui }));
    } else if (name === ':rack') {
        workbench.log('info', stringifyConsoleValue(workbench.app.host.serializePatch()));
    } else if (name === ':json') {
        workbench.log('info', JSON.stringify(workbench.app.host.serializePatch(), null, 2));
    } else if (name === ':validate') {
        await workbench.validate();
    } else if (name === ':apply') {
        await workbench.apply();
    } else if (name === ':snapshot') {
        workbench.snapshot();
    } else if (name === ':profile') {
        await runWorkbenchProfile(workbench, args[0]);
    } else if (name === ':clear') {
        workbench.logEntries = [];
        workbench.output.textContent = '';
    } else {
        workbench.log('error', `Unknown command "${name}"; use :help`);
    }
}

export async function runWorkbenchProfile(workbench, action) {
    const engine = workbench.app.host.engine;
    if (!engine) return workbench.log('error', 'Audio must be running to use profiling');
    if (action === 'start') {
        engine.setProfiling(true, { reset: true });
        workbench.log('success', 'Profiling started and counters reset');
    } else if (action === 'stop') {
        engine.setProfiling(false);
        workbench.log('success', 'Profiling stopped');
    } else if (action === 'report') {
        try {
            const report = await engine.requestProfilingReport();
            workbench.log('info', `Deadline ${report.deadlineMs.toFixed(3)}ms · blocks p50 ${report.blocks.p50.toFixed(3)} p95 ${report.blocks.p95.toFixed(3)} p99 ${report.blocks.p99.toFixed(3)}ms · ${(report.blocks.p99Utilization * 100).toFixed(1)}%`);
            Object.entries(report.modules).sort((a, b) => b[1].p99 - a[1].p99).forEach(([id, stats]) => {
                workbench.log('info', `${id}: ${stats.samples} samples · p50 ${stats.p50.toFixed(3)} · p95 ${stats.p95.toFixed(3)} · p99 ${stats.p99.toFixed(3)}ms`);
            });
        } catch (error) {
            console.warn('Profiling report request failed', { name: error?.name || 'Error' });
            workbench.log('error', error?.message || 'Could not read the profiling report. Try again.');
        }
    } else {
        workbench.log('error', 'Use :profile start, :profile stop, or :profile report');
    }
}
