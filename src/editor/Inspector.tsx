import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { categoryColor } from '../model/categories';
import { Icon } from './icons';
import { allTypes, typeOf } from '../library/registry';
import type { SetupDiff } from '../model/diff';
import { DEFINITIONS_GROUP, diffGroups, diffSummary, fmtValue, formatDiff, paramChanges } from '../model/diffText';
import { MAX_DEVICE_PORTS_PER_SIDE } from '../library/componentTypes';
import { baseSize, placedPorts, ROTATIONS, rotationOf, SCALE_MAX, SCALE_MIN, scaleOf, transformComponents } from '../layout/geometry';
import { effectiveParams, isWired, newId, orphanedConnections, partOf, portsOf, typePortsOf } from '../model/resolve';
import type { CablePart, Connection, Instance, ParamValue, Part, PortDef, Setup, Stage } from '../model/types';
import { dataSources } from '../sim/models';
import { SymbolSvg } from '../symbols/Symbol';
import { DropZone } from './DropZone';
import { dropFiles, pickFiles, TOUCHSTONE_ACCEPT } from './fileDrop';
import type { AttachTarget } from '../model/attachments';
import { SParamPlot } from './SParamPlot';
import { CurvePreview } from './CurvePreview';
import { parseNoiseData, type NoiseData } from '../sim/noiseData';
import { AttachmentList } from './Attachments';
import { CategoryColorPicker } from './CategoryColorPicker';
import { TagChip, TagsPanel } from './Tags';
import { tagsOf } from '../model/tags';
import { setPortTerminated, terminationBlocker } from '../model/terminations';
import { elementAttachments, fileUsed } from '../model/attachments';
import { CABLE_PRESETS, presetById } from '../library/cables';
import { CABLE_MODELS, cableLossDbPerM, cableModelOf } from '../sim/cables';
import { checkSummary, type Check } from '../model/checks';
import { parseTemperatureK } from '../sim/temperature';

/** One-line loss summary of a cable part for the inspector (6 GHz, 300 K and 4 K). */
function cableLossHint(c: CablePart): string {
  const rt = cableLossDbPerM(c, 6, 300), cold = cableLossDbPerM(c, 6, 4);
  if (!rt) return 'No loss data: the simulation counts only the connectors (0.1 dB per wire). See docs/SIMULATION.md.';
  return `At 6 GHz: ${rt.dB.toFixed(1)} dB/m at 300 K, ${cold!.dB.toFixed(1)} dB/m at 4 K. Source: ${rt.how}.`;
}
import { defaultMaterialColor, MATERIAL_SUGGESTIONS, materialColor, materialOverride, setMaterialColor } from '../model/materials';

export type Selection = { kind: 'component' | 'connection'; id: string } | null;

interface Props {
  setup: Setup;
  selection: Selection;
  diff?: SetupDiff;
  compareName?: string;
  /** The compared (older) version, for the list of changes in the setup inspector. */
  compareSetup?: Setup;
  /** One call = one undo step; calls passing the same `coalesce` key within ~1 s merge (typing in a field). */
  update: (fn: (s: Setup) => Setup, coalesce?: string) => void;
  select: (s: Selection) => void;
  /** Tag highlight filter (App state; view only). */
  tagFilter?: string | null;
  setTagFilter?: (id: string | null) => void;
  /** Setup checks (model/checks.ts), computed by App; listed in the setup inspector and above an element's or wire's inspector. */
  checks?: Check[];
  /** Select what a check refers to and centre the view on it. */
  focusCheck?: (c: Check) => void;
  /** Compact view (phones): details editable, layout and wiring not (no stage, flip, rotation, scale, deleting). */
  layoutLocked?: boolean;
}

export function Inspector(props: Props) {
  const { setup, selection } = props;
  if (selection?.kind === 'component') {
    const inst = setup.components.find((c) => c.id === selection.id);
    if (inst) return <ComponentInspector {...props} inst={inst} />;
  }
  if (selection?.kind === 'connection') {
    const conn = setup.connections.find((c) => c.id === selection.id);
    if (conn) return <ConnectionInspector {...props} conn={conn} />;
  }
  return <SetupInspector {...props} />;
}

// ───────────────────────── helpers ─────────────────────────

/** A labelled field; `unit` is shown inside the input's right edge. */
const Field = ({ label, children, hint, unit }: { label: string; children: ReactNode; hint?: string; unit?: string }) => (
  <label className="field"><span className="flabel">{label}</span>
    {unit ? <span className="withunit">{children}<span className="unit">{unit}</span></span> : children}
    {hint && <span className="hint">{hint}</span>}</label>
);

// Collapsed inspector sections (by title without a trailing count), remembered in this browser.
const COLLAPSED_KEY = 'cryoschem:inspector:collapsed';
const collapsedSections: Set<string> = (() => {
  try { const v = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? '[]'); return new Set(Array.isArray(v) ? v : []); }
  catch { return new Set<string>(); }
})();
/** Section key without a trailing count, e.g. "Ports (3, 1 hidden)" → "Ports". */
const sectionKey = (title: string) => title.replace(/\s*\(.*\)\s*$/, '');
const OPENED_KEY = 'cryoschem.inspector.opened';
/** Sections closed by default that the user opened (remembered like the collapsed ones). */
const openedSections: Set<string> = (() => {
  try { return new Set<string>(JSON.parse(localStorage.getItem(OPENED_KEY) ?? '[]')); }
  catch { return new Set<string>(); }
})();

const Section = ({ title, children, right, closed }: { title: string; children: ReactNode; right?: ReactNode; closed?: boolean }) => {
  const key = sectionKey(title);
  const [open, setOpen] = useState(() => (closed ? openedSections.has(key) : !collapsedSections.has(key)));
  const toggle = () => {
    const set = closed ? openedSections : collapsedSections;
    if (open === !closed) set.add(key); else set.delete(key);
    try { localStorage.setItem(closed ? OPENED_KEY : COLLAPSED_KEY, JSON.stringify([...set].sort())); } catch { /* ignore */ }
    setOpen(!open);
  };
  return (
    <section className={`isec${open ? '' : ' closed'}`}>
      <h3>
        <button className="isec-toggle" onClick={toggle} aria-expanded={open} title={open ? 'Collapse' : 'Expand'}>
          <Icon name="chevron" size={12} className="icon chev" />{title}
        </button>
        {right && open && <span className="h3right">{right}</span>}
      </h3>
      {open && <div className="isec-body">{children}</div>}
    </section>
  );
};

/** Colour chip + category name. */
export const CategoryTag = ({ setup, category }: { setup: Setup; category: string }) => {
  const c = categoryColor(setup, category);
  return <span className="cattag" title={c ? `Category "${category}" (${c})` : `Category "${category}" (no colour)`}>
    {c && <span className="chip" style={{ background: c }} />}{category}</span>;
};

/** Change a unit's measured data; drops `measured` when it holds no file any more. */
function setMeasured(s: Setup, id: string, patch: Partial<NonNullable<Instance['measured']>>): Setup {
  return {
    ...s,
    components: s.components.map((c) => {
      if (c.id !== id) return c;
      const m = { ...(c.measured ?? {}), ...patch };
      for (const k of Object.keys(m) as (keyof typeof m)[]) if (m[k] === undefined) delete m[k];
      return { ...c, measured: m.file || m.noiseFile ? m : undefined };
    }),
  };
}

/** Measured noise temperature vs frequency of a unit (from Fill from PDF): file name, range, plot, remove. */
function NoiseDataRow({ setup, inst, update }: { setup: Setup; inst: Instance; update: Props['update'] }) {
  const key = inst.measured!.noiseFile!;
  const text = setup.files[key];
  let data: NoiseData | undefined, err: string | undefined;
  if (text === undefined) err = 'the file is missing from the setup';
  else { try { data = parseNoiseData(text); } catch (e) { err = (e as Error).message; } }
  return <>
    <div className="row">
      <span className="filename" title="Input-referred noise temperature vs frequency; used by the noise simulation inside its frequency range">
        noise: {key.split('/').pop()}{data ? ` (${data.fGHz.length} points, ${data.fGHz[0]}–${data.fGHz[data.fGHz.length - 1]} GHz)` : ''}
      </span>
      <button title="Remove the measured noise data of this unit" onClick={() => update((s) => dropFileIfUnused(setMeasured(s, inst.id, { noiseFile: undefined }), key))}>✕</button>
    </div>
    {err && <div className="error small">Noise data: {err}</div>}
    {data && <CurvePreview points={data.fGHz.map((f, i) => [f, data!.TK[i]])} yLabel="T_N (K)" />}
  </>;
}

function dropFileIfUnused(s: Setup, key?: string): Setup {
  if (!key || fileUsed(s, key)) return s;
  const files = { ...s.files };
  delete files[key];
  return { ...s, files };
}

function removeConnection(update: Props['update'], id: string) {
  update((s) => (s.connections.some((c) => c.id === id) ? { ...s, connections: s.connections.filter((c) => c.id !== id) } : s));
}

/**
 * Wires to a component or port that no longer exists (e.g. after reducing switch throws). React Flow cannot
 * draw them, so this list is the only place they show up. `component` restricts it to wires of one element.
 */
function OrphanList({ setup, update, component, locked }: Pick<Props, 'setup' | 'update'> & { component?: string; locked?: boolean }) {
  const all = orphanedConnections(setup);
  const list = component ? all.filter((w) => w.from.component === component || w.to.component === component) : all;
  if (!list.length) return null;
  const ids = new Set(list.map((w) => w.id));
  const exists = (r: Connection['from']) => {
    const c = setup.components.find((x) => x.id === r.component);
    return !!c && portsOf(c, setup).some((p) => p.id === r.port);
  };
  const end = (r: Connection['from']) => (
    <span className={exists(r) ? undefined : 'orphan-end'} title={exists(r) ? undefined : 'This port or element no longer exists'}>
      <code>{r.component}</code>.<span className="pname">{r.port}</span>
    </span>
  );
  return (
    <Section title={`Orphaned wires (${list.length})`} right={list.length > 1 && !locked
      ? <button onClick={() => update((s) => ({ ...s, connections: s.connections.filter((c) => !ids.has(c.id)) }))}>delete all</button>
      : undefined}>
      <div className="hint" style={{ marginTop: 0, marginBottom: 4 }}>Connected to a port that no longer exists; not drawn on the canvas.</div>
      <ul className="conns">
        {list.map((w) => (
          <li key={w.id}>{end(w.from)} → {end(w.to)} <span className="muted">({w.id})</span>
            {!locked && <button className="xbtn" title="Delete this connection" onClick={() => removeConnection(update, w.id)}>×</button>}</li>
        ))}
      </ul>
    </Section>
  );
}

// ───────────────────────── component ─────────────────────────

function ComponentInspector({ setup, inst, update, select, diff, checks, layoutLocked }: Props & { inst: Instance }) {
  const type = typeOf(inst.type, setup);
  const part = partOf(inst, setup);
  const eff = effectiveParams(inst, setup);
  const partsOfType = setup.parts.filter((p) => p.type === inst.type);
  const d = diff?.components[inst.id];

  const patch = (p: Partial<Instance>) =>
    update((s) => ({ ...s, components: s.components.map((c) => (c.id === inst.id ? { ...c, ...p } : c)) }), `c:${inst.id}:${Object.keys(p).join()}`);
  const patchPart = (p: Partial<Part>) =>
    update((s) => ({ ...s, parts: s.parts.map((x) => (x.id === part!.id ? { ...x, ...p } : x)) }), `p:${part!.id}:${Object.keys(p).join()}`);
  const setParam = (key: string, raw: string, kind: string) => {
    const params = { ...(inst.params ?? {}) };
    if (raw === '') delete params[key];
    else params[key] = kind === 'number' ? Number(raw) : kind === 'boolean' ? raw === 'true' : raw;
    update((s) => ({ ...s, components: s.components.map((c) => (c.id === inst.id ? { ...c, params: Object.keys(params).length ? params : undefined } : c)) }), `c:${inst.id}:param:${key}`);
  };
  /** Set several instance parameters in one undo step (undefined removes the override). Reads the current document. */
  const setParams = (patchParams: Record<string, ParamValue | undefined>, coalesce?: string) =>
    update((s) => ({
      ...s,
      components: s.components.map((c) => {
        if (c.id !== inst.id) return c;
        const params = { ...(c.params ?? {}) };
        for (const [k, v] of Object.entries(patchParams)) { if (v === undefined) delete params[k]; else params[k] = v; }
        return { ...c, params: Object.keys(params).length ? params : undefined };
      }),
    }), coalesce);
  const isDevice = inst.type === 'device';
  const shownParams = (type?.params ?? []).filter((pd) => !(isDevice && DEVICE_COUNT_KEYS.includes(pd.key)));

  const newPart = () => {
    const id = newId(inst.type, setup.parts.map((p) => p.id));
    const p: Part = { id, type: inst.type, model: `New ${type?.name.toLowerCase() ?? 'part'}`, params: { ...(inst.params ?? {}) } };
    update((s) => ({
      ...s, parts: [...s.parts, p],
      components: s.components.map((c) => (c.id === inst.id ? { ...c, part: id, params: undefined } : c)),
    }));
  };

  const conns = setup.connections.filter((c) => c.from.component === inst.id || c.to.component === inst.id);
  const nameOf = (id: string) => {
    const c = setup.components.find((x) => x.id === id);
    return c ? (c.label ?? `${typeOf(c.type, setup)?.name ?? c.type}`) + ` (${c.id})` : id;
  };
  /** "readout (1)" for a named port, "1" otherwise. */
  const portName = (r: Connection['from']) => {
    const c = setup.components.find((x) => x.id === r.component);
    const lab = c ? portsOf(c, setup).find((p) => p.id === r.port)?.label : undefined;
    return lab && lab !== r.port ? `${lab} (${r.port})` : r.port;
  };
  const sources = dataSources(inst, setup);
  const twoPort = type?.flow !== undefined;
  /** Files dropped on (or picked in) a section: PDFs and Touchstone data both go to `to` (fileDrop.ts). */
  const filesTo = (to: AttachTarget) => (files: File[]) => dropFiles({ setup, update, instId: inst.id, files, pdfTo: to, touchstoneTo: to });

  return (
    <div className="inspector">
      <div className="ihead">
        <div className="iglyph">{(() => {
          // Real (unrotated, unscaled) box size, scaled to fit the header (at most 40 px per 44 units, 80 px wide, 60 px tall).
          const { width: W, height: Hn } = baseSize(inst, setup), k = Math.min(40 / 44, 80 / W, 60 / Hn);
          const ports = portsOf(inst, setup);
          return <SymbolSvg symbol={type?.symbol ?? ''} svg={type?.svg} portCount={ports.length} ports={ports} flip={inst.flip} flipH={inst.flipH}
            size={44 * k} width={W * k} height={Hn} />;
        })()}</div>
        <div>
          <div className="ititle">{inst.label || type?.name || inst.type}</div>
          <div className="isub">{type && <CategoryTag setup={setup} category={type.category} />}{inst.label ? type?.name : ''}{type?.custom ? ' (custom)' : ''}{inst.label || type?.custom ? ' · ' : ''}<code>{inst.id}</code>
            {tagsOf(setup, inst).map((t) => <span key={t.id} className="cattag" title={`Tag ${t.name}`}><TagChip color={t.color} />{t.name}</span>)}</div>
        </div>
      </div>
      {d && <div className={`diffbox diff-${d.kind}`}>{d.kind === 'changed'
        ? <>Changed vs. compared version: {d.fields?.flatMap((f) => (f.field === 'params' ? paramChanges(f.before, f.after, type?.params ?? []) : [{ key: f.field, name: f.field, before: fmt(f.before), after: fmt(f.after) }]))
            .map((c) => <div key={c.key}><b>{c.name}</b>: {c.before} → {c.after}</div>)}</>
        : <>{d.kind} vs. compared version</>}</div>}
      <CheckNotes checks={checks?.filter((c) => c.elements.includes(inst.id)) ?? []} self={inst.label?.trim() || inst.id} />

      <Section title="Identity">
        <Field label="Label"><input value={inst.label ?? ''} placeholder="(none)" onChange={(e) => patch({ label: e.target.value || undefined })} /></Field>
        <Field label="Specific part">
          <div className="row">
            <select title="Generic type → catalogue part (model) → this physical unit" value={inst.part ?? ''} onChange={(e) => patch({ part: e.target.value || undefined })}>
              <option value="">— generic {type?.name.toLowerCase()} —</option>
              {partsOfType.map((p) => <option key={p.id} value={p.id}>{p.manufacturer ? `${p.manufacturer} ` : ''}{p.model}</option>)}
            </select>
            <button onClick={newPart} title="Create a catalogue part from this element">＋</button>
          </div>
        </Field>
        <Field label="Serial number"><input value={inst.serial ?? ''} onChange={(e) => patch({ serial: e.target.value || undefined })} /></Field>
        <div className="row2">
          <Field label="Stage">
            <select value={inst.stage} onChange={(e) => patch({ stage: e.target.value })} disabled={layoutLocked}>
              {setup.stages.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </Field>
          <Field label="Line">
            <select value={inst.line ?? ''} onChange={(e) => patch({ line: e.target.value || undefined })}>
              <option value="">—</option>
              {setup.lines.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
            </select>
          </Field>
        </div>
        {!layoutLocked && <>
          <label className="check"><input type="checkbox" checked={!!inst.flip} onChange={(e) => patch({ flip: e.target.checked || undefined })} />
            {twoPort ? 'Mounted flipped (signal flows upward, port 1 at the bottom)' : 'Flipped vertically (top ↔ bottom)'} <kbd>V</kbd></label>
          <label className="check"><input type="checkbox" checked={!!inst.flipH} onChange={(e) => patch({ flipH: e.target.checked || undefined })} />
            Flipped horizontally (left ↔ right; layout only) <kbd>H</kbd></label>
          <Placement inst={inst} update={update} />
        </>}
      </Section>

      {part && (
        <Section title="Part (catalogue)" right={part.datasheetUrl ? <a href={part.datasheetUrl} target="_blank" rel="noreferrer">datasheet ↗</a> : undefined}>
          <DropZone onFiles={filesTo({ kind: 'part', id: part.id })}
            title="Drop a datasheet PDF (attached to the part) or a vendor Touchstone file (.s2p …, the part's S-parameters) here">{(run) => <>
          <div className="row2">
            <Field label="Manufacturer"><input value={part.manufacturer ?? ''} onChange={(e) => patchPart({ manufacturer: e.target.value || undefined })} /></Field>
            <Field label="Model"><input value={part.model} onChange={(e) => patchPart({ model: e.target.value })} /></Field>
          </div>
          <Field label="Datasheet URL"><input value={part.datasheetUrl ?? ''} placeholder="https://…" onChange={(e) => patchPart({ datasheetUrl: e.target.value || undefined })} /></Field>
          <Field label="Vendor / datasheet S-parameters">
            <div className="row">
              <span className="filename">{part.touchstone ?? 'none'}</span>
              <button onClick={async () => run(await pickFiles(TOUCHSTONE_ACCEPT, false))} title="Or drop a .sNp file on this section">Attach .sNp</button>
              {part.touchstone && <button onClick={() => update((s) => dropFileIfUnused({ ...s, parts: s.parts.map((x) => x.id === part.id ? { ...x, touchstone: undefined } : x) }, part.touchstone))}>✕</button>}
            </div>
          </Field>
          {type && type.params.length > 0 && (
            <div className="params">
              {type.params.map((pd) => (
                <Field key={pd.key} label={`Nominal ${pd.label.toLowerCase()}`} unit={pd.unit}>
                  <ParamInput value={part.params?.[pd.key]} numeric={pd.kind === 'number'} placeholder={pd.default !== undefined ? String(pd.default) : ''}
                    onChange={(raw) => {
                      const params = { ...(part.params ?? {}) };
                      if (raw === '') delete params[pd.key]; else params[pd.key] = pd.kind === 'number' ? Number(raw) : raw;
                      patchPart({ params });
                    }} />
                </Field>
              ))}
            </div>
          )}
          <Field label="Part notes"><textarea rows={2} value={part.notes ?? ''} onChange={(e) => patchPart({ notes: e.target.value || undefined })} /></Field>
          <div className="muted small">Used by {setup.components.filter((c) => c.part === part.id).length} element(s) in this setup. Drop a PDF or .sNp here for the part.</div>
          </>}</DropZone>
        </Section>
      )}

      {isDevice && <DeviceGeometry key={inst.id} inst={inst} eff={eff} setParams={setParams} />}

      {shownParams.length > 0 && (
        <Section title="Parameters (this unit)">
          <div className="params">
            {shownParams.map((pd) => (
              <Field key={pd.key} label={pd.kind !== 'number' && pd.unit ? `${pd.label} (${pd.unit})` : pd.label} unit={pd.kind === 'number' ? pd.unit : undefined}>
                {pd.kind === 'boolean' ? (
                  <select value={inst.params?.[pd.key] === undefined ? '' : String(inst.params[pd.key] === true)}
                    onChange={(e) => setParam(pd.key, e.target.value, pd.kind)}>
                    <option value="">{`${eff[pd.key] === true ? 'yes' : 'no'} (${part && part.params?.[pd.key] !== undefined ? 'from part' : 'default'})`}</option>
                    <option value="true">yes</option>
                    <option value="false">no</option>
                  </select>
                ) : (
                  <ParamInput value={inst.params?.[pd.key]} numeric={pd.kind === 'number'}
                    placeholder={eff[pd.key] !== undefined ? `${eff[pd.key]}${part ? ' (from part)' : ''}` : ''}
                    onChange={(raw) => setParam(pd.key, raw, pd.kind)} />
                )}
              </Field>
            ))}
          </div>
        </Section>
      )}

      {(() => {
        const a = elementAttachments(inst, setup);
        const n = a.part.length + a.unit.length;
        return (
          <Section title={n ? `Datasheets / manuals (${n})` : 'Datasheets / manuals'}>
            <AttachmentList setup={setup} inst={inst} update={update} />
          </Section>
        );
      })()}

      <PortNames setup={setup} inst={inst} update={update} />

      <Section title="S-parameters">
        <DropZone onFiles={filesTo({ kind: 'unit', id: inst.id })}
          title="Drop a measured Touchstone file (.s2p …) of this unit here (a PDF dropped here is attached to this unit). Vendor data go on the part. Fill from PDF can read |S21| and a noise curve off a vector gain / noise chart; other S-parameters come only from Touchstone files.">{(run) => <>
        <div className="row">
          <span className="filename">{inst.measured?.file ? `measured: ${inst.measured.file.split('/').pop()}` : 'no measurement of this unit'}</span>
          <button onClick={async () => run(await pickFiles(TOUCHSTONE_ACCEPT, false))} title="Or drop a .sNp file on this section or on the element">Attach measured .sNp</button>
          {inst.measured?.file && <button title="Remove the measured S-parameters of this unit" onClick={() => update((s) => dropFileIfUnused(setMeasured(s, inst.id, { file: undefined }), inst.measured?.file))}>✕</button>}
        </div>
        {inst.measured?.noiseFile && <NoiseDataRow setup={setup} inst={inst} update={update} />}
        {inst.measured && (
          <div className="row2">
            <Field label="Measured at"><input value={inst.measured.temperature ?? ''} placeholder="e.g. 4 K, RT" onChange={(e) => patch({ measured: { ...inst.measured!, temperature: e.target.value || undefined } })} /></Field>
            <Field label="Date"><input type="date" value={inst.measured.date ?? ''} onChange={(e) => patch({ measured: { ...inst.measured!, date: e.target.value || undefined } })} /></Field>
          </div>
        )}
        {sources.filter((s) => 'error' in s.result).map((s) => <div key={s.label} className="error">{s.label}: {(s.result as { error: string }).error}</div>)}
        {(() => {
          const ok = sources.filter((s) => !('error' in s.result));
          return ok.length
            ? <SParamPlot key={inst.id + ok.map((s) => s.label).join()} traces={ok.map((s) => ({ label: s.label, dashed: s.dashed, net: s.result as never }))} />
            : <div className="muted small">No data. Attach a measured Touchstone file, or a vendor file on the part.</div>;
        })()}
        </>}</DropZone>
      </Section>

      <Section title="Connections">
        {conns.length === 0 && <div className="muted small">Not connected.</div>}
        <ul className="conns">
          {portsOf(inst, setup).map((p) => {
            const c = conns.filter((x) => (x.from.component === inst.id && x.from.port === p.id) || (x.to.component === inst.id && x.to.port === p.id));
            return c.map((x) => {
              const other = x.from.component === inst.id && x.from.port === p.id ? x.to : x.from;
              return <li key={x.id + p.id}><span className="pname">{p.label ?? p.id}</span> → <a onClick={() => select({ kind: 'component', id: other.component })}>{nameOf(other.component)}</a> port {portName(other)}
                {' '}<a className="muted" onClick={() => select({ kind: 'connection', id: x.id })}>[cable]</a>
                {!layoutLocked && <button className="xbtn" title="Delete this connection" onClick={() => removeConnection(update, x.id)}>×</button>}</li>;
            });
          })}
        </ul>
      </Section>
      <OrphanList setup={setup} update={update} component={inst.id} locked={layoutLocked} />

      <Section title="Notes">
        <textarea rows={3} value={inst.notes ?? ''} onChange={(e) => patch({ notes: e.target.value || undefined })} />
      </Section>
      {!layoutLocked && <button className="danger" onClick={() => {
        update((s) => ({ ...s, components: s.components.filter((c) => c.id !== inst.id), connections: s.connections.filter((c) => c.from.component !== inst.id && c.to.component !== inst.id) }));
        select(null);
      }}>Delete element</button>}
    </div>
  );
}

// ───────────────────────── placement (rotation / scale) ─────────────────────────

/**
 * Rotation and drawing scale of the element (Instance.rotation / Instance.scale; layout only, not a hardware
 * change). Both act about the box centre. Each button / choice is one undo step; dragging the slider or typing
 * in the scale field merges into one.
 */
function Placement({ inst, update }: { inst: Instance; update: Props['update'] }) {
  const rot = rotationOf(inst), sc = scaleOf(inst);
  const ids = new Set([inst.id]);
  const rotate = (delta: number) => update((s) => transformComponents(s, ids, { delta }));
  const setScale = (v: number, coalesce?: string) => {
    if (!Number.isFinite(v) || v <= 0) return;
    const k = Math.min(SCALE_MAX, Math.max(SCALE_MIN, Math.round(v * 100) / 100));
    update((s) => transformComponents(s, ids, { scale: k }), coalesce);
  };
  return (
    <div className="placement">
      {/* Not <Field> (a <label>): clicking its text would press the first button. */}
      <div className="field" title="Clockwise about the centre, applied after flip. Keys: R, Shift+R. Layout only."><span className="flabel">Rotation</span>
        <div className="row">
          <button onClick={() => rotate(-90)} title="Rotate 90° counter-clockwise (Shift+R)" aria-label="Rotate counter-clockwise">⟲</button>
          <select value={rot} onChange={(e) => rotate(Number(e.target.value) - rot)} aria-label="Rotation">
            {ROTATIONS.map((r) => <option key={r} value={r}>{r}°</option>)}
          </select>
          <button onClick={() => rotate(90)} title="Rotate 90° clockwise (R)" aria-label="Rotate clockwise">⟳</button>
        </div>
      </div>
      <div className="field" title={`${SCALE_MIN}–${SCALE_MAX} × the drawn size. Layout only.`}><span className="flabel">Size</span>
        <div className="row">
          <input key={sc} type="number" className="num" min={SCALE_MIN} max={SCALE_MAX} step={0.1} defaultValue={sc} aria-label="Scale factor"
            onBlur={(e) => setScale(Number(e.target.value))}
            onKeyDown={(e) => { if (e.key === 'Enter') setScale(Number((e.target as HTMLInputElement).value)); }} />
          <button onClick={() => setScale(1)} disabled={sc === 1} title="Reset size (1×)">1×</button>
        </div>
      </div>
    </div>
  );
}

// ───────────────────────── port names ─────────────────────────

const SIDE_SHORT: Record<PortDef['side'], string> = { top: 'top', bottom: 'bottom', left: 'left', right: 'right' };
const FLIP_SIDE: Record<PortDef['side'], PortDef['side']> = { top: 'bottom', bottom: 'top', left: 'left', right: 'right' };

/**
 * Display names of this unit's ports (Instance.portLabels). Ids stay fixed (connections refer to them);
 * an empty name falls back to the type's label, else the id. Typing in one field is one undo step.
 */
function PortNames({ setup, inst, update }: Pick<Props, 'setup' | 'update'> & { inst: Instance }) {
  const ports = typePortsOf(inst, setup);
  if (!ports.length) return null;
  // Side as drawn (after flip and rotation).
  const drawnSide = new Map(placedPorts(inst, setup).ports.map((p) => [p.id, p.side]));
  const setName =(portId: string, value: string) => update((s) => ({
    ...s,
    components: s.components.map((c) => {
      if (c.id !== inst.id) return c;
      const names = { ...(c.portLabels ?? {}) };
      if (value.trim() === '') delete names[portId]; else names[portId] = value;
      if ((c.portLabels?.[portId] ?? '') === (names[portId] ?? '')) return c;
      return { ...c, portLabels: Object.keys(names).length ? names : undefined };
    }),
  }), `c:${inst.id}:portLabel:${portId}`);
  // Instance.hiddenPorts: unused ports not drawn (stored in the type's port order; a wired port can't be hidden).
  const hidden = new Set(inst.hiddenPorts ?? []);
  const setHidden = (next: Set<string>) => update((s) => ({
    ...s,
    components: s.components.map((c) => {
      if (c.id !== inst.id) return c;
      const list = ports.map((p) => p.id).filter((id) => next.has(id));
      const { hiddenPorts: _, ...rest } = c;
      return list.length ? { ...rest, hiddenPorts: list } : rest;
    }),
  }));
  const toggleHidden = (id: string, hide: boolean) => { const n = new Set(hidden); if (hide) n.add(id); else n.delete(id); setHidden(n); };
  // Instance.terminatedPorts: a 50 Ω termination mounted on the port (RF ports without a wire; always shown).
  const terminated = new Set(inst.terminatedPorts ?? []);
  const setTerminated = (id: string, on: boolean) => update((s) => {
    const t = setPortTerminated(s, inst.id, id, on);
    // A terminated port is drawn: drop it from the hidden ports.
    return !on || t === s ? t : { ...t, components: t.components.map((c) => {
      if (c.id !== inst.id || !c.hiddenPorts?.includes(id)) return c;
      const { hiddenPorts: h, ...rest } = c;
      const list = h!.filter((x) => x !== id);
      return list.length ? { ...rest, hiddenPorts: list } : rest;
    }) };
  });
  const anyRf = ports.some((p) => !p.kind || p.kind === 'rf');
  const unwired = ports.filter((p) => !isWired(inst, p.id, setup) && !terminated.has(p.id)).map((p) => p.id);
  return (
    <Section closed title={`Ports (${ports.length}${hidden.size ? `, ${hidden.size} hidden` : ''})`}>
      <div className="hint">
        <button onClick={() => setHidden(new Set(unwired))} disabled={!unwired.some((id) => !hidden.has(id))}>Hide unwired</button>{' '}
        <button onClick={() => setHidden(new Set())} disabled={!hidden.size}>Show all</button>
      </div>
      <table className="tbl ports-tbl">
        <thead><tr><th title="Drawn (untick to hide an unused port)">Shown</th><th>Port</th><th>Side</th><th>Name on this unit</th>{anyRf && <th title="A 50 Ω termination mounted directly on the port (no separate element and wire)">50 Ω</th>}</tr></thead>
        <tbody>
          {ports.map((p) => {
            const side = drawnSide.get(p.id) ?? (inst.flip ? FLIP_SIDE[p.side] : p.side);
            const v = inst.portLabels?.[p.id] ?? '';
            const wired = isWired(inst, p.id, setup);
            const term = terminated.has(p.id), blocker = terminationBlocker(inst, p.id, setup);
            const shownFixed = wired || term;
            return (
              <tr key={p.id}>
                <td><input type="checkbox" checked={shownFixed || !hidden.has(p.id)} disabled={shownFixed}
                  title={wired ? 'Has a wire: always shown' : term ? 'Has a 50 Ω termination: always shown' : 'Show this port'} aria-label={`Show port ${p.id}`}
                  onChange={(e) => toggleHidden(p.id, !e.target.checked)} /></td>
                <td><span className="pname">{p.id}</span></td>
                <td className="small">{SIDE_SHORT[side]}{p.kind && p.kind !== 'rf' ? <span className="muted"> · {p.kind === 'dc-bus' ? 'loom' : p.kind === 'dc-pin' ? 'pin' : 'pair'}</span> : null}</td>
                <td><input value={v} placeholder={p.label ?? p.id} aria-label={`Name of port ${p.id}`}
                  onChange={(e) => setName(p.id, e.target.value)}
                  onBlur={(e) => { if (e.target.value !== e.target.value.trim()) setName(p.id, e.target.value.trim()); }} /></td>
                {anyRf && (
                  <td>{(!p.kind || p.kind === 'rf') && (
                    <input type="checkbox" checked={term} disabled={!term && !!blocker} aria-label={`50 Ω termination on port ${p.id}`}
                      title={term ? (blocker ? `Listed as terminated, but the port ${blocker}: untick to remove` : 'Terminated with 50 Ω: untick to remove')
                        : blocker ? `Cannot terminate: the port ${blocker}` : 'Terminate this port with 50 Ω (drawn at the port; no separate element)'}
                      onChange={(e) => setTerminated(p.id, e.target.checked)} />
                  )}</td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="hint">Names are for display only; wires stay attached to the port ids. Hidden ports are not drawn; a port with a wire is always shown.{anyRf ? ' 50 Ω: a termination mounted on the port (a hardware change; the simulation loads the port like a 50 Ω termination). A port with a wire cannot be terminated.' : ''}</div>
    </Section>
  );
}

// ───────────────────────── sample / device geometry ─────────────────────────

/** Device parameters that set the number of ports per side (edited in the Geometry section). */
const DEVICE_COUNT_KEYS = ['ports', 'portsBottom', 'portsLeft', 'portsRight'];
type DevicePreset = 'generic' | 'pcb6' | '2x6' | 'custom';
const DEVICE_PRESETS: { id: DevicePreset; label: string }[] = [
  { id: 'generic', label: 'Generic n-port (top)' },
  { id: 'pcb6', label: 'PCB 6-port (6 on top)' },
  { id: '2x6', label: '2×6 (6 left + 6 right)' },
  { id: 'custom', label: 'Custom' },
];

function DeviceGeometry({ inst, eff, setParams }: {
  inst: Instance; eff: Record<string, ParamValue>;
  setParams: (p: Record<string, ParamValue | undefined>, coalesce?: string) => void;
}) {
  const [choice, setChoice] = useState<DevicePreset | null>(null);
  const n = (k: string, d: number) => (Number.isFinite(Number(eff[k])) ? Math.round(Number(eff[k])) : d);
  const t = n('ports', 2), b = n('portsBottom', 0), l = n('portsLeft', 0), r = n('portsRight', 0);
  const topOnly = b === 0 && l === 0 && r === 0;
  const fits: Record<DevicePreset, boolean> = {
    generic: topOnly, pcb6: topOnly && t === 6, '2x6': t === 0 && b === 0 && l === 6 && r === 6, custom: true,
  };
  // The explicit choice wins while it still describes the counts (e.g. "Custom" with 6 on top);
  // otherwise the counts decide (top-only counts show as the generic n-port).
  const mode: DevicePreset = choice && fits[choice] ? choice : fits['2x6'] ? '2x6' : topOnly ? 'generic' : 'custom';
  const pick = (p: DevicePreset) => {
    setChoice(p);
    if (p === 'generic') setParams({ ports: t > 0 ? t : 2, portsBottom: 0, portsLeft: 0, portsRight: 0 });
    else if (p === 'pcb6') setParams({ ports: 6, portsBottom: 0, portsLeft: 0, portsRight: 0 });
    else if (p === '2x6') setParams({ ports: 0, portsBottom: 0, portsLeft: 6, portsRight: 6 });
  };
  const countField = (key: string, label: string) => (
    <Field key={key} label={label}>
      <input type="number" min={0} max={MAX_DEVICE_PORTS_PER_SIDE} step={1}
        value={inst.params?.[key] !== undefined ? String(inst.params[key]) : ''}
        placeholder={String(eff[key] ?? 0)}
        onChange={(e) => setParams({ [key]: e.target.value === '' ? undefined : Number(e.target.value) }, `c:${inst.id}:param:${key}`)} />
    </Field>
  );
  return (
    <Section title="Geometry">
      <Field label="Port layout" hint={`Ports: top 1…, bottom B1…, left L1…, right R1… (0–${MAX_DEVICE_PORTS_PER_SIDE} per side).`}>
        <select value={mode} onChange={(e) => pick(e.target.value as DevicePreset)}>
          {DEVICE_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
      </Field>
      {mode === 'generic' && <div className="params">{countField('ports', 'Ports on top (n)')}</div>}
      {mode === 'custom' && (
        <div className="params">
          {countField('ports', 'Top')}{countField('portsBottom', 'Bottom')}
          {countField('portsLeft', 'Left')}{countField('portsRight', 'Right')}
        </div>
      )}
    </Section>
  );
}

/**
 * Text field for a parameter. Numeric: the typed text is kept while editing ("12.", "-", "1e"), and only a text that
 * parses as a finite number (or "") is stored; String(Number("12.")) would drop the dot on every key press.
 */
function ParamInput({ value, numeric, placeholder, onChange }: {
  value: ParamValue | undefined; numeric: boolean; placeholder?: string; onChange: (raw: string) => void;
}) {
  const stored = value === undefined ? '' : String(value);
  const [draft, setDraft] = useState<string | null>(null);
  // The value changed from elsewhere (undo, live reload): drop a draft that no longer matches it.
  useEffect(() => {
    if (draft !== null && !(draft.trim() === '' ? value === undefined : Number(draft) === value)) setDraft(null);
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!numeric) return <input value={stored} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />;
  const text = draft ?? stored;
  const bad = text.trim() !== '' && !Number.isFinite(Number(text));
  return <input value={text} placeholder={placeholder} inputMode="decimal" className={bad ? 'invalid' : undefined}
    title={bad ? 'Not a number: not saved' : undefined}
    onChange={(e) => {
      const t = e.target.value;
      setDraft(t);
      if (t.trim() === '') onChange('');
      else if (Number.isFinite(Number(t))) onChange(t.trim());
    }}
    onBlur={() => setDraft(null)} />;
}

// ───────────────────────── connection / cable ─────────────────────────

function ConnectionInspector({ setup, conn, update, select, diff, checks, layoutLocked }: Props & { conn: Connection }) {
  const cable = conn.cable ?? {};
  const cablePart = setup.cables.find((c) => c.id === cable.part);
  const patch = (p: Partial<NonNullable<Connection['cable']>>) => {
    const next = { ...cable, ...p };
    (Object.keys(next) as (keyof typeof next)[]).forEach((k) => next[k] === undefined && delete next[k]);
    update((s) => ({ ...s, connections: s.connections.map((c) => c.id === conn.id ? { ...c, cable: Object.keys(next).length ? next : undefined } : c) }), `w:${conn.id}:${Object.keys(p).join()}`);
  };
  const patchCable = (p: Partial<CablePart>) => update((s) => ({
    ...s,
    cables: s.cables.map((c) => {
      if (c.id !== cablePart!.id) return c;
      const n: CablePart = { ...c, ...p };
      (Object.keys(n) as (keyof CablePart)[]).forEach((k) => n[k] === undefined && delete n[k]);
      return n;
    }),
  }), `cable:${cablePart!.id}:${Object.keys(p).join()}`);
  const del = () => { removeConnection(update, conn.id); select(null); };
  const end = (r: Connection['from']) => {
    const c = setup.components.find((x) => x.id === r.component);
    return <a onClick={() => select({ kind: 'component', id: r.component })}>{c?.label ?? typeOf(c?.type ?? '', setup)?.name ?? r.component} <code>{r.component}</code></a>;
  };
  const d = diff?.connections[conn.id];
  return (
    <div className="inspector">
      <div className="ihead">
        <div><div className="ititle">Connection / cable</div><div className="isub"><code>{conn.id}</code>{tagsOf(setup, conn).map((t) => <span key={t.id} className="cattag" title={`Tag ${t.name}`}><TagChip color={t.color} />{t.name}</span>)}</div></div>
      </div>
      {d && <div className={`diffbox diff-${d.kind}`}>{d.kind} vs. compared version{d.fields?.map((f) => <div key={f.field}><b>{f.field}</b>: {fmt(f.before)} → {fmt(f.after)}</div>)}</div>}
      <CheckNotes checks={checks?.filter((c) => c.wires.includes(conn.id)) ?? []} self={`wire ${conn.id}`} />
      <Section title="Ends">
        <div className="small">{end(conn.from)} port {conn.from.port}</div>
        <div className="small">{end(conn.to)} port {conn.to.port}</div>
      </Section>
      <Section title="Cable">
        <Field label="Cable type">
          <div className="row">
            <select value={cable.part ?? ''} onChange={(e) => {
              const id = e.target.value || undefined;
              const preset = id && !setup.cables.some((c) => c.id === id) ? presetById(id) : undefined;
              if (!preset) { patch({ part: id }); return; }
              // A built-in preset: copy it into the setup and use it (one undo step).
              update((s) => ({
                ...s, cables: s.cables.some((c) => c.id === preset.id) ? s.cables : [...s.cables, { ...preset }],
                connections: s.connections.map((c) => (c.id === conn.id ? { ...c, cable: { ...(c.cable ?? {}), part: preset.id } } : c)),
              }));
            }}>
              <option value="">— unspecified —</option>
              {setup.cables.length > 0 && <optgroup label="In this setup">{setup.cables.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>}
              {CABLE_PRESETS.some((p) => !setup.cables.some((c) => c.id === p.id)) && <optgroup label="Built-in (added to the setup when chosen)">
                {CABLE_PRESETS.filter((p) => !setup.cables.some((c) => c.id === p.id)).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>}
            </select>
            <button title="New cable type" onClick={() => {
              const id = newId('cable', setup.cables.map((c) => c.id));
              update((s) => ({
                ...s, cables: [...s.cables, { id, name: 'New cable type' }],
                connections: s.connections.map((c) => (c.id === conn.id ? { ...c, cable: { ...(c.cable ?? {}), part: id } } : c)),
              }));
            }}>＋</button>
          </div>
        </Field>
        <Field label="Length" unit="m"><input type="number" step="0.01" value={cable.lengthM ?? ''} onChange={(e) => patch({ lengthM: e.target.value === '' ? undefined : Number(e.target.value) })} /></Field>
        <Field label="Notes"><textarea rows={2} value={cable.notes ?? ''} onChange={(e) => patch({ notes: e.target.value || undefined })} /></Field>
      </Section>
      {cablePart && (
        <Section title="Cable type (catalogue)" right={cablePart.datasheetUrl ? <a href={cablePart.datasheetUrl} target="_blank" rel="noreferrer">datasheet ↗</a> : undefined}>
          <Field label="Name"><input value={cablePart.name} onChange={(e) => patchCable({ name: e.target.value })} /></Field>
          <div className="row2">
            <Field label="Kind" hint="Twisted-pair looms are drawn as a bus">
              <select value={cablePart.kind ?? ''} onChange={(e) => patchCable({ kind: (e.target.value || undefined) as CablePart['kind'] })}>
                <option value="">— unspecified —</option>
                <option value="coax">coax</option>
                <option value="twisted-pair">twisted-pair</option>
                <option value="other">other</option>
              </select>
            </Field>
            {cablePart.kind === 'twisted-pair' && (
              <Field label="Pairs"><input type="number" min={1} step={1} value={cablePart.pairs ?? ''}
                onChange={(e) => patchCable({ pairs: e.target.value === '' ? undefined : Math.max(1, Math.round(Number(e.target.value))) })} /></Field>
            )}
          </div>
          <div className="row2">
            <Field label="Material" hint="Inner/outer, e.g. SS/SS. Sets the wire colour.">
              <span className="row">
                <span className={`mchip${materialColor(setup, cablePart.material) ? '' : ' none'}`}
                  style={materialColor(setup, cablePart.material) ? ({ '--wire-color': materialColor(setup, cablePart.material) } as CSSProperties) : undefined}
                  title={materialColor(setup, cablePart.material) ?? 'No colour for this material'} />
                <input list="cable-materials" value={cablePart.material ?? ''} placeholder="e.g. SS/SS, NbTi, CuNi"
                  onChange={(e) => patchCable({ material: e.target.value || undefined })} />
              </span>
              <datalist id="cable-materials">{MATERIAL_SUGGESTIONS.map((m) => <option key={m} value={m} />)}</datalist>
            </Field>
            <Field label="Outer Ø" unit="mm"><input type="number" value={cablePart.diameterMm ?? ''} onChange={(e) => patchCable({ diameterMm: e.target.value === '' ? undefined : Number(e.target.value) })} /></Field>
          </div>
          {cablePart.material?.trim() && (
            // Not a <label> (Field): a click on the hint would activate the picker's first button.
            <div className="field"><span className="flabel">Wire colour for “{cablePart.material.trim()}”</span>
              <CategoryColorPicker value={materialColor(setup, cablePart.material)}
                onChange={(c, live) => {
                  const name = cablePart.material!.trim();
                  update((s) => setMaterialColor(s, name, c), live ? `material-colour:${name}` : undefined);
                }} />
              <span className="hint">{materialOverride(setup, cablePart.material) ? 'Set for this setup' : defaultMaterialColor(cablePart.material) ? 'Default colour' : 'No colour'};
                {' '}applies to every cable of this material. Display only, not a hardware change.
                {materialOverride(setup, cablePart.material) && defaultMaterialColor(cablePart.material) ? ' “No colour” returns to the default.' : ''}</span>
            </div>
          )}
          <Field label="Loss model (simulation)" hint={cableLossHint(cablePart)}>
            <select value={cablePart.catalog ?? ''} onChange={(e) => patchCable({ catalog: e.target.value || undefined })}>
              <option value="">{cableModelOf({ ...cablePart, catalog: undefined }) ? `from the name (${cableModelOf({ ...cablePart, catalog: undefined })!.id})` : '— none (own value or connectors only) —'}</option>
              {CABLE_MODELS.map((m) => <option key={m.id} value={m.id}>{m.id}</option>)}
            </select>
          </Field>
          <Field label="Datasheet URL"><input value={cablePart.datasheetUrl ?? ''} onChange={(e) => patchCable({ datasheetUrl: e.target.value || undefined })} /></Field>
          {cablePart.notes && <div className="hint">{cablePart.notes}</div>}
        </Section>
      )}
      {!layoutLocked && <button className="danger" onClick={del}>Delete connection</button>}
    </div>
  );
}

// ───────────────────────── checks ─────────────────────────

const MAX_CHECKS_SHOWN = 60;

/** Setup checks (model/checks.ts), errors first. A click selects the element or wire and centres the view on it. */
function ChecksSection({ checks, focus }: { checks: Check[]; focus?: (c: Check) => void }) {
  const summary = checkSummary(checks);
  return (
    <Section title={summary ? `Checks (${summary})` : 'Checks'}>
      {!checks.length ? <div className="small muted">No problems found.</div> : <>
        <ul className="checklist">
          {checks.slice(0, MAX_CHECKS_SHOWN).map((c, i) => (
            <li key={i} className={c.level}>
              {focus && (c.elements.length || c.wires.length)
                ? <button onClick={() => focus(c)} title="Select it and show it on the canvas"><b>{c.subject}</b>: {c.message}</button>
                : <span><b>{c.subject}</b>: {c.message}</span>}
            </li>
          ))}
        </ul>
        {checks.length > MAX_CHECKS_SHOWN && <div className="hint">{checks.length - MAX_CHECKS_SHOWN} more not shown.</div>}
      </>}
    </Section>
  );
}

/** The checks concerning one element or wire, shown above its inspector. `self`: its subject, left out of the text. */
function CheckNotes({ checks, self }: { checks: Check[]; self: string }) {
  if (!checks.length) return null;
  return (
    <ul className="checklist notes">
      {checks.map((c, i) => <li key={i} className={c.level}><span>{c.subject !== self && <><b>{c.subject}</b>: </>}{c.message}</span></li>)}
    </ul>
  );
}

// ───────────────────────── setup overview ─────────────────────────

const validK = (t: string) => Number.isFinite(Number(t)) && Number(t) > 0;

/**
 * One row of the stage table: name, temperature text (drawn on the diagram), numeric temperature for the simulation
 * (Stage.temperatureK; empty = read from the text, see sim/temperature.ts) and band height. A temperature that is not a
 * number > 0 is not stored: the field keeps the text and says why.
 */
function StageRow({ st, patch, update }: { st: Stage; patch: (p: Partial<Stage>) => void; update: Props['update'] }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  // Changed from elsewhere (undo, live reload): drop a draft that no longer matches.
  useEffect(() => {
    if (draft !== null && !(draft.trim() === '' ? st.temperatureK === undefined : Number(draft) === st.temperatureK)) setDraft(null);
  }, [st.temperatureK]); // eslint-disable-line react-hooks/exhaustive-deps
  const setK = (k: number | undefined) => update((s) => ({
    ...s,
    stages: s.stages.map((x) => {
      if (x.id !== st.id) return x;
      const { temperatureK: _, ...rest } = x;
      return k === undefined ? rest : { ...rest, temperatureK: k };
    }),
  }), `stage:${st.id}:temperatureK`);
  const text = draft ?? (st.temperatureK === undefined ? '' : String(st.temperatureK));
  const bad = text.trim() !== '' && !validK(text);
  const parsed = parseTemperatureK(st.temperature) ?? parseTemperatureK(st.label);
  const title = `Temperature of this stage for the simulation (line temperature, noise), kelvin. ${parsed !== undefined
    ? `Empty: ${parsed} K, read from the text.`
    : 'Empty, and no temperature in the text: the simulation uses 300 K and says so.'}`;
  return <>
    <tr>
      <td><input value={st.label} onChange={(e) => patch({ label: e.target.value })} /></td>
      <td><input value={st.temperature} onChange={(e) => patch({ temperature: e.target.value })} /></td>
      <td><input value={text} inputMode="decimal" placeholder={parsed !== undefined ? String(parsed) : '—'} title={title}
        className={bad ? 'invalid' : undefined} aria-invalid={bad || undefined} aria-label={`${st.label} temperature for the simulation, K`}
        onFocus={() => setFocused(true)}
        onChange={(e) => {
          const t = e.target.value;
          setDraft(t);
          if (t.trim() === '') setK(undefined);
          else if (validK(t)) setK(Number(t));
        }}
        onBlur={() => { setFocused(false); if (!bad) setDraft(null); }} /></td>
      <td><input type="number" step={10} value={st.height} onChange={(e) => patch({ height: Math.max(40, Number(e.target.value)) })} /></td>
    </tr>
    {bad && !focused && <tr><td colSpan={4}><div className="error">{st.label}: “{text}” is not a temperature &gt; 0 K; not saved (the simulation uses {st.temperatureK !== undefined ? `${st.temperatureK} K` : parsed !== undefined ? `${parsed} K from the text` : '300 K'}).</div></td></tr>}
  </>;
}


/** The changes against the compared version, grouped by line (model/diffText.ts); added and changed items select their element or wire. */
function ChangesSection({ before, after, diff, name, select }: { before: Setup; after: Setup; diff: SetupDiff; name: string; select: Props['select'] }) {
  const [copied, setCopied] = useState(false);
  const groups = diffGroups(before, after, diff);
  const copy = () => {
    const text = formatDiff(before, after, { markdown: true, names: [name, after.name] });
    void navigator.clipboard?.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }, () => {});
  };
  const word = { '+': 'added', '-': 'removed', '~': 'changed' } as const;
  return (
    <Section title={`Compared with ${name}`}
      right={groups.length > 0 ? <button className="sm" onClick={copy} title="Copy the list as Markdown (for a lab log or a pull-request comment)">{copied ? 'Copied' : 'Copy'}</button> : undefined}>
      <div className="small muted">{diffSummary(diff)}</div>
      {groups.map((g) => (
        <div key={g.title} className="changes">
          <div className="changes-title">{g.title}</div>
          <ul>
            {g.items.map((it, i) => (
              <li key={i} className={`diff-${word[it.mark]}`} title={word[it.mark]}>
                <span className="changes-mark" aria-label={word[it.mark]}>{it.mark === '-' ? '−' : it.mark}</span>
                <span>{it.ref ? <button className="linklike" onClick={() => select(it.ref!)}>{it.name}</button> : it.name}{it.mark === '-' && g.title !== DEFINITIONS_GROUP && <span className="muted"> (dashed)</span>}
                  {it.detail && <span className="changes-detail">{it.detail}</span>}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </Section>
  );
}

function SetupInspector({ setup, update, diff, compareName, compareSetup, select, tagFilter, setTagFilter, checks, focusCheck, layoutLocked }: Props) {
  const [showParts, setShowParts] = useState(false);
  const patch = (p: Partial<Setup>) => update((s) => ({ ...s, ...p }), `setup:${Object.keys(p).join()}`);
  const counts = allTypes(setup).map((t) => [t, setup.components.filter((c) => c.type === t.id).length] as const).filter(([, n]) => n);
  const removed = diff ? Object.entries(diff.components).filter(([, v]) => v.kind === 'removed') : [];
  const defs = diff ? Object.values(diff.definitions ?? {}) : [];
  const nDiff = diff ? Object.keys(diff.components).length + Object.keys(diff.connections).length + defs.length : 0;
  return (
    <div className="inspector">
      <div className="ihead"><div><div className="ititle">{setup.name}</div><div className="isub">Click an element or cable to inspect it</div></div></div>
      {checks && <ChecksSection checks={checks} focus={focusCheck} />}
      <OrphanList setup={setup} update={update} locked={layoutLocked} />
      {diff && compareSetup && <ChangesSection before={compareSetup} after={setup} diff={diff} name={compareName ?? 'previous version'} select={select} />}
      {diff && !compareSetup && (
        <Section title={`Compared with ${compareName ?? 'previous version'}`}>
          <div className="small">{nDiff === 0 ? 'No hardware changes.' : <>
            <span className="tag diff-added">added {Object.values(diff.components).filter((v) => v.kind === 'added').length}</span>{' '}
            <span className="tag diff-changed">changed {Object.values(diff.components).filter((v) => v.kind === 'changed').length}</span>{' '}
            <span className="tag diff-removed">removed {removed.length}</span>{' '}
            <span className="muted">· connections ±{Object.keys(diff.connections).length}</span>{defs.length > 0 && <span className="muted"> · definitions ±{defs.length}</span>}</>}
          </div>
          {Object.entries(diff.components).filter(([, v]) => v.kind !== 'removed').map(([id, v]) => (
            <div key={id} className="small"><a onClick={() => select({ kind: 'component', id })}>{id}</a> — {v.kind}{v.fields ? `: ${v.fields.map((f) => f.field).join(', ')}` : ''}</div>
          ))}
          {removed.map(([id]) => <div key={id} className="small">{id} — removed (shown dashed)</div>)}
          {defs.map((d) => <div key={`${d.what}:${d.id}`} className="small">{d.what} {d.name} — {d.kind}{d.details.length ? `: ${d.details.join('; ')}` : ''}</div>)}
        </Section>
      )}
      <Section title="Setup">
        <Field label="Name"><input value={setup.name} onChange={(e) => patch({ name: e.target.value })} /></Field>
        <div className="row2">
          <Field label="Fridge"><input value={setup.fridge ?? ''} onChange={(e) => patch({ fridge: e.target.value || undefined })} /></Field>
          <Field label="Date"><input type="date" value={setup.date ?? ''} onChange={(e) => patch({ date: e.target.value || undefined })} /></Field>
        </div>
        <Field label="Notes"><textarea rows={5} value={setup.notes ?? ''} onChange={(e) => patch({ notes: e.target.value || undefined })} /></Field>
      </Section>
      <Section title="Temperature stages">
        <table className="tbl stages"><thead><tr><th>Stage</th><th title="Temperature as shown on the diagram (text)">T</th>
          <th className="num" title="Temperature used by the simulation, kelvin. Empty: read from the T text (grey value).">T (K)</th>
          <th className="num" title="Height of the band on the canvas">Height</th></tr></thead><tbody>
          {setup.stages.map((st) => (
            <StageRow key={st.id} st={st} update={update}
              patch={(p) => patch({ stages: setup.stages.map((x) => x.id === st.id ? { ...x, ...p } : x) })} />
          ))}
        </tbody></table>
      </Section>
      <Section title="Lines" right={<button onClick={() => {
        const id = newId('line', setup.lines.map((l) => l.id));
        patch({ lines: [...setup.lines, { id, label: `Line ${setup.lines.length + 1}`, role: 'input' }] });
      }}>＋ line</button>}>
        <table className="tbl"><thead><tr><th>Label</th><th>Role</th><th>#</th></tr></thead><tbody>
          {setup.lines.map((l) => (
            <tr key={l.id}>
              <td><input value={l.label} onChange={(e) => patch({ lines: setup.lines.map((x) => x.id === l.id ? { ...x, label: e.target.value } : x) })} /></td>
              <td><select value={l.role} onChange={(e) => patch({ lines: setup.lines.map((x) => x.id === l.id ? { ...x, role: e.target.value as typeof l.role } : x) })}>
                {['input', 'output', 'drive', 'flux', 'pump', 'dc', 'other'].map((r) => <option key={r}>{r}</option>)}
              </select></td>
              <td className="muted">{setup.components.filter((c) => c.line === l.id).length}</td>
            </tr>
          ))}
        </tbody></table>
      </Section>
      <Section title="Tags">
        <TagsPanel setup={setup} update={update} filter={tagFilter ?? null} setFilter={setTagFilter ?? (() => {})} />
      </Section>
      <Section title="Inventory in this setup"right={<a onClick={() => setShowParts(!showParts)}>{showParts ? 'hide parts' : `parts (${setup.parts.length})`}</a>}>
        <div className="small">{counts.map(([t, n]) => `${n}× ${t.name.toLowerCase()}`).join(' · ')}</div>
        {showParts && <ul className="conns">{setup.parts.map((p) => (
          <li key={p.id}><b>{p.manufacturer} {p.model}</b> <span className="muted">({typeOf(p.type, setup)?.name}) · used {setup.components.filter((c) => c.part === p.id).length}×</span>
            {p.notes && <div className="muted small">{p.notes}</div>}</li>
        ))}</ul>}
      </Section>
    </div>
  );
}

const fmt = fmtValue;
