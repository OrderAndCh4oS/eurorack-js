import { getPatchScriptCompletions } from './completion.js';

const MIRROR_PROPERTIES = [
    'boxSizing', 'width', 'height', 'overflowX', 'overflowY', 'borderTopWidth', 'borderRightWidth',
    'borderBottomWidth', 'borderLeftWidth', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
    'fontStyle', 'fontVariant', 'fontWeight', 'fontStretch', 'fontSize', 'fontFamily', 'lineHeight',
    'letterSpacing', 'textTransform', 'textIndent', 'textDecoration', 'tabSize'
];

function caretCoordinates(textarea, documentRef) {
    const style = documentRef.defaultView?.getComputedStyle?.(textarea);
    const mirror = documentRef.createElement('div');
    mirror.style.position = 'fixed';
    mirror.style.visibility = 'hidden';
    mirror.style.whiteSpace = 'pre-wrap';
    mirror.style.overflowWrap = 'break-word';
    mirror.style.left = '-9999px';
    MIRROR_PROPERTIES.forEach(property => { if (style?.[property]) mirror.style[property] = style[property]; });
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

export function handleWorkbenchEditorKeyDown(workbench, event) {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        void workbench.saveAndApply();
        return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault();
        if (event.shiftKey) void workbench.validate();
        else void workbench.apply();
        return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key === ' ') {
        event.preventDefault();
        workbench.updateCompletions(true);
        return;
    }
    if (!workbench.completion?.items.length) {
        if (event.key === 'Tab') {
            event.preventDefault();
            workbench.insertText('  ');
        }
        return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const delta = event.key === 'ArrowDown' ? 1 : -1;
        workbench.completionIndex = (workbench.completionIndex + delta + workbench.completion.items.length) % workbench.completion.items.length;
        renderWorkbenchCompletions(workbench);
    } else if (event.key === 'Tab' || event.key === 'Enter') {
        const item = workbench.completion.items[workbench.completionIndex];
        if (item?.unavailable) return;
        event.preventDefault();
        acceptWorkbenchCompletion(workbench, item);
    } else if (event.key === 'Escape') {
        event.preventDefault();
        hideWorkbenchCompletions(workbench);
    }
}

export function updateWorkbenchCompletions(workbench, force = false) {
    const completion = getPatchScriptCompletions({
        source: workbench.editor.value,
        cursor: workbench.editor.selectionStart,
        registry: workbench.registry,
        lastPatch: workbench.lastCompiled?.patch || null
    });
    if (!completion.items.length && !force) return hideWorkbenchCompletions(workbench);
    workbench.completion = completion;
    workbench.completionIndex = 0;
    renderWorkbenchCompletions(workbench);
}

export function renderWorkbenchCompletions(workbench) {
    if (!workbench.completion?.items.length) return hideWorkbenchCompletions(workbench);
    const point = caretCoordinates(workbench.editor, workbench.document);
    workbench.completionEl.style.left = `${Math.max(8, point.left)}px`;
    workbench.completionEl.style.top = `${Math.max(8, point.top)}px`;
    workbench.completionEl.innerHTML = '';
    workbench.completion.items.slice(0, 50).forEach((item, index) => {
        const option = workbench.document.createElement('div');
        option.id = `patch-completion-option-${index}`;
        option.className = `patch-completion${index === workbench.completionIndex ? ' selected' : ''}${item.unavailable ? ' unavailable' : ''}`;
        option.setAttribute('role', 'option');
        option.setAttribute('aria-selected', index === workbench.completionIndex ? 'true' : 'false');
        const label = workbench.document.createElement('strong');
        label.textContent = item.label;
        const detail = workbench.document.createElement('small');
        detail.textContent = item.detail || '';
        option.append(label, detail);
        option.addEventListener('mousedown', event => {
            event.preventDefault();
            if (!item.unavailable) acceptWorkbenchCompletion(workbench, item);
        });
        workbench.completionEl.appendChild(option);
    });
    workbench.completionEl.hidden = false;
    workbench.editor.setAttribute('aria-expanded', 'true');
    workbench.editor.setAttribute('aria-activedescendant', `patch-completion-option-${workbench.completionIndex}`);
}

export function acceptWorkbenchCompletion(workbench, item) {
    const { from, to } = workbench.completion;
    workbench.editor.setRangeText(item.insertText, from, to, 'end');
    workbench.editor.dispatchEvent(new Event('input', { bubbles: true }));
    hideWorkbenchCompletions(workbench);
    workbench.editor.focus();
}

export function hideWorkbenchCompletions(workbench) {
    workbench.completion = null;
    workbench.completionEl.hidden = true;
    workbench.completionEl.innerHTML = '';
    workbench.editor.setAttribute('aria-expanded', 'false');
    workbench.editor.removeAttribute('aria-activedescendant');
}
