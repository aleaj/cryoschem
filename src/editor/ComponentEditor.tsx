/**
 * Modal editor for user-defined component types (Setup.customTypes).
 * Works on a string-valued draft so half-typed numbers survive; the CustomTypeDef is derived on every render
 * and checked with validateCustomType. The document is only touched on Save (one undo step, done by the caller).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { defaultParams, slugifyTypeId, typeIdTaken, validateCustomType } from '../library/registry';
import { nodeSize } from '../layout/geometry';
import { allCategories, categoryColor, isBuiltinCategory } from '../model/categories';
import { fillTemplate } from '../model/resolve';
import { PORT_KINDS, type ComponentType, type CustomTypeDef, type ParamDef, type ParamValue, type PortDef, type PortKind, type Setup, type SimModel } from '../model/types';
import { normalizeSymbolSvg } from '../symbols/customSvg';
import { SYMBOL_IDS, SymbolGlyph, SymbolSvg } from '../symbols/Symbol';
import { CategoryColorPicker } from './CategoryColorPicker';
import './componentEditor.css';

type Side = PortDef['side'];
const SIDES: Side[] = ['top', 'bottom', 'left', 'right'];

interface PortRow { rk: number; id: string; label: string; side: Side; offset: string; kind: PortKind }
const KIND_LABEL: Record<PortKind, string> = { rf: 'RF', 'dc-bus': 'DC loom', 'dc-pair': 'DC pair', 'dc-pin': 'DC pin' };
interface ParamRow { rk: number; key: string; label: string; unit: string; kind: ParamDef['kind']; def: string }

export interface Draft {
  name: string;
  id: string;
  /** True once the user typed an id (or when editing an existing type): stop deriving it from the name. */
  idEdited: boolean;
  category: string;
  description: string;
  symbolMode: 'builtin' | 'svg';
  symbol: string;
  svgText: string;
  ports: PortRow[];
  params: ParamRow[];
  flowIn: string;
  flowOut: string;
  simKind: SimModel['kind'];
  simParam: string;
  summary: string;
}

export interface EditorInit {
  draft: Draft;
  /** Id of the custom type being edited; undefined for a new type. */
  originalId?: string;
  /** Heading, e.g. "New component type". */
  title: string;
  /** Extra remark shown next to the preview. */
  note?: string;
}

let rkCounter = 0;
const rk = () => ++rkCounter;

const portRow = (p: PortDef): PortRow => ({
  rk: rk(), id: p.id, label: p.label ?? '', side: p.side, offset: p.offset === undefined ? '' : String(Math.round(p.offset * 1e4) / 1e4),
  kind: p.kind ?? 'rf',
});
const paramRow = (p: ParamDef): ParamRow => ({
  rk: rk(), key: p.key, label: p.label, unit: p.unit ?? '', kind: p.kind, def: p.default === undefined ? '' : String(p.default),
});
const simParamOf = (sim: SimModel) => (sim.kind === 'attenuator' ? sim.param : sim.kind === 'amplifier' ? sim.gainParam : '');

export function newDraft(setup: Setup): EditorInit {
  return {
    title: 'New component type',
    draft: {
      name: '', id: slugifyTypeId('', setup), idEdited: false, category: 'Custom', description: '',
      symbolMode: 'builtin', symbol: '', svgText: '',
      ports: [portRow({ id: '1', side: 'top' }), portRow({ id: '2', side: 'bottom' })],
      params: [], flowIn: '1', flowOut: '2', simKind: 'none', simParam: '', summary: '',
    },
  };
}

function draftFromDef(def: Omit<CustomTypeDef, 'id'> & { id: string }, idEdited: boolean): Draft {
  return {
    name: def.name, id: def.id, idEdited, category: def.category, description: def.description ?? '',
    symbolMode: def.svg ? 'svg' : 'builtin', symbol: def.symbol, svgText: def.svg ?? '',
    ports: def.ports.map(portRow), params: def.params.map(paramRow),
    flowIn: def.flow?.[0] ?? '', flowOut: def.flow?.[1] ?? '',
    simKind: def.sim.kind, simParam: simParamOf(def.sim), summary: def.summary ?? '',
  };
}

export function draftFromCustom(def: CustomTypeDef, _setup: Setup): EditorInit {
  return { title: `Edit component type "${def.name}"`, originalId: def.id, draft: draftFromDef(def, true) };
}

/** Prefill from a built-in type. Ports are a static snapshot at the default parameters. */
export function draftFromBuiltin(t: ComponentType, setup: Setup): EditorInit {
  const name = `${t.name} (custom)`;
  const d = draftFromDef({
    id: slugifyTypeId(name, setup), name, category: t.category, symbol: t.symbol, svg: t.svg,
    ports: t.ports(defaultParams(t.id, setup)), params: t.params, flow: t.flow, sim: t.sim,
    summary: t.summary, description: t.description,
  }, false);
  return {
    title: `Customise a copy of "${t.name}"`, draft: d,
    // ports(params) with a declared argument = the port list depends on parameters (switch throws, device ports).
    note: t.ports.length === 0 ? undefined : 'The port list is a fixed snapshot taken at the default parameter values. In the copy, parameters no longer change the number of ports.',
  };
}

/** Draft → definition (may be invalid; validateCustomType reports why). */
function toDef(d: Draft, svg: string): CustomTypeDef {
  const ports: PortDef[] = d.ports.map((r) => {
    const p: PortDef = { id: r.id.trim(), side: r.side };
    if (r.label.trim()) p.label = r.label.trim();
    if (r.offset.trim() !== '') p.offset = Number(r.offset);
    if (r.kind !== 'rf') p.kind = r.kind; // 'rf' is the default and is not stored
    return p;
  });
  const params: ParamDef[] = d.params.map((r) => {
    const p: ParamDef = { key: r.key.trim(), label: r.label.trim() || r.key.trim(), kind: r.kind };
    if (r.unit.trim()) p.unit = r.unit.trim();
    if (r.kind === 'number' ? r.def.trim() !== '' : r.def !== '') {
      p.default = r.kind === 'number' ? Number(r.def) : r.kind === 'boolean' ? r.def === 'true' : r.def;
    }
    return p;
  });
  const sim: SimModel = d.simKind === 'attenuator' ? { kind: 'attenuator', param: d.simParam }
    : d.simKind === 'amplifier' ? { kind: 'amplifier', gainParam: d.simParam }
      : { kind: d.simKind };
  const def: CustomTypeDef = {
    id: d.id.trim(), name: d.name.trim(), category: d.category.trim() || 'Custom', symbol: d.symbol, ports, params, sim,
  };
  if (d.symbolMode === 'svg' && svg) def.svg = svg;
  if (d.flowIn && d.flowOut) def.flow = [d.flowIn, d.flowOut];
  if (d.summary.trim()) def.summary = d.summary.trim();
  if (d.description.trim()) def.description = d.description.trim();
  return def;
}

/** Node width used for the preview (layout/geometry.ts nodeSize). */
export function previewWidth(ports: PortDef[], symbol?: string): number {
  return nodeSize(ports, symbol).width;
}

function Preview({ def }: { def: CustomTypeDef }) {
  const { width: W, height: H } = nodeSize(def.ports, def.svg ? undefined : def.symbol);
  const PAD = 22;
  const pos = (p: PortDef) => {
    const o = Number.isFinite(p.offset) ? Math.min(1, Math.max(0, p.offset!)) : 0.5;
    switch (p.side) {
      case 'top': return { x: o * W, y: 0 };
      case 'bottom': return { x: o * W, y: H };
      case 'left': return { x: 0, y: o * H };
      default: return { x: W, y: o * H };
    }
  };
  const vw = W + 2 * PAD, vh = H + 2 * PAD, scale = Math.min(3, 250 / vw, 250 / vh);
  return (
    <svg className="ce-preview-svg" width={vw * scale} height={vh * scale} viewBox={`${-PAD} ${-PAD} ${vw} ${vh}`}>
      <rect x={0} y={0} width={W} height={H} className="ce-preview-box" />
      <SymbolGlyph symbol={def.symbol} svg={def.svg} width={W} height={H} portCount={def.ports.length} ports={def.ports} />
      {def.ports.map((p, i) => {
        const { x, y } = pos(p);
        const lab = p.id || `#${i + 1}`;
        const t = p.side === 'top' ? { x, y: y - 4, a: 'middle' } : p.side === 'bottom' ? { x, y: y + 9, a: 'middle' }
          : p.side === 'left' ? { x: x - 4, y: y + 2, a: 'end' } : { x: x + 4, y: y + 2, a: 'start' };
        return (
          <g key={i}>
            <circle cx={x} cy={y} r={1.9} className="ce-port-dot" />
            <text x={t.x} y={t.y} textAnchor={t.a as 'middle'} className="ce-port-lab">{lab}</text>
          </g>
        );
      })}
    </svg>
  );
}

interface Props {
  setup: Setup;
  init: EditorInit;
  onClose: () => void;
  /**
   * `categoryColour`: colour chosen for the type's category in this dialog (undefined = not touched,
   * null = remove the colour). The caller applies it in the same undo step as the type.
   */
  onSave: (def: CustomTypeDef, originalId?: string, categoryColour?: string | null) => void;
}

export function ComponentEditor({ setup, init, onClose, onSave }: Props) {
  const [d, setD] = useState<Draft>(init.draft);
  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));
  const { originalId } = init;

  const usedBy = useMemo(() => {
    if (!originalId) return { comps: 0, parts: 0 };
    return {
      comps: setup.components.filter((c) => c.type === originalId).length,
      parts: setup.parts.filter((p) => p.type === originalId).length,
    };
  }, [setup, originalId]);
  const idLocked = usedBy.comps + usedBy.parts > 0;

  // Existing categories (built-in and user) for the picker; "Custom" is offered even before it exists.
  const categories = useMemo(() => {
    const all = allCategories(setup);
    return all.includes('Custom') ? all : [...all, 'Custom'];
  }, [setup]);
  const [newCat, setNewCat] = useState(() => !categories.includes(init.draft.category));
  /** Colour picked in this dialog per category name (null = remove); applied on save for the chosen category. */
  const [catColours, setCatColours] = useState<Record<string, string | null>>({});
  const catName = d.category.trim() || 'Custom';
  const shownColour = catName in catColours ? (catColours[catName] ?? undefined) : categoryColor(setup, catName);

  const svg = useMemo(() => (d.symbolMode === 'svg' && d.svgText.trim() ? normalizeSymbolSvg(d.svgText) : ''), [d.symbolMode, d.svgText]);
  const def = useMemo(() => toDef(d, svg), [d, svg]);

  const errors = useMemo(() => {
    const e = validateCustomType(def, setup);
    if (def.id && def.id !== originalId && typeIdTaken(def.id, setup) && !e.some((m) => m.includes('built-in'))) {
      e.push(`Type id "${def.id}" is already used by another custom type.`);
    }
    if (!!d.flowIn !== !!d.flowOut) e.push('Signal flow: choose both an input and an output port, or none.');
    if (d.flowIn && d.flowIn === d.flowOut) e.push('Signal flow: input and output must be different ports.');
    return e;
  }, [def, setup, originalId, d.flowIn, d.flowOut]);

  const warnings = useMemo(() => {
    const w: string[] = [];
    if (d.symbolMode === 'svg' && d.svgText.trim() && !svg) w.push('The SVG contains nothing drawable after sanitising (only paths, lines, rects, circles, ellipses, polylines, polygons and text are kept). The symbol will show as "?".');
    if (d.symbolMode === 'svg' && !d.svgText.trim()) w.push('No SVG markup given; the built-in symbol selected below is used instead.');
    return w;
  }, [d.symbolMode, d.svgText, svg]);

  // Wires on components of this type whose port would disappear.
  const orphaned = useMemo(() => {
    if (!originalId) return 0;
    const comps = new Set(setup.components.filter((c) => c.type === originalId).map((c) => c.id));
    if (!comps.size) return 0;
    const keep = new Set(def.ports.map((p) => p.id));
    return setup.connections.filter((w) => [w.from, w.to].some((r) => comps.has(r.component) && !keep.has(r.port))).length;
  }, [setup, originalId, def.ports]);

  // Escape closes; keep the document's undo shortcuts away while the dialog is open.
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); return; }
      if ((e.ctrlKey || e.metaKey) && ['z', 'y', 's'].includes(e.key.toLowerCase())) {
        e.stopPropagation();
        if (e.key.toLowerCase() === 's') e.preventDefault();
      }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [onClose]);

  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => { nameRef.current?.focus(); }, []);

  const setName = (name: string) => {
    if (d.idEdited) set({ name });
    else set({ name, id: slugifyTypeId(name, setup) });
  };

  const updPort = (i: number, patch: Partial<PortRow>) => {
    setD((x) => {
      const old = x.ports[i];
      const ports = x.ports.map((p, k) => (k === i ? { ...p, ...patch } : p));
      // Keep the signal-flow selection attached to a renamed port.
      const ren = (f: string) => (patch.id !== undefined && f === old.id ? patch.id : f);
      return { ...x, ports, flowIn: ren(x.flowIn), flowOut: ren(x.flowOut) };
    });
  };
  const movePort = (i: number, dir: -1 | 1) => setD((x) => {
    const j = i + dir;
    if (j < 0 || j >= x.ports.length) return x;
    const ports = [...x.ports];
    [ports[i], ports[j]] = [ports[j], ports[i]];
    return { ...x, ports };
  });
  const addPort = () => setD((x) => {
    let n = x.ports.length + 1;
    while (x.ports.some((p) => p.id === String(n))) n++;
    return { ...x, ports: [...x.ports, portRow({ id: String(n), side: 'left' })] };
  });
  const removePort = (i: number) => setD((x) => {
    const gone = x.ports[i].id;
    return {
      ...x, ports: x.ports.filter((_, k) => k !== i),
      flowIn: x.flowIn === gone ? '' : x.flowIn, flowOut: x.flowOut === gone ? '' : x.flowOut,
    };
  });

  const updParam = (i: number, patch: Partial<ParamRow>) => setD((x) => {
    const old = x.params[i];
    const params = x.params.map((p, k) => (k === i ? { ...p, ...patch } : p));
    if (patch.kind && patch.kind !== old.kind) params[i].def = '';
    const simParam = patch.key !== undefined && x.simParam === old.key ? patch.key : x.simParam;
    return { ...x, params, simParam };
  });
  const addParam = () => setD((x) => ({ ...x, params: [...x.params, { rk: rk(), key: '', label: '', unit: '', kind: 'number', def: '' }] }));
  const removeParam = (i: number) => setD((x) => ({ ...x, params: x.params.filter((_, k) => k !== i) }));

  const loadSvg = () => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = '.svg,image/svg+xml';
    i.onchange = async () => { const f = i.files?.[0]; if (f) set({ svgText: await f.text(), symbolMode: 'svg' }); };
    i.click();
  };

  const portIds = d.ports.map((p) => p.id.trim()).filter(Boolean);
  const numericParams = d.params.filter((p) => p.kind === 'number' && p.key.trim());

  const example = useMemo(() => {
    if (!def.summary) return '';
    const defaults: Record<string, ParamValue> = {};
    def.params.forEach((p) => { if (p.default !== undefined) defaults[p.key] = p.default; });
    return fillTemplate(def.summary, defaults) ?? '(empty: a referenced parameter has no default)';
  }, [def]);

  const save = () => { if (!errors.length) onSave(def, originalId, catName in catColours ? catColours[catName] : undefined); };

  return (
    <div className="ce-overlay">
      <div className="ce-modal" role="dialog" aria-modal="true" aria-label={init.title}>
        <div className="ce-head">
          <div className="ce-title">{init.title}</div>
          <button className="ce-x" onClick={onClose} title="Close without saving (Esc)">×</button>
        </div>

        <div className="ce-body">
          <div className="ce-form">
            <section className="ce-sec">
              <div className="ce-grid2">
                <label className="field">
                  <span className="flabel">Name</span>
                  <input ref={nameRef} value={d.name} placeholder="e.g. Cryogenic LNA 4–8 GHz" onChange={(e) => setName(e.target.value)} />
                </label>
                <label className="field">
                  <span className="flabel">Id</span>
                  <input value={d.id} readOnly={idLocked} className={idLocked ? 'ce-ro' : undefined}
                    onChange={(e) => set({ id: e.target.value, idEdited: true })} />
                  <span className="hint">
                    {idLocked
                      ? `Fixed: used by ${[usedBy.comps && `${usedBy.comps} component(s)`, usedBy.parts && `${usedBy.parts} part(s)`].filter(Boolean).join(' and ')} in this setup.`
                      : d.idEdited ? 'Lower-case letters, digits, "-" and "_".' : 'Derived from the name until edited.'}
                  </span>
                </label>
                <div className="field">
                  <label className="flabel" htmlFor="ce-cat">Category (palette group)</label>
                  <div className="row">
                    <span className={`chip${shownColour ? '' : ' none'}`} style={shownColour ? { background: shownColour } : undefined} />
                    <select id="ce-cat" value={newCat ? '__new__' : d.category} onChange={(e) => {
                      if (e.target.value === '__new__') { setNewCat(true); set({ category: '' }); }
                      else { setNewCat(false); set({ category: e.target.value }); }
                    }}>
                      {categories.map((c) => <option key={c} value={c}>{c}{isBuiltinCategory(c) ? ' (built-in)' : ''}</option>)}
                      <option value="__new__">New category…</option>
                    </select>
                  </div>
                  {newCat && (
                    <input className="ce-newcat" value={d.category} autoFocus placeholder="e.g. your name, a project, a sub-system"
                      aria-label="New category name" onChange={(e) => set({ category: e.target.value })} />
                  )}
                  <div className="ce-catcolour">
                    <CategoryColorPicker value={shownColour} onChange={(c) => setCatColours((m) => ({ ...m, [catName]: c ?? null }))} />
                    <span className="hint">Colour of the whole category on the canvas{catName ? ` (“${catName}”)` : ''}; shared by all its types.</span>
                  </div>
                </div>
                <label className="field">
                  <span className="flabel">Description</span>
                  <input value={d.description} onChange={(e) => set({ description: e.target.value })} />
                </label>
              </div>
            </section>

            <section className="ce-sec">
              <h3>Symbol</h3>
              <div className="ce-seg">
                <label><input type="radio" checked={d.symbolMode === 'builtin'} onChange={() => set({ symbolMode: 'builtin' })} /> Built-in symbol</label>
                <label><input type="radio" checked={d.symbolMode === 'svg'} onChange={() => set({ symbolMode: 'svg' })} /> Custom SVG</label>
              </div>
              {d.symbolMode === 'svg' && (
                <div className="ce-svg">
                  <div className="row">
                    <button onClick={loadSvg}>Load .svg…</button>
                    {d.svgText && <button onClick={() => set({ svgText: '' })}>Clear</button>}
                    <span className="hint ce-svg-hint">Draw in a 44×44 box with ports at the edge midpoints. Black strokes and fills become the theme colour. Scripts, images and links are removed.</span>
                  </div>
                  <textarea rows={4} spellCheck={false} value={d.svgText} placeholder={'<svg viewBox="0 0 44 44">…</svg> or bare markup such as <rect x="9" y="8" width="26" height="28" stroke="black" fill="none"/>'}
                    onChange={(e) => set({ svgText: e.target.value })} />
                </div>
              )}
              <div className="ce-symgrid-label hint">{d.symbolMode === 'svg' ? 'Fallback built-in symbol (used if the SVG is empty):' : 'Choose a symbol:'}</div>
              <div className="ce-symgrid">
                <button className={`ce-sym${d.symbol === '' ? ' on' : ''}`} title="None (placeholder box)" onClick={() => set({ symbol: '' })}>
                  <SymbolSvg symbol="" size={26} />
                </button>
                {SYMBOL_IDS.map((s) => (
                  <button key={s} className={`ce-sym${d.symbol === s ? ' on' : ''}`} title={s} onClick={() => set({ symbol: s })}>
                    <SymbolSvg symbol={s} size={26} />
                  </button>
                ))}
              </div>
            </section>

            <section className="ce-sec">
              <h3>Ports <span className="h3right"><button onClick={addPort}>＋ Port</button></span></h3>
              <table className="tbl ce-tbl">
                <thead><tr><th>Id</th><th>Label</th><th>Side</th><th title="Position along the side, 0..1; blank = 0.5">Offset</th>
                  <th title="RF: one coax line. DC loom: a whole twisted-pair loom (drawn as a bus). DC pair: one twisted pair.">Kind</th><th /></tr></thead>
                <tbody>
                  {d.ports.map((p, i) => (
                    <tr key={p.rk}>
                      <td><input value={p.id} onChange={(e) => updPort(i, { id: e.target.value })} /></td>
                      <td><input value={p.label} placeholder="(id)" onChange={(e) => updPort(i, { label: e.target.value })} /></td>
                      <td>
                        <select value={p.side} onChange={(e) => updPort(i, { side: e.target.value as Side })}>
                          {SIDES.map((s) => <option key={s} value={s}>{s}</option>)}
                        </select>
                      </td>
                      <td><input value={p.offset} placeholder="0.5" inputMode="decimal" onChange={(e) => updPort(i, { offset: e.target.value })} /></td>
                      <td>
                        <select value={p.kind} onChange={(e) => updPort(i, { kind: e.target.value as PortKind })}>
                          {PORT_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
                        </select>
                      </td>
                      <td className="ce-rowbtns">
                        <button title="Move up" disabled={i === 0} onClick={() => movePort(i, -1)}>↑</button>
                        <button title="Move down" disabled={i === d.ports.length - 1} onClick={() => movePort(i, 1)}>↓</button>
                        <button title="Remove port" onClick={() => removePort(i)}>×</button>
                      </td>
                    </tr>
                  ))}
                  {!d.ports.length && <tr><td colSpan={6} className="muted small">No ports.</td></tr>}
                </tbody>
              </table>
            </section>

            <section className="ce-sec">
              <h3>Parameters <span className="h3right"><button onClick={addParam}>＋ Parameter</button></span></h3>
              <table className="tbl ce-tbl">
                <thead><tr><th>Key</th><th>Label</th><th>Unit</th><th>Kind</th><th>Default</th><th /></tr></thead>
                <tbody>
                  {d.params.map((p, i) => (
                    <tr key={p.rk}>
                      <td><input value={p.key} placeholder="gainDb" onChange={(e) => updParam(i, { key: e.target.value })} /></td>
                      <td><input value={p.label} placeholder="(key)" onChange={(e) => updParam(i, { label: e.target.value })} /></td>
                      <td><input value={p.unit} onChange={(e) => updParam(i, { unit: e.target.value })} /></td>
                      <td>
                        <select value={p.kind} onChange={(e) => updParam(i, { kind: e.target.value as ParamDef['kind'] })}>
                          <option value="number">number</option><option value="text">text</option><option value="boolean">boolean</option>
                        </select>
                      </td>
                      <td>
                        {p.kind === 'boolean' ? (
                          <select value={p.def} onChange={(e) => updParam(i, { def: e.target.value })}>
                            <option value="">(none)</option><option value="true">true</option><option value="false">false</option>
                          </select>
                        ) : (
                          <input value={p.def} placeholder="(none)" inputMode={p.kind === 'number' ? 'decimal' : undefined}
                            onChange={(e) => updParam(i, { def: e.target.value })} />
                        )}
                      </td>
                      <td className="ce-rowbtns"><button title="Remove parameter" onClick={() => removeParam(i)}>×</button></td>
                    </tr>
                  ))}
                  {!d.params.length && <tr><td colSpan={6} className="muted small">No parameters.</td></tr>}
                </tbody>
              </table>
            </section>

            <section className="ce-sec ce-grid2">
              <div>
                <h3>Signal flow (two-port simulation)</h3>
                <div className="row">
                  <select value={d.flowIn} onChange={(e) => set({ flowIn: e.target.value })} title="Input port">
                    <option value="">(none)</option>
                    {portIds.map((id) => <option key={id} value={id}>{id}</option>)}
                  </select>
                  <span className="muted">→</span>
                  <select value={d.flowOut} onChange={(e) => set({ flowOut: e.target.value })} title="Output port">
                    <option value="">(none)</option>
                    {portIds.map((id) => <option key={id} value={id}>{id}</option>)}
                  </select>
                </div>
                <span className="hint">Input → output port, used when the element is cascaded in a chain.</span>
              </div>
              <div>
                <h3>Simulation fallback</h3>
                <div className="row">
                  <select value={d.simKind} onChange={(e) => {
                    const k = e.target.value as SimModel['kind'];
                    set({ simKind: k, simParam: (k === 'attenuator' || k === 'amplifier') && !numericParams.some((p) => p.key.trim() === d.simParam) ? (numericParams[0]?.key.trim() ?? '') : d.simParam });
                  }}>
                    <option value="none">none (needs data)</option>
                    <option value="thru">ideal thru</option>
                    <option value="termination">matched termination</option>
                    <option value="attenuator">attenuator (flat loss)</option>
                    <option value="amplifier">amplifier (flat gain)</option>
                  </select>
                  {(d.simKind === 'attenuator' || d.simKind === 'amplifier') && (
                    <select value={d.simParam} onChange={(e) => set({ simParam: e.target.value })} title={d.simKind === 'attenuator' ? 'Parameter holding the attenuation in dB' : 'Parameter holding the gain in dB'}>
                      <option value="">(numeric parameter)</option>
                      {numericParams.map((p) => <option key={p.rk} value={p.key.trim()}>{p.key.trim()}</option>)}
                    </select>
                  )}
                </div>
                <span className="hint">Used when no measured or vendor Touchstone file is attached.</span>
              </div>
            </section>

            <section className="ce-sec">
              <h3>Summary next to the symbol</h3>
              <input value={d.summary} placeholder="{attenuationDb} dB" onChange={(e) => set({ summary: e.target.value })} />
              <span className="hint">{'{key}'} is replaced by the parameter value; the summary is left empty if a referenced value is missing.
                {def.summary && <> Example with the defaults: <b className="ce-example">{example || '(empty)'}</b></>}
              </span>
            </section>
          </div>

          <div className="ce-side">
            <div className="ce-preview">
              <div className="ce-side-title">Preview</div>
              <div style={shownColour ? { color: shownColour } : undefined} className="ce-preview-ink"><Preview def={def} /></div>
              <div className="hint">Node {nodeSize(def.ports, def.svg ? undefined : def.symbol).width} × {nodeSize(def.ports, def.svg ? undefined : def.symbol).height}. Dots mark where wires attach.</div>
              {def.summary && <div className="ce-prev-sum"><b>{def.name || '(unnamed)'}</b><br />{example}</div>}
            </div>
            {init.note && <div className="ce-note">{init.note}</div>}
            {orphaned > 0 && (
              <div className="ce-warn">
                {orphaned} existing wire(s) use a port this edit removes or renames. After saving they remain in the setup as orphaned connections.
              </div>
            )}
            {warnings.map((w, i) => <div key={i} className="ce-warn">{w}</div>)}
            {errors.length > 0 && (
              <div className="ce-errors">
                <div className="ce-side-title">To fix before saving</div>
                <ul>{errors.map((e, i) => <li key={i}>{e}</li>)}</ul>
              </div>
            )}
          </div>
        </div>

        <div className="ce-foot">
          <span className="muted small">{originalId ? `Editing "${originalId}". ` : ''}Saving is one undo step.</span>
          <button onClick={onClose}>Cancel</button>
          <button className="ce-primary" disabled={errors.length > 0} onClick={save}
            title={errors.length ? 'Fix the listed problems first' : undefined}>
            {orphaned > 0 ? `Save (orphans ${orphaned} wire${orphaned > 1 ? 's' : ''})` : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
}
