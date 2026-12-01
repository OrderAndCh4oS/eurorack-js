import { getPatchScriptCompletions } from './completion.js';
import { PatchDraftService, draftError } from './draft-service.js';
import { assertScriptSource } from './evaluator-limits.js';
import { formatPatchScript } from './formatter.js';
import { PatchScriptStore, MAX_PATCH_SCRIPT_SOURCE_BYTES } from './storage.js';

const plural = (count, singular, many = `${singular}s`) => `${count} ${count === 1 ? singular : many}`;
import { highlightPatchScript } from './syntax-highlighter.js';
import { ModuleSourceBrowser } from './module-source-browser.js';
import { LocalModuleStore } from '../local-modules/store.js';

const STARTER_SCRIPT_ID = '__starter__';
export const CURRENT_RACK_SCRIPT_ID = '__current_rack__';
export const PATCH_GUIDE_URL = '/docs/patch-workbench-guide';
export const PATCH_REFERENCE_URL = '/docs/patch-workbench';
const STARTER_SCRIPT = `patch()
  .module('vco', 'osc', { coarse: 0.3 })
  .module('out', 'main', { volume: 0.65 })
  .connect('osc.triangle', 'main.L')
  .connect('osc.triangle', 'main.R')
`;

function stringify(value) {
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

function patchFingerprint(patch) {
    return JSON.stringify(patch);
}

function caretCoordinates(textarea, documentRef) {
    const style = documentRef.defaultView?.getComputedStyle?.(textarea);
    const mirror = documentRef.createElement('div');
    const properties = [
        'boxSizing', 'width', 'height', 'overflowX', 'overflowY', 'borderTopWidth', 'borderRightWidth',
        'borderBottomWidth', 'borderLeftWidth', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
        'fontStyle', 'fontVariant', 'fontWeight', 'fontStretch', 'fontSize', 'fontFamily', 'lineHeight',
        'letterSpacing', 'textTransform', 'textIndent', 'textDecoration', 'tabSize'
    ];
    mirror.style.position = 'fixed';
    mirror.style.visibility = 'hidden';
    mirror.style.whiteSpace = 'pre-wrap';
    mirror.style.overflowWrap = 'break-word';
    mirror.style.left = '-9999px';
    properties.forEach(property => { if (style?.[property]) mirror.style[property] = style[property]; });
    mirror.textContent = textarea.value.slice(0, textarea.selectionStart);
    const marker = documentRef.createElement('span');
    marker.textContent = textarea.value.slice(textarea.selectionStart, textarea.selectionStart + 1) || '.';
    mirror.appendChild(marker);
    documentRef.body.appendChild(mirror);
    const rect = textarea.getBoundingClientRect();
    const point = {
        left: rect.left + marker.offsetLeft - textarea.scrollLeft,
        top: rect.top + marker.offsetTop - textarea.scrollTop + (parseFloat(style?.lineHeight) || 18)
    };
    mirror.remove();
    return point;
}

export class PatchWorkbench {
    constructor({ app, document: documentRef = document, registry, store = null, moduleStore = null, moduleFetch, evaluate, createId } = {}) {
        this.app = app;
        this.document = documentRef;
        this.registry = registry;
        this.moduleStore = moduleStore || new LocalModuleStore();
        this.moduleFetch = moduleFetch;
        this.activeTab = 'patch';
        this.store = store || new PatchScriptStore(documentRef.defaultView?.localStorage || globalThis.localStorage);
        this.lastCompiled = null;
        this.lastAppliedFingerprint = null;
        this.completion = null;
        this.completionIndex = 0;
        this.logEntries = [];
        this.autosaveTimer = null;
        this.unsubscribeHost = null;
        this.currentRackSource = null;
        this.sessionSeeded = false;
        this.sessionHasWork = false;
        this.drafts = new PatchDraftService({app, registry, document: documentRef, evaluate, createId});
        this.lastDraftSource = null;
        this.lastDraftScriptId = null;
        this.operationPending = false;
    }

    init() {
        this.createDrawer();
        this.bind();
        this.refreshScriptList();
        this.loadScript(this.store.data.activeScriptId || STARTER_SCRIPT_ID);
        this.unsubscribeHost = this.app.host.subscribe(event => this.handleHostEvent(event));
        return this;
    }

    createDrawer() {
        const drawer = this.document.createElement('section');
        drawer.id = 'patch-workbench';
        drawer.className = 'patch-workbench';
        drawer.hidden = true;
        drawer.setAttribute('aria-label', 'Patch workbench');
        drawer.innerHTML = `
            <div class="patch-workbench-resizer" role="separator" aria-orientation="horizontal" aria-label="Resize workbench" tabindex="0" title="Resize workbench"></div>
            <header class="patch-workbench-tabs">
                <div role="tablist" aria-label="Code views">
                    <button role="tab" id="workbench-patch-tab" data-tab="patch" aria-selected="true" aria-controls="workbench-patch-panel">Patch</button>
                    <button role="tab" id="workbench-modules-tab" data-tab="modules" aria-selected="false" aria-controls="workbench-modules-panel" tabindex="-1">Modules</button>
                </div>
                <button data-action="close" title="Close Code (Ctrl/Cmd+\`)" aria-label="Close Code">×</button>
            </header>
            <section id="workbench-patch-panel" class="patch-workbench-panel" role="tabpanel" aria-labelledby="workbench-patch-tab">
            <header class="patch-workbench-toolbar">
                <select data-role="scripts" aria-label="Patch script"></select>
                <input data-role="script-name" aria-label="Script name" value="Starter Voice">
                <button data-action="new" title="Create a new local patch script">New</button>
                <button data-action="delete" title="Delete the selected local patch script">Delete</button>
                <button data-action="copy" title="Copy the current patch script to the clipboard">Copy</button>
                <button data-action="load" title="Load a patch script file without running it">Load</button>
                <button data-action="save" class="primary" title="Save the script locally and apply it (Ctrl/Cmd+S)">Save</button>
                <input data-role="load-file" type="file" accept="text/javascript,.js,.txt" hidden>
                <span class="patch-workbench-spacer"></span>
                <a href="${PATCH_GUIDE_URL}">Guide</a>
                <a href="${PATCH_REFERENCE_URL}">Reference</a>
                <button data-action="snapshot" title="Replace the editor with a snapshot of the current rack">Snapshot</button>
                <button data-action="validate" title="Validate without changing the live rack (Ctrl/Cmd+Shift+Enter)">Validate</button>
                <button data-action="apply" class="primary" title="Validate and apply atomically (Ctrl/Cmd+Enter)">Apply</button>
            </header>
            <div class="patch-workbench-main">
                <div class="patch-editor-pane">
                    <div class="patch-editor-code">
                        <pre data-role="syntax-highlight" aria-hidden="true"><code></code></pre>
                        <textarea data-role="editor" spellcheck="false" aria-label="Patch script editor" aria-autocomplete="list" aria-controls="patch-workbench-completions" aria-expanded="false"></textarea>
                    </div>
                    <div id="patch-workbench-completions" data-role="completions" class="patch-completions" role="listbox" aria-label="Patch script completions" hidden></div>
                    <div data-role="status" class="patch-workbench-status">Ready</div>
                </div>
                <div class="patch-console-pane">
                    <pre data-role="output" aria-live="polite"></pre>
                    <input data-role="command" aria-label="Workbench command" placeholder=":help">
                </div>
            </div>
            </section>
            <section id="workbench-modules-panel" class="patch-workbench-panel" role="tabpanel" aria-labelledby="workbench-modules-tab" hidden></section>`;
        this.document.body.appendChild(drawer);
        this.drawer = drawer;
        this.editor = drawer.querySelector('[data-role="editor"]');
        this.syntaxHighlight = drawer.querySelector('[data-role="syntax-highlight"]');
        this.syntaxCode = this.syntaxHighlight.querySelector('code');
        this.output = drawer.querySelector('[data-role="output"]');
        this.status = drawer.querySelector('[data-role="status"]');
        this.scriptSelect = drawer.querySelector('[data-role="scripts"]');
        this.scriptName = drawer.querySelector('[data-role="script-name"]');
        this.completionEl = drawer.querySelector('[data-role="completions"]');
        this.command = drawer.querySelector('[data-role="command"]');
    }

    bind() {
        this.listenerController?.abort();
        this.listenerController = new AbortController();
        const { signal } = this.listenerController;
        const toggleButton = this.document.getElementById('patchWorkbenchToggle');
        toggleButton?.setAttribute('aria-expanded', 'false');
        toggleButton?.addEventListener('click', () => this.toggle(), { signal });
        this.drawer.querySelector('[data-action="close"]').addEventListener('click', () => this.toggle(false), { signal });
        const tabs = [...this.drawer.querySelectorAll('[data-tab]')];
        tabs.forEach((tab, index) => {
            tab.addEventListener('click', () => this.showTab(tab.dataset.tab));
            tab.addEventListener('keydown', event => {
                let next;
                if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
                else if (event.key === 'ArrowLeft') next = (index + tabs.length - 1) % tabs.length;
                else if (event.key === 'Home') next = 0;
                else if (event.key === 'End') next = tabs.length - 1;
                else return;
                event.preventDefault();
                this.showTab(tabs[next].dataset.tab);
                if (this.activeTab === tabs[next].dataset.tab) tabs[next].focus();
            });
        });
        this.drawer.querySelector('[data-action="validate"]').addEventListener('click', () => { void this.validate(); });
        this.drawer.querySelector('[data-action="apply"]').addEventListener('click', () => { void this.apply(); });
        this.drawer.querySelector('[data-action="snapshot"]').addEventListener('click', () => this.snapshot());
        this.drawer.querySelector('[data-action="new"]').addEventListener('click', () => this.newScript());
        this.drawer.querySelector('[data-action="delete"]').addEventListener('click', () => this.deleteScript());
        this.drawer.querySelector('[data-action="copy"]').addEventListener('click', () => { void this.copyScript(); });
        this.drawer.querySelector('[data-action="load"]').addEventListener('click', () => this.drawer.querySelector('[data-role="load-file"]').click());
        this.drawer.querySelector('[data-action="save"]').addEventListener('click', () => { void this.saveAndApply(); });
        this.drawer.querySelector('[data-role="load-file"]').addEventListener('change', event => { void this.loadScriptFile(event); });
        this.scriptSelect.addEventListener('change', () => {
            this.sessionHasWork = true;
            this.loadScript(this.scriptSelect.value);
        });
        this.scriptName.addEventListener('change', () => this.renameScript());
        this.editor.addEventListener('input', () => this.handleEditorInput());
        this.editor.addEventListener('scroll', () => this.syncEditorScroll());
        this.editor.addEventListener('click', () => this.updateCompletions());
        this.editor.addEventListener('keyup', event => {
            if (!['ArrowDown', 'ArrowUp', 'Tab', 'Escape'].includes(event.key)) this.updateCompletions();
        });
        this.editor.addEventListener('keydown', event => this.handleEditorKeyDown(event));
        this.command.addEventListener('keydown', event => {
            if (event.key === 'Enter') {
                event.preventDefault();
                void this.runCommand(this.command.value);
                this.command.value = '';
            }
        });
        this.document.addEventListener('keydown', event => {
            if (event.key === 'Escape' && !this.drawer.hidden && this.drawer.contains(event.target) && !this.completion?.items.length) {
                event.preventDefault();
                this.toggle(false);
                return;
            }
            if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's' &&
                !this.drawer.hidden && this.drawer.contains(event.target) && event.target !== this.editor) {
                event.preventDefault();
                if (this.activeTab === 'patch') void this.saveAndApply();
                else this.moduleBrowser?.saveDraft();
                return;
            }
            if ((event.ctrlKey || event.metaKey) && event.key === '`' && !this.app.inPlayerView) {
                event.preventDefault();
                this.toggle();
            }
        }, { signal });
        this.bindResize(signal);
    }

    bindResize(signal) {
        const handle = this.drawer.querySelector('.patch-workbench-resizer');
        const setHeight = height => {
            const win = this.document.defaultView;
            const max = (win?.innerHeight || 900) * 0.7;
            this.drawer.style.height = `${Math.max(180, Math.min(max, height))}px`;
        };
        handle.addEventListener('keydown', event => {
            if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
            event.preventDefault();
            const current = this.drawer.getBoundingClientRect().height || 300;
            setHeight(current + (event.key === 'ArrowUp' ? 24 : -24));
        });
        handle.addEventListener('pointerdown', event => {
            event.preventDefault();
            const startY = event.clientY;
            const startHeight = this.drawer.getBoundingClientRect().height;
            const win = this.document.defaultView;
            const move = next => setHeight(startHeight + startY - next.clientY);
            const stop = () => {
                this.document.removeEventListener('pointermove', move);
                this.document.removeEventListener('pointerup', stop);
                this.document.removeEventListener('pointercancel', stop);
                win?.removeEventListener('blur', stop);
            };
            this.document.addEventListener('pointermove', move, { signal });
            this.document.addEventListener('pointerup', stop, { signal });
            this.document.addEventListener('pointercancel', stop, { signal });
            win?.addEventListener('blur', stop, { signal });
        });
    }

    toggle(force = this.drawer.hidden) {
        if (!force && this.moduleBrowser?.saveDraft(false) === false) return;
        if (force) this.app.patchLibrary?.navigate('rack');
        if (force && !this.sessionSeeded && !this.sessionHasWork) this.loadCurrentRack();
        this.drawer.hidden = !force;
        const toggleButton = this.document.getElementById('patchWorkbenchToggle');
        toggleButton?.classList.toggle('active', force);
        toggleButton?.setAttribute('aria-expanded', String(force));
        if (force) {
            if (this.activeTab === 'modules') this.moduleBrowser?.focus();
            else this.editor.focus();
        } else if (this.drawer.contains(this.document.activeElement)) {
            toggleButton?.focus();
        }
        this.app.renderAllCables?.();
    }

    showTab(tab) {
        if (!['patch', 'modules'].includes(tab)) return;
        if (tab !== this.activeTab && this.moduleBrowser?.saveDraft(false) === false) return;
        this.activeTab = tab;
        this.hideCompletions();
        for (const button of this.drawer.querySelectorAll('[data-tab]')) {
            const selected = button.dataset.tab === tab;
            button.setAttribute('aria-selected', String(selected));
            button.tabIndex = selected ? 0 : -1;
            this.document.getElementById(button.getAttribute('aria-controls')).hidden = !selected;
        }
        if (tab === 'modules') {
            if (!this.moduleBrowser) {
                this.moduleBrowser = new ModuleSourceBrowser({ document: this.document, registry: this.registry,
                    localStore: this.moduleStore, ...(this.moduleFetch ? {fetch: this.moduleFetch} : {}),
                    onUse: async id => {
                        const {type} = await this.app.localModuleRuntime.activate(id);
                        // Surface worklet import errors here while the editor is open.
                        await this.app.host.engine?.ensurePluginLoaded(type);
                        const previousIds = new Set(this.app.host.serializePatch().modules.map(module => module.id));
                        try {
                            const instance = this.app.addModule(type);
                            if (!instance) throw new Error('Could not add this module to the rack.');
                            await this.app.host.syncTopology?.({ throwOnError: true });
                            return instance;
                        } catch (error) {
                            // A user renderer or DSP factory can throw after rack state
                            // was allocated, before addModule returns an instance ID.
                            for (const module of this.app.host.serializePatch().modules) {
                                if (module.type === type && !previousIds.has(module.id)) this.app.removeModule(module.id);
                            }
                            throw error;
                        }
                    },
                    copy: text => this.app.writeClipboardText
                        ? this.app.writeClipboardText(text)
                        : this.document.defaultView.navigator.clipboard.writeText(text) });
                this.moduleBrowser.mount(this.document.getElementById('workbench-modules-panel'));
            }
            void this.moduleBrowser.activate();
        }
    }

    refreshScriptList() {
        const active = this.scriptSelect?.value || this.store.data.activeScriptId || STARTER_SCRIPT_ID;
        this.scriptSelect.innerHTML = this.currentRackSource === null
            ? '<option value="__starter__">Starter Voice (read only)</option>'
            : '<option value="__current_rack__">Current Rack (session)</option><option value="__starter__">Starter Voice (read only)</option>';
        this.store.list().sort((a, b) => a.name.localeCompare(b.name)).forEach(script => {
            const option = this.document.createElement('option');
            option.value = script.id;
            option.textContent = script.name;
            this.scriptSelect.appendChild(option);
        });
        this.scriptSelect.value = [...this.scriptSelect.options].some(option => option.value === active) ? active : STARTER_SCRIPT_ID;
    }

    loadScript(id) {
        const script = id === CURRENT_RACK_SCRIPT_ID
            ? { id, name: 'Current Rack', source: this.currentRackSource ?? formatPatchScript(this.app.host.serializePatch(), this.registry) }
            : id === STARTER_SCRIPT_ID
                ? { id, name: 'Starter Voice', source: STARTER_SCRIPT }
                : this.store.get(id);
        if (!script) return this.loadScript(STARTER_SCRIPT_ID);
        if (![CURRENT_RACK_SCRIPT_ID, STARTER_SCRIPT_ID].includes(id)) this.store.setActive(id);
        this.scriptSelect.value = id;
        this.scriptName.value = script.name;
        this.scriptName.disabled = [CURRENT_RACK_SCRIPT_ID, STARTER_SCRIPT_ID].includes(id);
        this.editor.value = script.source;
        this.renderSyntax();
        this.lastCompiled = null;
        this.hideCompletions();
        this.setStatus(id === CURRENT_RACK_SCRIPT_ID
            ? 'Current rack snapshot — editing creates a local script'
            : id === STARTER_SCRIPT_ID ? 'Starter script — editing creates a local copy' : 'Saved locally');
    }

    loadCurrentRack() {
        this.currentRackSource = formatPatchScript(this.app.host.serializePatch(), this.registry);
        this.sessionSeeded = true;
        this.lastAppliedFingerprint = patchFingerprint(this.app.host.serializePatch());
        this.refreshScriptList();
        this.loadScript(CURRENT_RACK_SCRIPT_ID);
    }

    ensureEditableScript() {
        if (![CURRENT_RACK_SCRIPT_ID, STARTER_SCRIPT_ID].includes(this.scriptSelect.value)) return this.scriptSelect.value;
        const name = this.scriptSelect.value === CURRENT_RACK_SCRIPT_ID ? 'Current Rack Script' : 'Starter Voice Copy';
        const script = this.store.create(name, this.editor.value);
        this.refreshScriptList();
        this.scriptSelect.value = script.id;
        this.scriptName.value = script.name;
        this.scriptName.disabled = false;
        return script.id;
    }

    handleEditorInput() {
        this.renderSyntax();
        this.sessionHasWork = true;
        const id = this.ensureEditableScript();
        clearTimeout(this.autosaveTimer);
        this.autosaveTimer = setTimeout(() => {
            this.store.update(id, { source: this.editor.value });
            if (this.store.lastError) {
                this.setStatus('Could not save locally — copy your script to keep a backup', 'error');
            } else {
                this.setStatus(this.isRackDrifted() ? 'Saved · rack differs from last Apply' : 'Saved locally');
            }
        }, 300);
        this.updateCompletions();
    }

    newScript() {
        this.sessionHasWork = true;
        const script = this.store.create('Untitled Script', 'patch()\n');
        this.refreshScriptList();
        this.loadScript(script.id);
    }

    renameScript() {
        const id = this.scriptSelect.value;
        if ([CURRENT_RACK_SCRIPT_ID, STARTER_SCRIPT_ID].includes(id)) return;
        this.store.update(id, { name: this.scriptName.value });
        this.refreshScriptList();
        this.scriptSelect.value = id;
    }

    deleteScript() {
        const id = this.scriptSelect.value;
        if ([CURRENT_RACK_SCRIPT_ID, STARTER_SCRIPT_ID].includes(id)) return;
        if (!(this.document.defaultView?.confirm?.(`Delete "${this.scriptName.value}"?`) ?? true)) return;
        this.store.remove(id);
        this.refreshScriptList();
        this.loadScript(this.store.data.activeScriptId || STARTER_SCRIPT_ID);
    }

    async copyScript() {
        try {
            await this.document.defaultView?.navigator?.clipboard?.writeText(this.editor.value);
            this.log('success', 'Patch script copied to the clipboard');
        } catch {
            this.log('error', 'Clipboard access was not available');
        }
    }

    async loadScriptFile(event) {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (!file) return;
        if (typeof file.size === 'number' && file.size > MAX_PATCH_SCRIPT_SOURCE_BYTES) {
            const message = `Script file exceeds the ${Math.round(MAX_PATCH_SCRIPT_SOURCE_BYTES / 1024)} KiB limit.`;
            this.log('error', message);
            this.setStatus(message, 'error');
            return;
        }
        try {
            const source = await file.text();
            this.sessionHasWork = true;
            const script = this.store.create(file.name.replace(/\.(?:js|txt)$/i, ''), source);
            this.refreshScriptList();
            this.loadScript(script.id);
            this.log('info', `Loaded ${file.name}; source was not evaluated`);
        } catch (error) {
            console.warn('Could not load patch script file', { name: error?.name || 'Error' });
            const message = error?.message || 'Could not read that script file.';
            this.log('error', message);
            this.setStatus(message, 'error');
        }
    }

    async saveAndApply() {
        this.sessionHasWork = true;
        clearTimeout(this.autosaveTimer);
        const id = this.ensureEditableScript();
        this.store.update(id, { name: this.scriptName.value, source: this.editor.value });
        const applied = await this.apply();
        if (applied) this.setStatus('Saved and applied atomically', 'success');
        return applied;
    }

    setStatus(message, kind = '') {
        this.status.textContent = message;
        this.status.dataset.kind = kind;
    }

    renderSyntax() {
        const source = this.editor.value;
        this.syntaxCode.innerHTML = highlightPatchScript(source) + (source.endsWith('\n') ? ' ' : '');
        this.syncEditorScroll();
    }

    syncEditorScroll() {
        this.syntaxHighlight.scrollTop = this.editor.scrollTop;
        this.syntaxHighlight.scrollLeft = this.editor.scrollLeft;
    }

    stageAgentScript(source) {
        this.drafts.requireEditor();
        if (this.operationPending || this.drafts.isBusy) throw draftError('busy', 'A patch operation is still running.');
        assertScriptSource(source);
        // A new local script preserves the user's current code and makes agent edits reviewable.
        clearTimeout(this.autosaveTimer);
        if (![CURRENT_RACK_SCRIPT_ID, STARTER_SCRIPT_ID].includes(this.scriptSelect.value)) {
            this.store.update(this.scriptSelect.value, {source: this.editor.value});
        }
        this.sessionHasWork = true;
        const script = this.store.create('Agent patch', source);
        this.refreshScriptList();
        this.loadScript(script.id);
        this.showTab('patch');
        this.toggle(true);
    }

    async validateDraft(options = {}) {
        if (this.operationPending || this.drafts.isBusy) throw draftError('busy', 'A patch operation is still running.');
        this.operationPending = true;
        const source = this.editor.value;
        const scriptId = this.scriptSelect.value;
        this.lastCompiled = null;
        this.setStatus('Validating…');
        try {
            const compiled = await this.drafts.validate(source, options);
            if (source !== this.editor.value || scriptId !== this.scriptSelect.value) {
                throw draftError('source-changed', 'The code changed. Validate again.');
            }
            this.lastCompiled = compiled;
            this.lastDraftSource = source;
            this.lastDraftScriptId = scriptId;
            const diagnostics = this.lastCompiled.diagnostics;
            this.log('success', `Valid: ${plural(diagnostics.moduleCount, 'module')}, ${plural(diagnostics.cableCount, 'cable')}`);
            this.log('info', `Processing order: ${diagnostics.processOrder.join(' → ') || '(empty)'}`);
            diagnostics.feedbackRoutes.forEach(route => this.log('info', `Feedback delay: ${route}`));
            diagnostics.warnings.forEach(warning => this.log('warning', warning));
            this.setStatus(`Valid · ${plural(diagnostics.moduleCount, 'module')} · ${plural(diagnostics.warnings.length, 'warning')}`, 'success');
            this.updateCompletions();
            return compiled;
        } catch (error) {
            this.log('error', error.message);
            this.setStatus(error.message, 'error');
            throw error;
        } finally { this.operationPending = false; }
    }

    async validate() {
        try { return await this.validateDraft(); } catch { return null; }
    }

    async apply() {
        const compiled = this.lastCompiled && this.lastDraftSource === this.editor.value && this.lastDraftScriptId === this.scriptSelect.value
            ? this.lastCompiled : await this.validate();
        if (!compiled) return false;
        try {
            return (await this.applyDraft(compiled.draftId)).applied;
        } catch { return false; }
    }

    async applyDraft(draftId, {signal, onUnsavedChanges} = {}) {
        if (this.operationPending || this.drafts.isBusy) throw draftError('busy', 'A patch operation is still running.');
        this.operationPending = true;
        try {
            const result = await this.drafts.apply(draftId, {signal, onUnsavedChanges, isCurrent: () =>
                this.lastCompiled?.draftId === draftId && this.lastDraftSource === this.editor.value &&
                this.lastDraftScriptId === this.scriptSelect.value});
            if (!result.applied) return result;
            this.lastDraftSource = null;
            this.lastAppliedFingerprint = patchFingerprint(this.app.host.serializePatch());
            this.setStatus('Applied atomically', 'success');
            this.log('success', 'Patch applied and topology acknowledged');
            return result;
        } catch (error) {
            this.log('error', `Apply failed: ${error.message}`);
            this.setStatus(`Apply failed: ${error.message}`, 'error');
            throw error;
        } finally { this.operationPending = false; }
    }

    snapshot() {
        const source = formatPatchScript(this.app.host.serializePatch(), this.registry);
        if (this.editor.value.trim() && this.editor.value !== source &&
            !(this.document.defaultView?.confirm?.('Replace the editor with a snapshot of the current rack?') ?? true)) return;
        this.editor.value = source;
        this.handleEditorInput();
        this.lastAppliedFingerprint = patchFingerprint(this.app.host.serializePatch());
        this.setStatus('Snapshot captured from rack', 'success');
        this.log('success', 'Current rack converted to patch script');
    }

    isRackDrifted() {
        return !!this.lastAppliedFingerprint && patchFingerprint(this.app.host.serializePatch()) !== this.lastAppliedFingerprint;
    }

    handleHostEvent(event) {
        // Keep performance MIDI out of the text console, which redraws its history for every entry.
        if (event.type === 'module-event' && event.event?.type === 'midi-notes') return;
        if (['module-event', 'module-error', 'audio-error', 'audio-started', 'audio-stopped'].includes(event.type)) {
            this.log(event.type.includes('error') ? 'error' : 'event', `${event.type}: ${stringify(event.diagnostic || event.error || event.event || '')}`);
        }
        const driftMessage = 'Saved · rack differs from last Apply';
        if (['module-added', 'module-removed', 'cables-changed', 'param-changed', 'midi-mappings-changed', 'patch-loaded'].includes(event.type)
            && this.status.textContent !== driftMessage && this.isRackDrifted()) {
            this.setStatus(driftMessage, 'warning');
        }
    }

    log(kind, message) {
        const stamp = new Date().toLocaleTimeString();
        this.logEntries.push({ kind, message: String(message), stamp });
        if (this.logEntries.length > 500) this.logEntries.splice(0, this.logEntries.length - 500);
        this.output.textContent = this.logEntries.map(entry => `[${entry.stamp}] ${entry.kind.toUpperCase()} ${entry.message}`).join('\n');
        this.output.scrollTop = this.output.scrollHeight;
    }

    async runCommand(rawCommand) {
        const command = rawCommand.trim();
        if (!command) return;
        this.log('command', command);
        const [name, ...args] = command.split(/\s+/);
        if (name === ':help') {
            this.log('info', ':modules :describe :rack :json :validate :apply :snapshot :profile start|stop|report :clear');
            this.log('info', `Guide: ${PATCH_GUIDE_URL} · Reference: ${PATCH_REFERENCE_URL}`);
        } else if (name === ':modules') {
            const filter = args.join(' ').toLowerCase();
            this.registry.getAllDefinitions().filter(def => !filter || `${def.id} ${def.name}`.toLowerCase().includes(filter))
                .forEach(def => this.log('info', `${def.id} — ${def.name} · ${def.category} · ${def.hp}HP`));
        } else if (name === ':describe') {
            const id = args[0];
            const state = this.app.state.getModule(id);
            const def = this.registry.get(state?.type || id);
            if (!def) this.log('error', `Unknown module type or instance "${id || ''}"`);
            else this.log('info', stringify({ id: state?.id, type: def.id, params: state?.params, ui: def.ui }));
        } else if (name === ':rack') {
            this.log('info', stringify(this.app.host.serializePatch()));
        } else if (name === ':json') {
            this.log('info', JSON.stringify(this.app.host.serializePatch(), null, 2));
        } else if (name === ':validate') {
            await this.validate();
        } else if (name === ':apply') {
            await this.apply();
        } else if (name === ':snapshot') {
            this.snapshot();
        } else if (name === ':profile') {
            await this.profile(args[0]);
        } else if (name === ':clear') {
            this.logEntries = [];
            this.output.textContent = '';
        } else {
            this.log('error', `Unknown command "${name}"; use :help`);
        }
    }

    async profile(action) {
        const engine = this.app.host.engine;
        if (!engine) return this.log('error', 'Audio must be running to use profiling');
        if (action === 'start') {
            engine.setProfiling(true, { reset: true });
            this.log('success', 'Profiling started and counters reset');
        } else if (action === 'stop') {
            engine.setProfiling(false);
            this.log('success', 'Profiling stopped');
        } else if (action === 'report') {
            try {
                const report = await engine.requestProfilingReport();
                this.log('info', `Deadline ${report.deadlineMs.toFixed(3)}ms · blocks p50 ${report.blocks.p50.toFixed(3)} p95 ${report.blocks.p95.toFixed(3)} p99 ${report.blocks.p99.toFixed(3)}ms · ${(report.blocks.p99Utilization * 100).toFixed(1)}%`);
                Object.entries(report.modules).sort((a, b) => b[1].p99 - a[1].p99).forEach(([id, stats]) => {
                    this.log('info', `${id}: ${stats.samples} samples · p50 ${stats.p50.toFixed(3)} · p95 ${stats.p95.toFixed(3)} · p99 ${stats.p99.toFixed(3)}ms`);
                });
            } catch (error) {
                console.warn('Profiling report request failed', { name: error?.name || 'Error' });
                this.log('error', error?.message || 'Could not read the profiling report. Try again.');
            }
        } else this.log('error', 'Use :profile start, :profile stop, or :profile report');
    }

    handleEditorKeyDown(event) {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
            event.preventDefault();
            void this.saveAndApply();
            return;
        }
        if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
            event.preventDefault();
            if (event.shiftKey) void this.validate();
            else void this.apply();
            return;
        }
        if ((event.ctrlKey || event.metaKey) && event.key === ' ') {
            event.preventDefault();
            this.updateCompletions(true);
            return;
        }
        if (!this.completion?.items.length) {
            if (event.key === 'Tab') {
                event.preventDefault();
                this.insertText('  ');
            }
            return;
        }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            const delta = event.key === 'ArrowDown' ? 1 : -1;
            this.completionIndex = (this.completionIndex + delta + this.completion.items.length) % this.completion.items.length;
            this.renderCompletions();
        } else if (event.key === 'Tab' || event.key === 'Enter') {
            const item = this.completion.items[this.completionIndex];
            if (item?.unavailable) return;
            event.preventDefault();
            this.acceptCompletion(item);
        } else if (event.key === 'Escape') {
            event.preventDefault();
            this.hideCompletions();
        }
    }

    insertText(text) {
        const start = this.editor.selectionStart;
        this.editor.setRangeText(text, start, this.editor.selectionEnd, 'end');
        this.editor.dispatchEvent(new Event('input', { bubbles: true }));
    }

    updateCompletions(force = false) {
        const completion = getPatchScriptCompletions({
            source: this.editor.value,
            cursor: this.editor.selectionStart,
            registry: this.registry,
            lastPatch: this.lastCompiled?.patch || null
        });
        if (!completion.items.length && !force) return this.hideCompletions();
        this.completion = completion;
        this.completionIndex = 0;
        this.renderCompletions();
    }

    renderCompletions() {
        if (!this.completion?.items.length) return this.hideCompletions();
        const point = caretCoordinates(this.editor, this.document);
        this.completionEl.style.left = `${Math.max(8, point.left)}px`;
        this.completionEl.style.top = `${Math.max(8, point.top)}px`;
        this.completionEl.innerHTML = '';
        this.completion.items.slice(0, 50).forEach((item, index) => {
            const option = this.document.createElement('div');
            option.id = `patch-completion-option-${index}`;
            option.className = `patch-completion${index === this.completionIndex ? ' selected' : ''}${item.unavailable ? ' unavailable' : ''}`;
            option.setAttribute('role', 'option');
            option.setAttribute('aria-selected', index === this.completionIndex ? 'true' : 'false');
            const label = this.document.createElement('strong');
            label.textContent = item.label;
            const detail = this.document.createElement('small');
            detail.textContent = item.detail || '';
            option.append(label, detail);
            option.addEventListener('mousedown', event => {
                event.preventDefault();
                if (!item.unavailable) this.acceptCompletion(item);
            });
            this.completionEl.appendChild(option);
        });
        this.completionEl.hidden = false;
        this.editor.setAttribute('aria-expanded', 'true');
        this.editor.setAttribute('aria-activedescendant', `patch-completion-option-${this.completionIndex}`);
    }

    acceptCompletion(item) {
        const { from, to } = this.completion;
        this.editor.setRangeText(item.insertText, from, to, 'end');
        this.editor.dispatchEvent(new Event('input', { bubbles: true }));
        this.hideCompletions();
        this.editor.focus();
    }

    hideCompletions() {
        this.completion = null;
        this.completionEl.hidden = true;
        this.completionEl.innerHTML = '';
        this.editor.setAttribute('aria-expanded', 'false');
        this.editor.removeAttribute('aria-activedescendant');
    }

    dispose() {
        clearTimeout(this.autosaveTimer);
        this.listenerController?.abort();
        this.unsubscribeHost?.();
        this.drafts.dispose();
        this.moduleBrowser?.dispose();
        this.drawer?.remove();
    }
}

export function createPatchWorkbench(options) {
    return new PatchWorkbench(options);
}
