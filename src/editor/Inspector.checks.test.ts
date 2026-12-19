import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { exampleSetup } from '../examples/example';
import { checkSetup } from '../model/checks';
import { diffSetups } from '../model/diff';
import type { Setup } from '../model/types';
import { Inspector } from './Inspector';

const render = (setup: Setup, selection: { kind: 'component' | 'connection'; id: string } | null = null) =>
  renderToStaticMarkup(createElement(Inspector, {
    setup, selection, update: () => {}, select: () => {}, checks: checkSetup(setup), focusCheck: () => {},
  }));

// The example has no problems; taking out2-iso2 off its line makes its open port 1 a warning.
const withWarning: Setup = { ...exampleSetup, components: exampleSetup.components.map((c) => (c.id === 'out2-iso2' ? { ...c, line: undefined } : c)) };

describe('Inspector: checks and stage temperatures', () => {
  it('lists the checks in the setup inspector, clickable', () => {
    const html = render(withWarning);
    expect(html).toContain('Checks (1 warning)');
    expect(html).toMatch(/<li class="warning"><button[^>]*><b>out2-iso2<\/b>: RF port 1 is open/);
  });

  it('shows one line when there is nothing to report', () => {
    const s: Setup = { ...exampleSetup, components: [], connections: [] };
    const html = render(s);
    expect(html).toContain('No problems found.');
  });

  it('shows the checks of an element above its inspector', () => {
    const html = render(withWarning, { kind: 'component', id: 'out2-iso2' });
    expect(html).toMatch(/<ul class="checklist notes"><li class="warning"><span>RF port 1 is open/);
  });

  it('has a numeric temperature per stage, the text value as placeholder', () => {
    const s: Setup = { ...exampleSetup, stages: exampleSetup.stages.map((st) => (st.id === '4K' ? { ...st, temperatureK: 3.6 } : st)) };
    const html = render(s);
    expect(html).toContain('value="3.6"');                 // 4K: set
    expect(html).toMatch(/placeholder="0.01"[^>]*value=""/); // MXC: "~10 mK" from the text
  });
});

describe('Inspector: changes against a compared version', () => {
  it('lists the changes grouped by line, with links to added and changed items and a Copy button', () => {
    const after: Setup = structuredClone(exampleSetup);
    const att = after.components.find((c) => c.type === 'attenuator' && c.line)!;
    att.serial = 'SN-TEST-1';
    const html = renderToStaticMarkup(createElement(Inspector, {
      setup: after, selection: null, update: () => {}, select: () => {},
      diff: diffSetups(exampleSetup, after), compareName: 'snapshot', compareSetup: exampleSetup,
    }));
    expect(html).toContain('Compared with snapshot');
    expect(html).toContain('elements: 1 changed');
    expect(html).toMatch(/<li class="diff-changed"[^>]*>.*<button class="linklike">[^<]+<\/button>/);
    expect(html).toContain('SN-TEST-1');
    expect(html).toContain('>Copy</button>');
  });
});

describe('Inspector: compact view (layoutLocked)', () => {
  it('keeps details editable but offers no delete, flip, rotation or stage change', () => {
    const inst = exampleSetup.components.find((c) => exampleSetup.connections.some((w) => w.from.component === c.id))!;
    const html = (locked: boolean) => renderToStaticMarkup(createElement(Inspector, {
      setup: exampleSetup, selection: { kind: 'component', id: inst.id }, update: () => {}, select: () => {}, layoutLocked: locked,
    }));
    const open = html(false), locked = html(true);
    for (const s of ['Delete element', 'Delete this connection', 'Flipped horizontally']) {
      expect(open).toContain(s);
      expect(locked).not.toContain(s);
    }
    expect(locked).toContain('Serial number');
    expect(locked).toMatch(/<select disabled=""[^>]*>/);
  });
});
