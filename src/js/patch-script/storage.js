export const PATCH_SCRIPT_STORAGE_KEY = 'eurorack-patch-scripts';
const PATCH_SCRIPT_STORAGE_VERSION = 1;
export const MAX_PATCH_SCRIPTS = 64;
export const MAX_PATCH_SCRIPT_NAME_LENGTH = 128;
export const MAX_PATCH_SCRIPT_SOURCE_BYTES = 256 * 1024;

function createId() {
    return globalThis.crypto?.randomUUID?.() || `script-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function byteLength(text) {
    return new TextEncoder().encode(text).byteLength;
}

export class PatchScriptStore {
    constructor(storage = globalThis.localStorage) {
        this.storage = storage;
        this.corrupt = false;
        this.lastError = null;
        this.data = this.load();
    }

    load() {
        let raw = null;
        try {
            raw = this.storage?.getItem(PATCH_SCRIPT_STORAGE_KEY) ?? null;
        } catch (error) {
            console.warn('Could not read patch scripts from browser storage', { name: error?.name || 'Error' });
            this.lastError = error;
            return { version: PATCH_SCRIPT_STORAGE_VERSION, activeScriptId: null, scripts: [] };
        }
        if (raw === null) return { version: PATCH_SCRIPT_STORAGE_VERSION, activeScriptId: null, scripts: [] };
        try {
            const parsed = JSON.parse(raw);
            if (parsed?.version === PATCH_SCRIPT_STORAGE_VERSION && Array.isArray(parsed.scripts)) return parsed;
            console.warn('Patch script browser bank has an unexpected format; preserving raw data');
            this.corrupt = true;
            this.lastError = new Error('Saved patch scripts could not be read.');
        } catch (error) {
            console.warn('Patch script browser bank is malformed JSON; preserving raw data', { name: error?.name || 'Error' });
            this.corrupt = true;
            this.lastError = error;
        }
        return { version: PATCH_SCRIPT_STORAGE_VERSION, activeScriptId: null, scripts: [] };
    }

    persist() {
        if (this.corrupt) {
            this.lastError = new Error('Saved patch scripts could not be overwritten because the browser bank is damaged.');
            return false;
        }
        try {
            this.storage?.setItem(PATCH_SCRIPT_STORAGE_KEY, JSON.stringify(this.data));
            this.lastError = null;
            return true;
        } catch (error) {
            console.warn('Could not save patch scripts to browser storage', { name: error?.name || 'Error' });
            this.lastError = error;
            return false;
        }
    }

    list() {
        return this.data.scripts.map(script => ({ ...script }));
    }

    get(id) {
        const script = this.data.scripts.find(item => item.id === id);
        return script ? { ...script } : null;
    }

    create(name, source) {
        const text = String(source || '');
        if (byteLength(text) > MAX_PATCH_SCRIPT_SOURCE_BYTES) {
            throw new Error(`Patch script exceeds the ${Math.round(MAX_PATCH_SCRIPT_SOURCE_BYTES / 1024)} KiB limit.`);
        }
        const trimmedName = (name?.trim() || 'Untitled Script').slice(0, MAX_PATCH_SCRIPT_NAME_LENGTH);
        if (this.data.scripts.length >= MAX_PATCH_SCRIPTS) {
            // Reclaim the oldest staged Agent patch before rejecting new scripts.
            const agentIndex = this.data.scripts.findIndex(item => item.name === 'Agent patch' && item.id !== this.data.activeScriptId);
            if (agentIndex >= 0) this.data.scripts.splice(agentIndex, 1);
            else throw new Error(`Script limit (${MAX_PATCH_SCRIPTS}) reached. Delete an unused script first.`);
        }
        const now = new Date().toISOString();
        const script = { id: createId(), name: trimmedName, source: text, created: now, updated: now };
        this.data.scripts.push(script);
        this.data.activeScriptId = script.id;
        this.persist();
        return { ...script };
    }

    update(id, changes) {
        const script = this.data.scripts.find(item => item.id === id);
        if (!script) return null;
        if (typeof changes.source === 'string' && byteLength(changes.source) > MAX_PATCH_SCRIPT_SOURCE_BYTES) {
            this.lastError = new Error(`Patch script exceeds the ${Math.round(MAX_PATCH_SCRIPT_SOURCE_BYTES / 1024)} KiB limit.`);
            return null;
        }
        if (typeof changes.name === 'string' && changes.name.trim()) {
            script.name = changes.name.trim().slice(0, MAX_PATCH_SCRIPT_NAME_LENGTH);
        }
        if (typeof changes.source === 'string') script.source = changes.source;
        script.updated = new Date().toISOString();
        this.data.activeScriptId = id;
        this.persist();
        return { ...script };
    }

    remove(id) {
        const before = this.data.scripts.length;
        this.data.scripts = this.data.scripts.filter(item => item.id !== id);
        if (this.data.activeScriptId === id) this.data.activeScriptId = this.data.scripts[0]?.id || null;
        if (before !== this.data.scripts.length) this.persist();
        return before !== this.data.scripts.length;
    }

    setActive(id) {
        if (!this.data.scripts.some(item => item.id === id)) return false;
        this.data.activeScriptId = id;
        this.persist();
        return true;
    }
}
