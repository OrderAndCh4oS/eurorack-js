import { switchValues } from '../rack/control-domain.js';
import {
    createKnob,
    createJack,
    createSwitch,
    createLED,
    createButtonBank,
    createActionButton
} from './toolkit/components.js';
import {
    createRow,
    createSection,
    createSpacer
} from './toolkit/layout.js';

function appendInputGroup(container, label, inputs, moduleId, defaultSignal) {
    if (!inputs.length) return;
    container.appendChild(createSection(label));
    const row = createRow();
    inputs.forEach(inDef => {
        row.appendChild(createJack({
            id: inDef.port,
            label: inDef.label,
            moduleId,
            direction: 'input',
            signal: inDef.signal || defaultSignal
        }));
    });
    container.appendChild(row);
}

function findSocketDefinition(ui, socketRef) {
    const port = typeof socketRef === 'string' ? socketRef : socketRef.port;
    const input = ui.inputs?.find(item => item.port === port);
    const output = ui.outputs?.find(item => item.port === port);
    const definition = input || output;

    if (!definition) return null;

    return {
        ...definition,
        label: socketRef.label || definition.label,
        direction: output ? 'output' : 'input'
    };
}

function createSocketJack(ui, socketRef, moduleId) {
    const definition = findSocketDefinition(ui, socketRef);
    if (!definition) return null;

    return createJack({
        id: definition.port,
        label: definition.label,
        moduleId,
        direction: definition.direction,
        signal: definition.signal || 'any'
    });
}

function renderSocketLayout(container, ui, moduleId) {
    const layout = ui.socketLayout;
    const sectionLabel = layout.label || layout.section;

    if (sectionLabel) {
        container.appendChild(createSection(sectionLabel));
    }

    const split = document.createElement('div');
    split.className = ['socket-split', layout.className].filter(Boolean).join(' ');

    layout.columns.forEach(column => {
        const columnEl = document.createElement('div');
        columnEl.className = ['socket-column', column.className].filter(Boolean).join(' ');

        if (column.label) {
            const label = document.createElement('div');
            label.className = 'socket-column-label';
            label.textContent = column.label;
            columnEl.appendChild(label);
        }

        const grid = document.createElement('div');
        grid.className = ['socket-grid', column.gridClassName].filter(Boolean).join(' ');
        if (column.columns) {
            grid.style.gridTemplateColumns = `repeat(${column.columns}, minmax(0, 1fr))`;
        }

        column.ports.forEach(socketRef => {
            const jack = createSocketJack(ui, socketRef, moduleId);
            if (jack) grid.appendChild(jack);
        });

        columnEl.appendChild(grid);
        split.appendChild(columnEl);
    });

    container.appendChild(split);
}

/**
 * Render declarative module UI controls and jack layouts into a module panel container.
 */
export function renderDeclarativeUI(container, ui, moduleId, onParamChange, onCleanup) {
    if (ui.leds?.length) {
        const ledRow = createRow();
        ui.leds.forEach(ledId => {
            ledRow.appendChild(createLED({
                id: ledId,
                moduleId,
                color: 'green'
            }));
        });
        container.appendChild(ledRow);
    }

    if (ui.knobs?.length) {
        const needsRow = ui.knobs.length > 2;
        const knobContainer = needsRow ? createRow() : container;

        ui.knobs.forEach(knobDef => {
            const knobEl = createKnob({
                id: knobDef.id,
                label: knobDef.label,
                moduleId,
                value: knobDef.default,
                min: knobDef.min,
                max: knobDef.max,
                step: knobDef.step || 0,
                param: knobDef.param,
                small: knobDef.small || false,
                onChange: value => onParamChange(knobDef.param, value)
            });
            knobContainer.appendChild(knobEl);
        });

        if (needsRow) {
            container.appendChild(knobContainer);
        }
    }

    if (ui.switches?.length) {
        const switchRow = createRow();
        ui.switches.forEach(swDef => {
            const swEl = createSwitch({
                id: swDef.id,
                label: swDef.label,
                moduleId,
                value: swDef.default ?? switchValues(swDef)[0],
                values: switchValues(swDef),
                positions: swDef.positions,
                param: swDef.param,
                onChange: value => onParamChange(swDef.param, value)
            });
            switchRow.appendChild(swEl);
        });
        container.appendChild(switchRow);
    }

    if (ui.buttons?.length) {
        if (ui.buttons[0]?.values) {
            ui.buttons.forEach(btnDef => {
                const bankEl = createButtonBank({
                    id: btnDef.id,
                    label: btnDef.label,
                    moduleId,
                    values: btnDef.values,
                    defaultValue: btnDef.default,
                    param: btnDef.param,
                    onChange: value => onParamChange(btnDef.param, value)
                });
                container.appendChild(bankEl);
            });
        } else {
            container.appendChild(createSection('Gates'));
            const row = createRow('toggle-row');
            ui.buttons.forEach(btnDef => {
                const btn = document.createElement('button');
                btn.type = 'button';
                const initialActive = !!btnDef.default;
                btn.className = `toggle-btn${initialActive ? ' active' : ''}`;
                btn.dataset.module = moduleId;
                btn.dataset.param = btnDef.param;
                btn.dataset.rendererManaged = 'true';
                btn.title = btnDef.label;
                btn.setAttribute('aria-label', btnDef.label);
                btn.setAttribute('aria-pressed', String(initialActive));
                btn.addEventListener('click', () => {
                    const value = btn.classList.toggle('active') ? 1 : 0;
                    btn.setAttribute('aria-pressed', String(value === 1));
                    onParamChange(btnDef.param, value);
                });
                row.appendChild(btn);
            });
            container.appendChild(row);
        }
    }

    if (ui.actions?.length) {
        const row = createRow('action-row');
        ui.actions.forEach(actionDef => {
            const btn = createActionButton({
                id: actionDef.id,
                label: actionDef.label,
                moduleId,
                value: actionDef.default || 0,
                mode: actionDef.mode || 'toggle',
                param: actionDef.param,
                onCleanup,
                onChange: value => onParamChange(actionDef.param, value)
            });
            row.appendChild(btn);
        });
        container.appendChild(row);
    }

    container.appendChild(createSpacer());

    if (ui.socketLayout) {
        renderSocketLayout(container, ui, moduleId);
        return;
    }

    if (ui.outputs?.length) {
        container.appendChild(createSection('Out'));
        const outRow = createRow();
        ui.outputs.forEach(outDef => {
            outRow.appendChild(createJack({
                id: outDef.port,
                label: outDef.label,
                moduleId,
                direction: 'output',
                signal: outDef.signal || 'any'
            }));
        });
        container.appendChild(outRow);
    }

    if (ui.inputs?.length) {
        if (ui.inputs.length > 4) {
            const cvInputs = ui.inputs.filter(i => i.id.startsWith('cv') || i.signal === 'cv');
            const trigInputs = ui.inputs.filter(i => i.id.startsWith('trig') || i.signal === 'trigger');
            const otherInputs = ui.inputs.filter(i =>
                !i.id.startsWith('cv') && !i.id.startsWith('trig') &&
                i.signal !== 'cv' && i.signal !== 'trigger'
            );
            appendInputGroup(container, 'CV In', cvInputs, moduleId, 'cv');
            appendInputGroup(container, 'Trig In', trigInputs, moduleId, 'trigger');
            appendInputGroup(container, 'In', otherInputs, moduleId, 'any');
        } else {
            appendInputGroup(container, 'In', ui.inputs, moduleId, 'any');
        }
    }
}
