import { describe, expect, it } from 'vitest';
import { exampleSetup } from '../examples/example';
import type { Setup } from './types';
import { validateSetup } from './validate';

const errors = (s: Setup) => validateSetup(s).filter((p) => p.level === 'error').map((p) => `${p.where}: ${p.message}`);

describe('validateSetup', () => {
  it('finds nothing wrong in the example', () => {
    expect(validateSetup(exampleSetup)).toEqual([]);
  });

  it('reports broken references and wires', () => {
    const c0 = exampleSetup.components[0];
    const w0 = exampleSetup.connections[0];
    const s: Setup = {
      ...exampleSetup,
      components: [
        ...exampleSetup.components,
        { ...c0, id: c0.id },                                       // duplicate id
        { id: 'x1', type: 'nope', stage: 'RT', position: { x: 0, y: 0 } },
        { id: 'x2', type: 'attenuator', stage: 'Mars', position: { x: 2000, y: 0 }, part: 'no-part', line: 'no-line' },
      ],
      connections: [
        ...exampleSetup.connections,
        { ...w0, id: 'w-bad', to: { component: w0.to.component, port: '99' } },
        { id: 'w-ghost', from: { component: 'ghost', port: '1' }, to: { component: c0.id, port: '1' } },
      ],
    };
    const e = errors(s).join('\n');
    expect(e).toMatch(/duplicate id/);
    expect(e).toMatch(/unknown type "nope"/);
    expect(e).toMatch(/unknown stage "Mars"/);
    expect(e).toMatch(/unknown part "no-part"/);
    expect(e).toMatch(/unknown line "no-line"/);
    expect(e).toMatch(/has no port "99"/);
    expect(e).toMatch(/no element "ghost"/);
  });

  it('warns about a wrong stage and overlapping elements', () => {
    const c0 = exampleSetup.components.find((c) => c.stage === 'RT')!;
    const s: Setup = { ...exampleSetup, components: [...exampleSetup.components, { ...c0, id: 'copy', stage: 'MXC' }] };
    const w = validateSetup(s).filter((p) => p.level === 'warning').map((p) => p.message).join('\n');
    expect(w).toMatch(/stage is "MXC" but it is drawn in "RT"/);
    expect(w).toMatch(/overlaps element/);
  });
});
