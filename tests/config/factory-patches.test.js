import { beforeAll, describe, it, expect } from 'vitest';
import { FACTORY_PATCHES } from '../../src/js/config/factory-patches.js';
import { normalizePatch } from '../../src/js/app/patch-format.js';
import { MODULE_MANIFEST } from '../../src/js/rack/module-manifest.js';
import { assertModuleParam } from '../../src/js/rack/module-contract.js';

describe('factory-patches', () => {
    let moduleDefinitions;

    beforeAll(async () => {
        moduleDefinitions = new Map(await Promise.all(MODULE_MANIFEST.map(async entry => {
            const module = await entry.load();
            return [entry.id, module.default];
        })));
    });

    describe('patch structure and contracts', () => {
        it('declares valid v3 envelopes, modules, cables, and normalized module ports', () => {
            Object.entries(FACTORY_PATCHES).forEach(([name, patch]) => {
                expect(patch.name).toBe(name);
                expect(patch.factory).toBe(true);
                expect(patch.state.version).toBe(3);
                expect(patch.state.plugins).toEqual({ core: 1 });

                const state = normalizePatch(patch.state);
                const moduleTypes = new Map(state.modules.map(mod => [mod.id, mod.type]));

                state.cables.forEach(cable => {
                    const fromType = moduleTypes.get(cable.fromModule);
                    const toType = moduleTypes.get(cable.toModule);
                    const fromDefinition = moduleDefinitions.get(fromType);
                    const toDefinition = moduleDefinitions.get(toType);
                    const outputPorts = new Set((fromDefinition?.ui?.outputs || []).map(output => output.port));
                    const inputPorts = new Set((toDefinition?.ui?.inputs || []).map(input => input.port));

                    expect(fromType, `${name} cable references missing source module ${cable.fromModule}`).toBeDefined();
                    expect(toType, `${name} cable references missing destination module ${cable.toModule}`).toBeDefined();
                    expect(outputPorts, `${name} ${cable.fromModule} has no output port ${cable.fromPort}`).toContain(cable.fromPort);
                    expect(inputPorts, `${name} ${cable.toModule} has no input port ${cable.toPort}`).toContain(cable.toPort);
                });
            });
        });

        it('keeps every patch parameter finite and within its module UI contract', () => {
            const expectFiniteValue = value => {
                if (typeof value === 'number') {
                    expect(Number.isFinite(value)).toBe(true);
                    return;
                }
                expect(value && typeof value === 'object').toBeTruthy();
                Object.values(value).forEach(expectFiniteValue);
            };

            Object.values(FACTORY_PATCHES).forEach(patch => {
                const types = new Map(patch.state.modules.map(module => [module.id, module.type]));
                Object.entries(patch.state.params).forEach(([id, params]) => {
                    const definition = moduleDefinitions.get(types.get(id));
                    Object.entries(params).forEach(([param, value]) => {
                        assertModuleParam(definition, param, value);
                        if (typeof value === 'string') {
                            expect(definition.ui.state?.find(field => field.param === param)?.values).toContain(value);
                        } else {
                            expectFiniteValue(value);
                        }
                    });
                });
            });
        });

        it('includes and wires every custom-rendered module in Test - Custom Modules', () => {
            const patch = FACTORY_PATCHES['Test - Custom Modules'];
            expect(patch).toBeDefined();

            const types = patch.state.modules.map(mod => mod.type);
            const customRenderedTypes = [...moduleDefinitions.values()]
                .filter(definition => typeof definition.render === 'function')
                .map(definition => definition.id);
            expect(types).toEqual(expect.arrayContaining(customRenderedTypes));

            const connectedModuleIds = new Set(patch.state.cables.flatMap(cable => [
                cable.fromModule,
                cable.toModule
            ]));
            const customRenderedIds = patch.state.modules
                .filter(module => {
                    const { ui, render } = moduleDefinitions.get(module.type);
                    return render && (ui.inputs?.length || ui.outputs?.length);
                })
                .map(module => module.id);
            expect(customRenderedIds.every(id => connectedModuleIds.has(id))).toBe(true);
        });
    });
});
