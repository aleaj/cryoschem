import {
  Background, BackgroundVariant, ConnectionMode, MiniMap, Panel, ReactFlow, ReactFlowProvider, useNodesInitialized, useReactFlow, useViewportStore,
  type Connection as RFConnection, type Edge, type FinalConnectionState, type Node, type OnNodesChange,
} from '@xyflow/react';
import '@xyflow/react/style.css';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { version as APP_VERSION } from '../package.json';
import { exampleSetup } from './examples/example';
import { ContextMenu, type MenuState } from './editor/ContextMenu';
import { Logo } from './editor/Logo';
import { DcLoomsButton } from './editor/DcLoomsButton';
import { MoreMenu } from './editor/MoreMenu';
import { Inspector, type Selection } from './editor/Inspector';
import { Icon } from './editor/icons';
import { EditContext, nodeTypes, type ComponentNodeData } from './editor/nodes';
import { StageBands } from './editor/StageBands';
import { DND_MIME, Palette } from './editor/Palette';
import { edgeTypes, WireActions, type WireEdgeData } from './editor/WireEdge';
import { baseSize, nodeHeight, nodeWidth, placedPorts, portLabelLayout, rotationOf, scaleOf, terminationGlyphs, transformComponents } from './layout/geometry';
import { routeWires } from './layout/route';
import { tidySetup } from './layout/tidy';
import { defaultParams, typeOf } from './library/registry';
import { insertDcLooms } from './library/templates';
import { tagColor, tagsOf } from './model/tags';
import { TagSubmenu } from './editor/Tags';
import { diffSetups } from './model/diff';
import { newId, orphanedConnections, partName, portsOf, stageAt, summary, wireStyle } from './model/resolve';
import { parseSetup, serializeSetup } from './model/serialize';
import { acceptsWire, isTerminated, setPortTerminated, terminationBlocker } from './model/terminations';
import { SETUP_SCHEMA, type Connection, type Instance, type PortRef, type Setup } from './model/types';
import { applyMigration, elementAttachments, embeddedAttachments, formatBytes } from './model/attachments';
import { dropFiles } from './editor/fileDrop';
import { onPdfFill, PDF_TEXT_AVAILABLE, type PdfFillRequest } from './editor/pdfFillStore';
import { datasheetServer, storeEmbedded } from './editor/datasheetApi';
import { DatasheetsFolderDialog } from './editor/DatasheetsFolder';
/** Highlight the picked simulation ports (green = start, red = end). Ids come from the setup; quoted for CSS. */
const simHandleCss = (s: { start?: PortRef; end?: PortRef }) => [[s.start, '#16a34a'], [s.end, '#dc2626']]
  .filter((x): x is [PortRef, string] => !!x[0])
  .map(([r, c]) => `.react-flow__handle[data-nodeid=${JSON.stringify(r.component)}][data-handleid=${JSON.stringify(r.port)}]{background:${c}!important;box-shadow:0 0 0 4px ${c}55!important;}`).join('\n');
const SimPanel = lazy(() => import('./editor/SimPanel').then((m) => ({ default: m.SimPanel })));
import { cableColor } from './model/materials';
import { loadAutosave, saveAutosave } from './editor/autosave';
import { validateSetup } from './model/validate';
import { copyFragment, fragmentOrigin, parseFragment, pasteFragment, type Fragment } from './model/clipboard';
import { canCopyImage, copyPngToClipboard, svgToPng } from './render/clipboard';
import { canSaveToFile, downloadText, openJsonFile, saveAs as saveFileAs, writeToHandle, type SetupFile } from './editor/fileAccess';

// Loaded on first use: it pulls in react-dom/server and the exporter.
const ExportDialog = lazy(() => import('./editor/ExportDialog').then((m) => ({ default: m.ExportDialog })));
// The review dialog and pdf.js load on demand (pdf.js only when a PDF is read); neither is in the single-file build.
const PdfFillDialog = PDF_TEXT_AVAILABLE ? lazy(() => import('./editor/PdfFillDialog').then((m) => ({ default: m.PdfFillDialog }))) : undefined;

/** Fit the elements (not the bands); room on the left for the sticky stage labels, on the right for element text. */
const FIT = { padding: { top: '36px', bottom: '48px', left: '150px', right: '140px' } } as const;
/** View of an empty setup: top of RT near the top edge, x = 0 right of the stage labels. */
const EMPTY_VIEW = { x: 170, y: 24, zoom: 1 };
const UI_KEY = 'cryoschem:ui';

function loadUi(): { minimap?: boolean } {
  try { return JSON.parse(localStorage.getItem(UI_KEY) ?? '{}') ?? {}; } catch { return {}; }
}

function blankSetup(): Setup {
  return {
    schema: SETUP_SCHEMA, id: 'new-setup', name: 'New setup',
    stages: exampleSetup.stages.map((s) => ({ ...s, height: s.id === 'MXC' ? 400 : s.height })),
    lines: [], components: [], connections: [], parts: [], cables: [], files: {},
  };
}

/** The autosaved setup (IndexedDB, else the old localStorage key), or the example. */
async function loadInitial(): Promise<Setup> {
  try {
    const t = await loadAutosave();
    if (t) return parseSetup(t);
  } catch { /* storage unavailable or corrupt — fall back to example */ }
  return exampleSetup;
}

/** Autosave is debounced: serialising a setup with embedded PDFs takes a few ms per MB. */
const AUTOSAVE_DELAY_MS = 400;


// ── pure document edits (Setup → Setup) ──────────────────────────────

function removeConnections(s: Setup, ids: Set<string>): Setup {
  if (!s.connections.some((w) => ids.has(w.id))) return s;
  return { ...s, connections: s.connections.filter((w) => !ids.has(w.id)) };
}

function removeComponents(s: Setup, ids: Set<string>): Setup {
  if (!ids.size) return s;
  return {
    ...s,
    components: s.components.filter((c) => !ids.has(c.id)),
    connections: s.connections.filter((w) => !ids.has(w.from.component) && !ids.has(w.to.component)),
  };
}

/**
 * Move one or both ends of a connection, keeping its id and cable. React Flow normalises the reconnect
 * result so that `source` is still the end that was the edge's source (= Connection.from).
 */
function rewire(s: Setup, id: string, c: RFConnection): Setup {
  const w = s.connections.find((x) => x.id === id);
  if (!w || !c.source || !c.target || !c.sourceHandle || !c.targetHandle) return s;
  const from = { component: c.source, port: c.sourceHandle };
  const to = { component: c.target, port: c.targetHandle };
  const eq = (a: Connection['from'], b: Connection['from']) => a.component === b.component && a.port === b.port;
  if (eq(from, to)) return s;
  if (eq(from, w.from) && eq(to, w.to)) return s;
  // A port with a 50 Ω termination takes no wire.
  if (!acceptsWire(s, from.component, from.port) || !acceptsWire(s, to.component, to.port)) return s;
  const dup = s.connections.some((x) => x.id !== id && ((eq(x.from, from) && eq(x.to, to)) || (eq(x.from, to) && eq(x.to, from))));
  if (dup) return s;
  return { ...s, connections: s.connections.map((x) => (x.id === id ? { ...x, from, to } : x)) };
}

/** Node data for a rotated / scaled / horizontally mirrored element (nothing for an untransformed one). */
function transformData(inst: Instance, s: Setup): Partial<ComponentNodeData> {
  if (!rotationOf(inst) && scaleOf(inst) === 1 && !inst.flipH) return {};
  const b = baseSize(inst, s);
  return { baseWidth: b.width, baseHeight: b.height, rotation: rotationOf(inst), scale: scaleOf(inst), handles: placedPorts(inst, s).ports };
}

/** Set Instance.flip or flipH of the given elements (false is stored as absent). */
function toggleMirror(s: Setup, ids: Set<string>, key: 'flip' | 'flipH', on: boolean): Setup {
  return { ...s, components: s.components.map((c) => (ids.has(c.id) ? { ...c, [key]: on || undefined } : c)) };
}

/** Names of the PDFs attached to an element and its part (for the paperclip badge), or undefined. */
function attachmentNames(inst: Instance, s: Setup): string[] | undefined {
  const a = elementAttachments(inst, s);
  const names = [...a.unit.map((x) => x.name), ...a.part.map((x) => `${x.name} (part)`)];
  return names.length ? names : undefined;
}

function cableLabel(c: Connection, s: Setup): string | undefined {
  const cab = s.cables.find((x) => x.id === c.cable?.part);
  if (!cab) return c.cable?.lengthM ? `${c.cable.lengthM} m` : undefined;
  return cab.name + (c.cable?.lengthM ? ` · ${c.cable.lengthM} m` : '');
}

function Editor({ initial }: { initial: Setup }) {
  // ── document + undo history ────────────────────────────────────────
  const [hist, setHist] = useState<{ past: Setup[]; present: Setup; future: Setup[] }>(() => ({ past: [], present: initial, future: [] }));
  const setup = hist.present;
  // Coalescing is opt-in: edits that pass the same key within 1 s (typing in one field) form one undo step.
  // Decided outside the state updater, which StrictMode runs twice.
  const lastPush = useRef<{ t: number; key?: string }>({ t: 0 });
  const update = useCallback((fn: (s: Setup) => Setup, coalesce?: string) => {
    const now = Date.now();
    const merge = !!coalesce && coalesce === lastPush.current.key && now - lastPush.current.t < 1000;
    lastPush.current = { t: now, key: coalesce };
    setHist((h) => {
      const next = fn(h.present);
      if (next === h.present) return h;
      return { past: merge ? h.past : [...h.past.slice(-99), h.present], present: next, future: [] };
    });
  }, []);
  const replace = useCallback((s: Setup) => {
    lastPush.current = { t: 0 };
    setHist((h) => ({ past: [...h.past.slice(-99), h.present], present: s, future: [] }));
  }, []);
  const undo = useCallback(() => {
    lastPush.current = { t: 0 };
    setHist((h) => h.past.length ? { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future] } : h);
  }, []);
  const redo = useCallback(() => {
    lastPush.current = { t: 0 };
    setHist((h) => h.future.length ? { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) } : h);
  }, []);

  // Autosave (IndexedDB, see editor/autosave.ts), debounced; `bytes` = size of the serialised setup (≈ the saved file).
  const [saved, setSaved] = useState<{ ok: boolean; at: Date; bytes: number; error?: string; where?: string } | null>(null);
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      const text = serializeSetup(setup);
      saveAutosave(text).then((r) => {
        if (live) setSaved(r.ok ? { ok: true, at: new Date(), bytes: text.length, where: r.where } : { ok: false, at: new Date(), bytes: text.length, error: r.error });
      });
    }, AUTOSAVE_DELAY_MS);
    return () => { live = false; clearTimeout(t); };
  }, [setup]);

  const [selection, setSelection] = useState<Selection>(null);
  /** Simulation mode (experimental): dragging from a port to another picks the start and end instead of adding a wire. */
  const [sim, setSim] = useState<{ start?: PortRef; end?: PortRef } | null>(null);
  const simOn = sim !== null;
  /** Tag id being highlighted (elements and wires without it are dimmed). View state: not saved, not an undo step. */
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  useEffect(() => { if (tagFilter && !setup.tags?.some((t) => t.id === tagFilter)) setTagFilter(null); }, [setup.tags, tagFilter]);
  const [exportOpen, setExportOpen] = useState(false);
  const [folderOpen, setFolderOpen] = useState(false);
  const closeExport = useCallback(() => setExportOpen(false), []);
  /** "Fill from PDF" review dialog (opened via editor/pdfFillStore.ts after a PDF is attached, or from the inspector). */
  const [fillReq, setFillReq] = useState<PdfFillRequest | null>(null);
  useEffect(() => onPdfFill(setFillReq), []);
  const closeFill = useCallback(() => setFillReq(null), []);
  const [baseline, setBaseline] = useState<{ name: string; setup: Setup } | null>(null);
  const diff = useMemo(() => (baseline ? diffSetups(baseline.setup, setup) : undefined), [baseline, setup]);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  /** Element under a file being dragged over the canvas (highlighted), and the last drop's message. */
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [dropMsg, setDropMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    if (!dropMsg) return;
    const t = setTimeout(() => setDropMsg(null), 6000);
    return () => clearTimeout(t);
  }, [dropMsg]);

  // PDFs embedded in the setup (older files): with the local server available, move them to the datasheets folder
  // and keep only the paths. Silent (not an undo step; it changes no hardware data), with a notice.
  const setupRef = useRef(setup);
  setupRef.current = setup;
  const hasEmbedded = useMemo(() => embeddedAttachments(setup).length > 0, [setup]);
  useEffect(() => {
    if (!hasEmbedded) return;
    let live = true;
    (async () => {
      if (!(await datasheetServer())) return;
      const { done, failed } = await storeEmbedded(setupRef.current);
      if (!live) return;
      if (done.size) setHist((h) => ({ ...h, present: applyMigration(h.present, done) }));
      const text = [done.size ? `Moved ${done.size} embedded PDF(s) to the datasheets/ folder; the setup now stores only their paths.` : '',
        failed.length ? `Could not move: ${failed.join(', ')}.` : ''].filter(Boolean).join(' ');
      if (text) setDropMsg({ ok: !failed.length, text });
    })();
    return () => { live = false; };
  }, [hasEmbedded]);

  // ── derive React Flow nodes/edges from the document ────────────────
  // Stage bands are not nodes: StageBands draws them in screen space (unbounded canvas).
  const buildNodes = useCallback((): Node[] => {
    const comp = (inst: Instance, s: Setup, ghost = false): Node<ComponentNodeData> => ({
      id: ghost ? `ghost:${inst.id}` : inst.id, type: 'component', position: inst.position,
      selected: !ghost && selection?.kind === 'component' && selection.id === inst.id,
      draggable: !ghost, selectable: !ghost, connectable: !ghost, deletable: !ghost, zIndex: ghost ? 1 : 2,
      data: {
        symbol: typeOf(inst.type, s)?.symbol ?? '', svg: typeOf(inst.type, s)?.svg, flip: !!inst.flip, flipH: !!inst.flipH,
        width: nodeWidth(inst, s), height: nodeHeight(inst, s), ports: portsOf(inst, s), portLabels: portLabelLayout(inst, s),
        terminations: terminationGlyphs(inst, s),
        ...transformData(inst, s),
        title: inst.label, summary: summary(inst, s), partName: partName(inst, s), serial: inst.serial,
        hasData: !!inst.measured?.file || !!s.parts.find((p) => p.id === inst.part)?.touchstone,
        diff: ghost ? 'removed' : diff?.components[inst.id]?.kind, ghost,
        color: ghost ? undefined : tagColor(s, inst),
        tagColors: ghost ? undefined : tagsOf(s, inst).map((t) => t.color),
        tagNames: ghost ? undefined : tagsOf(s, inst).map((t) => t.name),
        dim: !ghost && !!tagFilter && !inst.tags?.includes(tagFilter),
        attachments: ghost ? undefined : attachmentNames(inst, s),
        dropTarget: !ghost && dropTarget === inst.id,
      },
    });
    const ghosts = baseline && diff
      ? baseline.setup.components.filter((c) => diff.components[c.id]?.kind === 'removed').map((c) => comp(c, baseline.setup, true))
      : [];
    return [...ghosts, ...setup.components.map((c) => comp(c, setup))];
  }, [setup, selection, diff, baseline, dropTarget, tagFilter]);

  const [rfNodes, setRfNodes] = useState<Node[]>([]);
  // A multi-selection lives only in React Flow (box select, Ctrl+click). Keep it across document edits (e.g.
  // rotating the selection) and when the inspector's element was already selected there (Ctrl+click);
  // otherwise the selection follows the inspector.
  const lastSel = useRef<string | undefined>(undefined);
  /** Elements to select once they appear (after a paste). */
  const pendingSel = useRef<Set<string> | null>(null);
  useEffect(() => {
    const selId = selection?.kind === 'component' ? selection.id : undefined;
    const sameSel = lastSel.current === selId;
    lastSel.current = selId;
    const pend = pendingSel.current;
    if (pend && buildNodes().some((n) => pend.has(n.id))) pendingSel.current = null;
    setRfNodes((prev) => {
      const old = new Map(prev.map((n) => [n.id, n]));
      if (pend) return buildNodes().map((n) => {
        const o = old.get(n.id);
        const m = o?.measured ? { ...n, measured: o.measured } : n;
        return { ...m, selected: pend.has(n.id) };
      });
      const keep = sameSel || (selId !== undefined && !!old.get(selId)?.selected);
      return buildNodes().map((n) => {
        const o = old.get(n.id);
        if (!o) return n;
        const m = o.measured ? { ...n, measured: o.measured } : n;
        const sel = keep && n.selectable !== false ? !!o.selected || n.id === selId : !!m.selected;
        return sel === !!m.selected ? m : { ...m, selected: sel };
      });
    });
  }, [buildNodes, selection]);
  /** Ids of the selected elements: React Flow's (multi-)selection plus the inspector's element. */
  const rfNodesRef = useRef(rfNodes);
  rfNodesRef.current = rfNodes;
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const selectedIds = useCallback((): Set<string> => {
    const ids = new Set(rfNodesRef.current.filter((n) => n.selected && n.type === 'component' && !n.id.startsWith('ghost:')).map((n) => n.id));
    const sel = selectionRef.current;
    if (sel?.kind === 'component') ids.add(sel.id);
    return ids;
  }, []);
  const onNodesChange: OnNodesChange = useCallback((changes) => setRfNodes((n) => changes.applyTo(n)), []);

  const { screenToFlowPosition, fitView, setViewport, zoomIn, zoomOut, zoomTo } = useReactFlow();
  /** Fit the elements; an empty setup shows the top of the fridge instead. */
  const nNodes = useRef(0);
  nNodes.current = rfNodes.length;
  const fitAll = useCallback((duration?: number) => {
    if (nNodes.current) fitView({ ...FIT, duration });
    else setViewport(EMPTY_VIEW, { duration });
  }, [fitView, setViewport]);
  // Fit the view once the nodes derived from a document change have been handed to React Flow. If the
  // edit changed nothing (no new nodes), the request expires instead of firing on some later, unrelated edit.
  const fitPending = useRef(false);
  const fitSoon = useCallback(() => {
    fitPending.current = true;
    setTimeout(() => { fitPending.current = false; }, 500);
  }, []);
  // Wait until React Flow has measured the nodes: fitting earlier uses partial bounds (e.g. zoomed onto one element).
  const nodesReady = useNodesInitialized();
  useEffect(() => {
    if (!fitPending.current || (nNodes.current && !nodesReady)) return;
    fitPending.current = false;
    setTimeout(() => fitAll(), 60);
  }, [rfNodes, nodesReady, fitAll]);
  // The editor mounts once the autosave has been read (async); fit the restored setup once its nodes are measured.
  const firstFit = useRef(false);
  useEffect(() => {
    if (firstFit.current || (nNodes.current && !nodesReady)) return;
    firstFit.current = true;
    setTimeout(() => fitAll(), 60);
  }, [nodesReady, fitAll]);
  const zoomPct = useViewportStore((s) => Math.round(s.transform[2] * 100));
  const [ui, setUi] = useState(loadUi);
  useEffect(() => { try { localStorage.setItem(UI_KEY, JSON.stringify(ui)); } catch { /* ignore */ } }, [ui]);

  const orphanIds = useMemo(() => new Set(orphanedConnections(setup).map((c) => c.id)), [setup]);
  // Wire routes: derived from the Setup (never stored). The Setup changes on drop, not on every drag frame;
  // while dragging, WireEdge falls back to smoothstep for wires whose ends have moved.
  const routes = useMemo(() => routeWires(setup), [setup]);

  const edges: Edge[] = useMemo(() => {
    // Wires to a port that no longer exists cannot be drawn; the inspector lists them instead.
    const live = setup.connections.filter((c) => !orphanIds.has(c.id)).map((c): Edge<WireEdgeData> => {
      const kind = diff?.connections[c.id]?.kind;
      const ws = wireStyle(c, setup);
      const color = tagColor(setup, c) ?? cableColor(c, setup); // a tag colour wins over the cable material colour
      const dim = !!tagFilter && !c.tags?.includes(tagFilter);
      return {
        id: c.id, source: c.from.component, sourceHandle: c.from.port, target: c.to.component, targetHandle: c.to.port,
        type: 'wire', selected: selection?.kind === 'connection' && selection.id === c.id,
        className: [kind ? `diff-${kind}` : '', ws.kind !== 'coax' ? ws.kind : '', color ? 'material' : '', dim ? 'dim' : ''].filter(Boolean).join(' ') || undefined,
        data: { kind: ws.kind, bus: ws.bus, pairs: ws.pairs, cableLabel: cableLabel(c, setup), route: routes.get(c.id), color },
      };
    });
    if (!baseline || !diff) return live;
    const exists = new Set(setup.components.map((c) => c.id));
    const ref = (id: string) => (exists.has(id) ? id : `ghost:${id}`);
    const removed = baseline.setup.connections.filter((c) => diff.connections[c.id]?.kind === 'removed').map((c): Edge<WireEdgeData> => {
      const ws = wireStyle(c, baseline.setup);
      return {
        id: `ghost:${c.id}`, source: ref(c.from.component), sourceHandle: c.from.port, target: ref(c.to.component), targetHandle: c.to.port,
        type: 'wire', className: `diff-removed${ws.kind !== 'coax' ? ` ${ws.kind}` : ''}`, selectable: false, deletable: false, reconnectable: false,
        data: { kind: ws.kind, bus: ws.bus, pairs: ws.pairs },
      };
    });
    return [...live, ...removed];
  }, [setup, selection, diff, baseline, orphanIds, routes, tagFilter]);

  // ── interactions ───────────────────────────────────────────────────
  const deleteConnection = useCallback((id: string) => {
    update((s) => removeConnections(s, new Set([id])));
    setSelection((sel) => (sel?.kind === 'connection' && sel.id === id ? null : sel));
  }, [update]);
  const deleteComponent = useCallback((id: string) => {
    update((s) => removeComponents(s, new Set([id])));
    setSelection((sel) => (sel?.kind === 'component' && sel.id === id ? null : sel));
  }, [update]);
  const wireActions = useMemo(() => ({ remove: deleteConnection }), [deleteConnection]);

  const onNodeDragStop = useCallback((_e: unknown, _n: Node, dragged: Node[]) => {
    const moved = new Map(dragged.filter((n) => n.type === 'component').map((n) => [n.id, n.position]));
    if (!moved.size) return;
    update((s) => {
      let changed = false;
      const components = s.components.map((c) => {
        const p = moved.get(c.id);
        // A click without a real move must not round a tidy (sub-pixel) position.
        if (!p || (Math.abs(p.x - c.position.x) < 0.5 && Math.abs(p.y - c.position.y) < 0.5)) return c;
        changed = true;
        return { ...c, position: { x: Math.round(p.x), y: Math.round(p.y) }, stage: stageAt(p.y + nodeHeight(c, s) / 2, s) };
      });
      return changed ? { ...s, components } : s;
    });
  }, [update]);

  const onConnect = useCallback((c: RFConnection) => {
    if (!c.source || !c.target || !c.sourceHandle || !c.targetHandle) return;
    if (c.source === c.target && c.sourceHandle === c.targetHandle) return;
    if (simOn) { setSim({ start: { component: c.source, port: c.sourceHandle }, end: { component: c.target, port: c.targetHandle } }); return; }
    update((s) => {
      const dup = s.connections.some((w) =>
        (w.from.component === c.source && w.from.port === c.sourceHandle && w.to.component === c.target && w.to.port === c.targetHandle) ||
        (w.to.component === c.source && w.to.port === c.sourceHandle && w.from.component === c.target && w.from.port === c.targetHandle));
      if (dup) return s;
      // A port with a 50 Ω termination takes no wire (the handle is not connectable; this also covers stale state).
      if (!acceptsWire(s, c.source!, c.sourceHandle!) || !acceptsWire(s, c.target!, c.targetHandle!)) return s;
      const id = newId('w', s.connections.map((w) => w.id));
      return { ...s, connections: [...s.connections, { id, from: { component: c.source!, port: c.sourceHandle! }, to: { component: c.target!, port: c.targetHandle! } }] };
    });
  }, [update, simOn]);
  /** Wiring feedback while dragging: no wire to a port with a 50 Ω termination (simulation picks are allowed). */
  const isValidConnection = useCallback((c: Edge | RFConnection) =>
    simOn || !c.sourceHandle || !c.targetHandle
    || (acceptsWire(setup, c.source, c.sourceHandle) && acceptsWire(setup, c.target, c.targetHandle)), [setup, simOn]);

  // Reconnect: drop an end on a port → re-wire (same id and cable); drop on empty canvas → delete. One undo step.
  const reconnected = useRef(false);
  const onReconnectStart = useCallback(() => { reconnected.current = false; setMenu(null); }, []);
  const onReconnect = useCallback((old: Edge, c: RFConnection) => {
    reconnected.current = true;
    update((s) => rewire(s, old.id, c));
  }, [update]);
  const onReconnectEnd = useCallback((_e: MouseEvent | TouchEvent, edge: Edge, _t: unknown, state: FinalConnectionState) => {
    if (!reconnected.current && !state.toHandle && !edge.id.startsWith('ghost:')) deleteConnection(edge.id);
    reconnected.current = false;
  }, [deleteConnection]);
  const zoomBucket = useViewportStore((s) => Math.ceil(12 / s.transform[2] / 2) * 2); // ≈12 screen px grab radius
  const reconnectRadius = Math.max(10, zoomBucket);

  const onDelete = useCallback(({ nodes, edges }: { nodes: Node[]; edges: Edge[] }) => {
    const nIds = new Set(nodes.filter((n) => n.type === 'component').map((n) => n.id));
    const eIds = new Set(edges.map((e) => e.id).filter((id) => !id.startsWith('ghost:')));
    if (!nIds.size && !eIds.size) return;
    update((s) => removeComponents(removeConnections(s, eIds), nIds));
    setSelection(null);
  }, [update]);

  /**
   * Files dropped on an element (editor/fileDrop.ts): PDFs are attached (to its part if it has one, else to the unit;
   * see model/attachments.ts) and offered for "Fill from PDF"; a Touchstone file (.sNp) becomes the unit's measured
   * S-parameters (vendor data are dropped on the Part section of the inspector). One undo step per drop. Anything
   * else is rejected with a message.
   */
  const attachFiles = useCallback(async (files: File[], target: string) => {
    const inst = setup.components.find((c) => c.id === target);
    if (!inst) return;
    const unit = { kind: 'unit' as const, id: inst.id };
    const where = inst.part && setup.parts.some((p) => p.id === inst.part) ? { kind: 'part' as const, id: inst.part } : unit;
    const r = await dropFiles({ setup, update, instId: inst.id, files, pdfTo: where, touchstoneTo: unit });
    if (r.changed) setSelection({ kind: 'component', id: inst.id });
    if (r.text) setDropMsg({ ok: r.ok, text: r.text });
  }, [setup, update]);

  /** Element (not ghost) under a drag event, from the DOM (works for rotated / scaled nodes too). */
  const nodeUnder = (e: DragEvent): string | null => {
    const id = (e.target as HTMLElement | null)?.closest?.('.react-flow__node')?.getAttribute('data-id');
    return id && !id.startsWith('ghost:') ? id : null;
  };
  const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer.types ?? []).includes('Files');
  const onDragOver = useCallback((e: DragEvent) => {
    e.preventDefault();
    if (hasFiles(e)) {
      const id = nodeUnder(e);
      e.dataTransfer.dropEffect = id ? 'copy' : 'none';
      setDropTarget((t) => (t === id ? t : id));
    } else e.dataTransfer.dropEffect = 'move';
  }, []);
  const onDragLeave = useCallback((e: DragEvent) => {
    if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as globalThis.Node | null)) setDropTarget(null);
  }, []);

  const onDrop = useCallback((e: DragEvent) => {
    e.preventDefault();
    if (hasFiles(e) && e.dataTransfer.files.length) {
      setDropTarget(null);
      const id = nodeUnder(e);
      if (!id) { setDropMsg({ ok: false, text: 'Drop a PDF or a Touchstone file (.s2p …) onto an element to attach it.' }); return; }
      void attachFiles(Array.from(e.dataTransfer.files), id);
      return;
    }
    const typeId = e.dataTransfer.getData(DND_MIME);
    if (!typeId || !typeOf(typeId, setup)) return;
    const p = screenToFlowPosition({ x: e.clientX, y: e.clientY });
    const id = newId(typeId, setup.components.map((c) => c.id));
    update((s) => {
      if (!typeOf(typeId, s) || s.components.some((c) => c.id === id)) return s;
      const inst: Instance = { id, type: typeId, stage: stageAt(p.y, s), position: { x: 0, y: 0 }, params: defaultParams(typeId, s) };
      if (!Object.keys(inst.params!).length) delete inst.params;
      // Centre the box (its real size) under the cursor.
      const pos = { x: Math.round(p.x - nodeWidth(inst, s) / 2), y: Math.round(p.y - nodeHeight(inst, s) / 2) };
      inst.position = pos;
      // Assign to the line whose elements are in the same column, if any.
      const near = s.components.filter((c) => c.line && Math.abs(c.position.x - pos.x) < 30)
        .sort((a, b) => Math.abs(a.position.x - pos.x) - Math.abs(b.position.x - pos.x))[0];
      if (near?.line) inst.line = near.line;
      return { ...s, components: [...s.components, inst] };
    });
    setSelection({ kind: 'component', id });
  }, [screenToFlowPosition, update, setup, attachFiles]);

  const onEdgeContextMenu = useCallback((e: ReactMouseEvent, edge: Edge) => {
    e.preventDefault();
    if (edge.id.startsWith('ghost:')) return;
    setMenu({
      x: e.clientX, y: e.clientY, title: `Connection ${edge.id}`,
      items: [
        { label: 'Cable…', action: () => setSelection({ kind: 'connection', id: edge.id }) },
        {
          label: 'Tags', action: () => {},
          submenu: (close: () => void) => <TagSubmenu setup={setup} targets={{ connections: new Set([edge.id]) }} update={update} close={close} />,
        },
        { label: 'Delete connection', danger: true, action: () => deleteConnection(edge.id) },
      ],
    });
  }, [deleteConnection, setup, update]);

  // ── copy / paste of elements (model/clipboard.ts). The system clipboard carries the fragment as JSON text, so it
  // also works between tabs and setups; clipRef keeps the last copy for the context menu (reading the system
  // clipboard from a menu would need a permission prompt). ──
  const clipRef = useRef<Fragment | null>(null);
  /** Last pointer position over the canvas (client px), for pasting where the mouse is. */
  const pointer = useRef<{ x: number; y: number; inside: boolean }>({ x: 0, y: 0, inside: false });
  /** Where the last paste went, so repeated pastes without moving the mouse step down-right. */
  const lastPaste = useRef<{ at: { x: number; y: number }; pointer: { x: number; y: number } } | null>(null);
  const copySelection = useCallback((ids: Set<string> = selectedIds()): Fragment | undefined => {
    const frag = copyFragment(setup, ids);
    if (frag) { clipRef.current = frag; lastPaste.current = null; }
    return frag;
  }, [setup, selectedIds]);
  const paste = useCallback((frag: Fragment, at?: { x: number; y: number }) => {
    const o = fragmentOrigin(frag);
    let target = at;
    if (!target) {
      const p = pointer.current, lp = lastPaste.current;
      if (p.inside && !(lp && lp.pointer.x === p.x && lp.pointer.y === p.y)) target = screenToFlowPosition({ x: p.x, y: p.y });
      else target = lp ? { x: lp.at.x + 20, y: lp.at.y + 20 } : { x: o.x + 20, y: o.y + 20 };
    }
    const t = { x: Math.round(target.x / 5) * 5, y: Math.round(target.y / 5) * 5 };
    lastPaste.current = { at: t, pointer: { x: pointer.current.x, y: pointer.current.y } };
    const offset = { x: t.x - o.x, y: t.y - o.y };
    const { setup: next, ids } = pasteFragment(setup, frag, offset);
    pendingSel.current = new Set(ids);
    update(() => next);
    setSelection(ids.length === 1 ? { kind: 'component', id: ids[0] } : null);
  }, [setup, update, screenToFlowPosition]);
  const duplicate = useCallback((ids: Set<string> = selectedIds()) => {
    const frag = copyFragment(setup, ids);
    if (frag) { const o = fragmentOrigin(frag); paste(frag, { x: o.x + 20, y: o.y + 20 }); }
  }, [setup, selectedIds, paste]);
  const writeClip = (frag: Fragment) => { void navigator.clipboard?.writeText(JSON.stringify(frag)).catch(() => {}); };
  const clipOps = useRef({ copySelection, paste, duplicate, deleteSel: (_ids: Set<string>) => {} });
  clipOps.current = {
    copySelection, paste, duplicate,
    deleteSel: (ids) => { update((s) => removeComponents(s, ids)); setSelection(null); },
  };
  useEffect(() => {
    const editable = (t: EventTarget | null) => {
      const el = t as HTMLElement | null;
      const tag = el?.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !!el?.isContentEditable;
    };
    // Inside a dialog (export, component editor …) copy and paste act on that dialog, not the diagram.
    const inDialog = () => !!document.querySelector('.xd, [role="dialog"]');
    const onCopy = (e: ClipboardEvent, cut: boolean) => {
      if (editable(e.target) || inDialog() || window.getSelection()?.toString()) return;
      const ids = selectedIds();
      const frag = clipOps.current.copySelection(ids);
      if (!frag) return;
      e.preventDefault();
      e.clipboardData?.setData('text/plain', JSON.stringify(frag));
      if (cut) clipOps.current.deleteSel(ids);
    };
    const onPaste = (e: ClipboardEvent) => {
      if (editable(e.target) || inDialog()) return;
      const text = e.clipboardData?.getData('text/plain') ?? '';
      const frag = parseFragment(text) ?? (text ? undefined : clipRef.current ?? undefined);
      if (!frag) return;
      e.preventDefault();
      clipOps.current.paste(frag);
    };
    const c = (e: ClipboardEvent) => onCopy(e, false), x = (e: ClipboardEvent) => onCopy(e, true);
    document.addEventListener('copy', c);
    document.addEventListener('cut', x);
    document.addEventListener('paste', onPaste);
    return () => { document.removeEventListener('copy', c); document.removeEventListener('cut', x); document.removeEventListener('paste', onPaste); };
  }, [selectedIds]);

  const onPaneContextMenu = useCallback((e: ReactMouseEvent | globalThis.MouseEvent) => {
    const frag = clipRef.current;
    if (!frag) { closeMenu(); return; }
    e.preventDefault();
    const at = screenToFlowPosition({ x: e.clientX, y: e.clientY });
    const n = frag.components.length;
    setMenu({ x: e.clientX, y: e.clientY, title: 'Canvas', items: [{ label: `Paste here (${n} element${n === 1 ? '' : 's'})`, action: () => paste(frag, at) }] });
  }, [closeMenu, screenToFlowPosition, paste]);

  const onNodeContextMenu = useCallback((e: ReactMouseEvent, n: Node) => {
    if (n.type !== 'component' || n.id.startsWith('ghost:')) return;
    e.preventDefault();
    const inst = setup.components.find((c) => c.id === n.id);
    if (!inst) return;
    const type = typeOf(inst.type, setup);
    // Rotate / reset size act on the whole selection when the element is part of it, else on this element.
    const sel = selectedIds();
    const ids = sel.has(inst.id) ? sel : new Set([inst.id]);
    const many = ids.size > 1 ? ` (${ids.size} elements)` : '';
    const transformed = setup.components.some((c) => ids.has(c.id) && scaleOf(c) !== 1);
    // Right-click on a port (its handle): put a 50 Ω termination on it, or take it off.
    const portId = (e.target as HTMLElement | null)?.closest?.<HTMLElement>('.react-flow__handle')?.dataset.handleid;
    const port = portId ? portsOf(inst, setup).find((p) => p.id === portId) : undefined;
    const portName = port ? (port.label && port.label !== port.id ? `${port.label} (${port.id})` : port.id) : '';
    const portItems = !port ? [] : isTerminated(inst, port.id, setup)
      ? [{ label: `Remove 50 Ω termination from port ${portName}`, action: () => update((s) => setPortTerminated(s, inst.id, port.id, false)) }]
      : !terminationBlocker(inst, port.id, setup)
        ? [{ label: `Terminate port ${portName} with 50 Ω`, action: () => update((s) => setPortTerminated(s, inst.id, port.id, true)) }]
        : [];
    setMenu({
      x: e.clientX, y: e.clientY, title: inst.label ? `${inst.label} (${inst.id})` : `${type?.name ?? inst.type} (${inst.id})`,
      items: [
        ...portItems,
        { label: 'Inspect', action: () => setSelection({ kind: 'component', id: inst.id }) },
        {
          label: type?.flow ? (inst.flip ? `Unflip (signal flows downward)${many}` : `Flip (signal flows upward)${many}`) : `Flip vertically${many}`,
          action: () => update((s) => toggleMirror(s, ids, 'flip', !inst.flip)),
        },
        { label: `Flip horizontally${many}`, action: () => update((s) => toggleMirror(s, ids, 'flipH', !inst.flipH)) },
        {
          label: `Tags${many}`, action: () => {},
          submenu: (close: () => void) => <TagSubmenu setup={setup} targets={{ components: ids }} update={update} close={close} />,
        },
        { label: `Rotate 90° clockwise${many}`, action: () => update((s) => transformComponents(s, ids, { delta: 90 })) },
        { label: `Rotate 90° counter-clockwise${many}`, action: () => update((s) => transformComponents(s, ids, { delta: -90 })) },
        ...(transformed ? [{ label: `Reset size${many}`, action: () => update((s) => transformComponents(s, ids, { scale: 1 })) }] : []),
        { label: `Copy${many}  (Ctrl+C)`, action: () => { const f = copySelection(ids); if (f) writeClip(f); } },
        { label: `Cut${many}  (Ctrl+X)`, action: () => { const f = copySelection(ids); if (f) { writeClip(f); update((s) => removeComponents(s, ids)); setSelection(null); } } },
        { label: `Duplicate${many}  (Ctrl+D)`, action: () => duplicate(ids) },
        { label: 'Delete element', danger: true, action: () => deleteComponent(inst.id) },
      ],
    });
  }, [setup, update, deleteComponent, selectedIds, copySelection, duplicate]);

  // ── setup file: the file the setup was opened from / saved to (Save writes back to it when the browser allows) ──
  const [file, setFile] = useState<SetupFile | undefined>();
  /** Serialised setup as last written to / read from `file` (for the unsaved-changes mark). */
  const [fileText, setFileText] = useState<string | undefined>();
  // Live reload: the open file is polled (File System Access handle) and changes made on disk, e.g. by an agent
  // editing the JSON, are loaded as one undo step. With unsaved changes here, the user decides (conflict banner).
  /** Text last read from or written to the file (to ignore our own saves). */
  const diskText = useRef<string | undefined>(undefined);
  const diskMod = useRef(0);
  const [live, setLive] = useState<{ at: Date; errors: number; error?: string } | null>(null);
  const [conflict, setConflict] = useState<{ setup: Setup } | null>(null);
  const conflictRef = useRef(conflict);
  conflictRef.current = conflict;
  const dirty = useMemo(() => !!file && fileText !== serializeSetup(setup), [file, fileText, setup]);
  const saveAsFile = useCallback(async () => {
    const text = serializeSetup(setup);
    try {
      const f = await saveFileAs(file?.name ?? `${setup.id}.json`, text);
      if (f) { setFile(f); setFileText(text); diskText.current = text; setConflict(null); }
    } catch (err) { alert(`Save as failed: ${(err as Error).message}`); }
  }, [setup, file]);
  const saveFile = useCallback(async () => {
    const text = serializeSetup(setup);
    if (file?.handle) {
      if (conflictRef.current && !confirm(`${file.name} was changed on disk (e.g. by an agent) after your last load. Overwrite it with the setup shown here?`)) return;
      try { await writeToHandle(file.handle, text); setFileText(text); diskText.current = text; setConflict(null); }
      catch (err) { alert(`Could not write ${file.name}: ${(err as Error).message}. Use Save as….`); }
    } else if (canSaveToFile()) await saveAsFile();
    else { const name = file?.name ?? `${setup.id}.json`; downloadText(name, text); setFile({ name }); setFileText(text); }
  }, [setup, file, saveAsFile]);
  const fileOps = useRef({ saveFile, saveAsFile });
  fileOps.current = { saveFile, saveAsFile };
  const forgetFile = () => { setFile(undefined); setFileText(undefined); setConflict(null); setLive(null); };
  // Unsaved work: a file with unsaved changes. (Without a file the setup lives in autosave, so closing loses nothing.)
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  const liveRef = useRef({ dirty, update });
  liveRef.current = { dirty, update };
  useEffect(() => {
    const handle = file?.handle;
    if (!handle) return;
    let stop = false, busy = false;
    const tick = async () => {
      if (busy || stop) return;
      busy = true;
      try {
        const f = await handle.getFile();
        if (stop || f.lastModified === diskMod.current) return;
        diskMod.current = f.lastModified;
        const text = await f.text();
        if (stop || text === diskText.current) return;
        diskText.current = text;
        let next: Setup;
        try { next = parseSetup(text); }
        catch (err) { setLive({ at: new Date(), errors: 0, error: `not loaded: ${(err as Error).message}` }); return; }
        const errors = validateSetup(next).filter((p) => p.level === 'error').length;
        setLive({ at: new Date(), errors });
        if (liveRef.current.dirty) { setConflict({ setup: next }); return; }
        liveRef.current.update(() => next);
        setFileText(serializeSetup(next));
        setConflict(null);
      } catch (err) {
        if (!stop) setLive({ at: new Date(), errors: 0, error: `cannot read the file: ${(err as Error).message}` });
      } finally { busy = false; }
    };
    const id = setInterval(() => void tick(), 1000);
    return () => { stop = true; clearInterval(id); };
  }, [file]);
  const loadConflict = () => {
    if (!conflict) return;
    const next = conflict.setup;
    update(() => next);
    setFileText(serializeSetup(next));
    setConflict(null);
  };

  // ── copy the diagram as a PNG (publication figure, rendered from the Setup like the export) ──
  const [copyState, setCopyState] = useState<'idle' | 'busy' | 'done'>('idle');
  const copyImage = useCallback(async () => {
    setCopyState('busy');
    const png = import('./render/exportSvg').then(({ renderSetupSvg }) => {
      const r = renderSetupSvg(setup, { preset: 'publication' });
      return svgToPng(r.svg, r.widthMm, r.heightMm);
    });
    try {
      await copyPngToClipboard(png);
      setCopyState('done');
      setTimeout(() => setCopyState('idle'), 1800);
    } catch (err) { setCopyState('idle'); alert(`Copy image failed: ${(err as Error).message}`); }
  }, [setup]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target as HTMLElement)?.isContentEditable) return;
      // H / V: mirror the selected elements left↔right / top↔bottom (one undo step; all take the first one's new state).
      if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key.toLowerCase() === 'h' || e.key.toLowerCase() === 'v')) {
        const ids = selectedIds();
        if (ids.size) {
          e.preventDefault();
          const key = e.key.toLowerCase() === 'h' ? 'flipH' : 'flip';
          update((s) => toggleMirror(s, ids, key, !s.components.find((c) => ids.has(c.id))?.[key]));
        }
        return;
      }
      // R / Shift+R: rotate the selected elements 90° clockwise / counter-clockwise (one undo step).
      if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'r') {
        const ids = selectedIds();
        if (ids.size) { e.preventDefault(); update((s) => transformComponents(s, ids, { delta: e.shiftKey ? -90 : 90 })); }
        return;
      }
      if (e.key === 'Escape' && simOn) { setSim(null); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
      else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'd') {
        const ids = selectedIds();
        if (ids.size) { e.preventDefault(); clipOps.current.duplicate(ids); }
      }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); void (e.shiftKey ? fileOps.current.saveAsFile() : fileOps.current.saveFile()); }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [undo, redo, setup, update, selectedIds, simOn]);

  const openSetup = async (asBaseline: boolean) => {
    let f: Awaited<ReturnType<typeof openJsonFile>>;
    try { f = await openJsonFile(); } catch (err) { alert((err as Error).message); return; }
    if (!f) return;
    try {
      const s = parseSetup(f.text);
      if (asBaseline) setBaseline({ name: f.name, setup: s });
      else { replace(s); setSelection(null); fitSoon(); setFile({ name: f.name, handle: f.handle }); setFileText(serializeSetup(s)); diskText.current = f.text; diskMod.current = 0; setConflict(null); setLive(null); }
    } catch (err) { alert((err as Error).message); }
  };

  const insertLooms = (looms: number, pairs: number) => {
    try { insertDcLooms(setup, { looms, pairs }); } catch (err) { alert((err as Error).message); return; }
    update((s) => insertDcLooms(s, { looms, pairs }).setup);
    fitSoon();
  };

  const nWires = setup.connections.length;
  /** Simulation mode: a click on a port picks the start, the next one the end; a third click starts again. */
  const onSimClick = useCallback((e: ReactMouseEvent) => {
    if (!simOn) return;
    const h = (e.target as HTMLElement).closest<HTMLElement>('.react-flow__handle');
    const component = h?.dataset.nodeid, port = h?.dataset.handleid;
    if (!component || !port) return;
    e.stopPropagation(); e.preventDefault();
    const r = { component, port };
    setSim((s) => (!s?.start || s.end ? { start: r } : s.start.component === component && s.start.port === port ? s : { start: s.start, end: r }));
  }, [simOn]);
  const simPortName = useCallback((r: PortRef) => {
    const c = setup.components.find((x) => x.id === r.component);
    const ports = c ? portsOf(c, setup) : [];
    const port = ports.length > 1 ? `.${ports.find((p) => p.id === r.port)?.label ?? r.port}` : '';
    return `${c?.label || r.component}${port}`;
  }, [setup]);
  const loadExample = () => { replace(exampleSetup); setSelection(null); fitSoon(); forgetFile(); };
  return (
    <div className="app">
      <header className="toolbar">
        <div className="brand" title="CryoSchem — dilution-refrigerator wiring diagrams">
          <span className="brand-mark"><Logo size={20} /></span>
          CryoSchem <span className="ver">v{APP_VERSION}</span>
        </div>
        <nav className="tgroup" aria-label="File">
          <button className="tbtn" onClick={() => { replace(blankSetup()); setSelection(null); setBaseline(null); fitSoon(); forgetFile(); }} title="New empty setup (Undo restores the current one)"><Icon name="new" />New</button>
          <button className="tbtn" onClick={() => openSetup(false)} title="Open a setup file (.json)"><Icon name="open" />Open…</button>
          <button className="tbtn" onClick={() => void saveFile()}
            title={file?.handle ? `Save to ${file.name} (Ctrl+S)` : canSaveToFile() ? 'Save the setup as a JSON file (Ctrl+S); asks for name and folder the first time' : 'Download the setup as JSON (Ctrl+S)'}>
            <Icon name="save" />Save</button>
          <button className="tbtn" onClick={() => void saveAsFile()} title="Save under a new name or in another folder (Ctrl+Shift+S)"><Icon name="save" />Save as…</button>
          <MoreMenu items={[
            { label: <><Icon name="example" />Load example</>, title: 'Load the example setup', onClick: loadExample },
            { label: <><Icon name="open" />Datasheets folder…</>, title: 'Where attached PDFs (datasheets) are stored on this PC; can be changed', onClick: () => setFolderOpen(true) },
          ]} />
        </nav>
        <nav className="tgroup" aria-label="Edit">
          <button className="tbtn icon-only" onClick={undo} disabled={!hist.past.length} title="Undo (Ctrl+Z)" aria-label="Undo"><Icon name="undo" /></button>
          <button className="tbtn icon-only" onClick={redo} disabled={!hist.future.length} title="Redo (Ctrl+Shift+Z or Ctrl+Y)" aria-label="Redo"><Icon name="redo" /></button>
        </nav>
        <nav className="tgroup" aria-label="Layout">
          <button className="tbtn" onClick={() => { update((s) => tidySetup(s)); fitSoon(); }}
            title="Align columns and rows, straighten wires. Layout only, not a hardware change."><Icon name="tidy" />Tidy</button>
          <DcLoomsButton onInsert={insertLooms} />
        </nav>
        <nav className="tgroup" aria-label="Versions">
          <button className="tbtn" onClick={() => setBaseline({ name: `snapshot ${new Date().toLocaleTimeString()}`, setup })} title="Set baseline: changes made from now on are highlighted"><Icon name="baseline" />Baseline</button>
          <button className="tbtn" onClick={() => openSetup(true)} title="Highlight differences against a saved setup file"><Icon name="compare" />Compare…</button>
          {baseline && <span className="compare-chip" title={`Comparing with ${baseline.name}`}>vs. {baseline.name}
            <button onClick={() => setBaseline(null)} title="Clear compare" aria-label="Clear compare"><Icon name="clear" size={12} /></button></span>}
        </nav>
        <div className="tgroup right">
          <button className={`tbtn${simOn ? ' on' : ''}`} onClick={() => setSim(simOn ? null : {})} aria-pressed={simOn}
            title="Simulation (experimental): S-parameters and line temperature between two ports. Click the start port, then the end port (or drag from one to the other). Esc leaves."><Icon name="simulate" />Simulate<sup className="exp-mark">β</sup></button>
          <button className="tbtn" onClick={() => void copyImage()} disabled={!canCopyImage() || copyState === 'busy'}
            title={canCopyImage() ? 'Copy the wiring diagram to the clipboard as a PNG (publication figure, 200 dpi). Export… → Copy image uses the options chosen there.' : 'This browser cannot put images on the clipboard'}>
            <Icon name={copyState === 'done' ? 'check' : 'copy'} />{copyState === 'done' ? 'Copied' : copyState === 'busy' ? 'Copying…' : 'Copy image'}</button>
          <button className="tbtn primary" onClick={() => setExportOpen(true)} title="SVG / PDF: lab sheet (A4/A3) or journal figure"><Icon name="export" />Export…</button>
        </div>
      </header>
      <div className="main">
        <Palette setup={setup} update={update} />
        <div className={`canvas${simOn ? ' sim-mode' : ''}`} onClickCapture={onSimClick} onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop}
          onMouseMove={(e) => { pointer.current = { x: e.clientX, y: e.clientY, inside: true }; }}
          onMouseLeave={() => { pointer.current = { ...pointer.current, inside: false }; }}>
          <WireActions.Provider value={wireActions}>
           <EditContext.Provider value={update}>
            <ReactFlow
              nodes={rfNodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
              onNodesChange={onNodesChange} onNodeDragStop={onNodeDragStop}
              onConnect={onConnect} onDelete={onDelete} isValidConnection={isValidConnection}
              edgesReconnectable={!simOn} reconnectRadius={reconnectRadius}
              onReconnectStart={onReconnectStart} onReconnect={onReconnect} onReconnectEnd={onReconnectEnd}
              onNodeClick={(_, n) => n.type === 'component' && !n.id.startsWith('ghost:') && setSelection({ kind: 'component', id: n.id })}
              onEdgeClick={(_, e) => !e.id.startsWith('ghost:') && setSelection({ kind: 'connection', id: e.id })}
              onPaneClick={() => setSelection(null)}
              onEdgeContextMenu={onEdgeContextMenu} onNodeContextMenu={onNodeContextMenu}
              onPaneContextMenu={onPaneContextMenu} onMoveStart={closeMenu}
              connectionMode={ConnectionMode.Loose}
              snapToGrid snapGrid={[5, 5]}
              deleteKeyCode={['Delete', 'Backspace']}
              minZoom={0.1} maxZoom={3}
              fitView fitViewOptions={FIT} defaultViewport={EMPTY_VIEW}
              forceColorMode="light"
              proOptions={{ hideAttribution: true }}
            >
              <StageBands stages={setup.stages} />
              <Background variant={BackgroundVariant.Dots} gap={20} size={1} color="rgba(71, 85, 105, .28)" bgColor="transparent" />
              {ui.minimap && (
                <MiniMap pannable zoomable position="bottom-left" ariaLabel="Overview"
                  nodeColor={(n) => (n.data as ComponentNodeData).color ?? '#94a3b8'} nodeBorderRadius={2}
                  maskColor="rgba(241, 245, 249, .7)" />
              )}
              <Panel position="bottom-right" className="zoombar">
                <button onClick={() => zoomOut({ duration: 150 })} title="Zoom out (scroll wheel)" aria-label="Zoom out"><Icon name="minus" /></button>
                <button className="zoompct" onClick={() => zoomTo(1, { duration: 200 })}
                  title="Zoom to 100 %">{zoomPct} %</button>
                <button onClick={() => zoomIn({ duration: 150 })} title="Zoom in (scroll wheel)" aria-label="Zoom in"><Icon name="plus" /></button>
                <span className="zsep" />
                <button onClick={() => fitAll(200)} title="Fit all elements in view" aria-label="Fit view"><Icon name="fit" /></button>
                <button className={ui.minimap ? 'on' : undefined} onClick={() => setUi((u) => ({ ...u, minimap: !u.minimap }))}
                  title={ui.minimap ? 'Hide overview map' : 'Show overview map'} aria-pressed={!!ui.minimap} aria-label="Overview map"><Icon name="map" /></button>
              </Panel>
            </ReactFlow>
           </EditContext.Provider>
          </WireActions.Provider>
          {setup.components.length === 0 && (
            <div className="empty-state">
              <div className="empty-title">Empty setup</div>
              <div>Drag components from the palette onto a temperature stage,<br />then connect their ports by dragging from one port to another.</div>
              <div className="empty-actions">
                <button className="tbtn" onClick={loadExample}><Icon name="example" />Load the example setup</button>
              </div>
            </div>
          )}
          {sim && <style>{simHandleCss(sim)}</style>}
          {sim && !(sim.start && sim.end) && <div className="sim-banner" role="status">
            {sim.start ? <>Simulation: start = <b>{simPortName(sim.start)}</b>. Now click the <b>end</b> port.</>
              : <>Simulation: click the <b>start</b> port, then the <b>end</b> port (e.g. a line input at RT, then the chip). No wire is added.</>}
            <button onClick={() => setSim(null)}>Leave (Esc)</button></div>}
          {sim?.start && sim.end && <Suspense fallback={null}>
            <SimPanel setup={setup} start={sim.start} end={sim.end} onClose={() => setSim(null)}
              onSwap={() => setSim({ start: sim.end, end: sim.start })} portName={simPortName} />
          </Suspense>}
          {menu && <ContextMenu menu={menu} onClose={closeMenu} />}
          {conflict && file && <div className="drop-msg warn live-conflict" role="alert">
            {file.name} was changed on disk, and you have unsaved changes here.
            <button onClick={loadConflict}>Load the file</button>
            <button onClick={() => setConflict(null)} title="Keep the setup shown here; the next Save overwrites the file">Keep mine</button>
          </div>}
          {dropMsg && <div className={`drop-msg${dropMsg.ok ? '' : ' warn'}`} role="status" onClick={() => setDropMsg(null)}>{dropMsg.text}</div>}
        </div>
        <Inspector setup={setup} selection={selection} diff={diff} compareName={baseline?.name} update={update} select={setSelection}
          tagFilter={tagFilter} setTagFilter={setTagFilter} />
      </div>
      <footer className="statusbar">
        <span>{setup.components.length} element{setup.components.length === 1 ? '' : 's'}</span>
        <span>{nWires} wire{nWires === 1 ? '' : 's'}</span>
        {orphanIds.size > 0 && <span className="warn" title="Wires to a port that no longer exists; listed in the setup inspector">{orphanIds.size} orphaned</span>}
        <span>{setup.stages.length} stages</span>
        {(setup.customTypes?.length ?? 0) > 0 && <span>{setup.customTypes!.length} custom type{setup.customTypes!.length === 1 ? '' : 's'}</span>}
        <span className="grow" />
        {file && <span className={dirty ? 'warn' : undefined} title={file.handle ? 'Save (Ctrl+S) writes to this file' : 'Downloaded under this name; Save downloads again'}>
          {file.name}{dirty ? ' · unsaved changes' : ' · saved'}</span>}
        {file?.handle && <span className={live?.error || live?.errors ? 'warn' : 'live'}
          title={`Live: changes made to ${file.name} on disk (e.g. by an agent) appear here within a second, as one undo step.${live ? ` Last change from disk: ${live.at.toLocaleTimeString()}.` : ''}${live?.errors ? ' The file has errors: run npm run check on it.' : ''}`}>
          {live?.error ? `● file on disk ${live.error}` : `● live${live ? ` · reloaded ${live.at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}` : ''}${live?.errors ? ` · ${live.errors} error${live.errors > 1 ? 's' : ''}` : ''}`}</span>}
        <span className={saved && !saved.ok ? 'warn' : undefined}
          title={`The current setup is kept in this browser's storage (${saved?.where === 'localstorage' ? 'localStorage: IndexedDB unavailable' : 'IndexedDB'}) and restored on reload. Use Save to keep a file.${saved ? ` Size ${formatBytes(saved.bytes)}.` : ''}`}>
          {saved ? (saved.ok ? `Autosaved ${saved.at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}` : `Autosave failed (${saved.error ?? 'browser storage full or unavailable'}) — use Save`) : 'Autosave'}
        </span>
      </footer>
      {folderOpen && <DatasheetsFolderDialog onClose={() => setFolderOpen(false)} />}
      {exportOpen && <Suspense fallback={null}><ExportDialog setup={setup} onClose={closeExport} /></Suspense>}
      {fillReq && PdfFillDialog && <Suspense fallback={null}><PdfFillDialog key={fillReq.seq} setup={setup} update={update} req={fillReq} onClose={closeFill} /></Suspense>}
    </div>
  );
}

export default function App() {
  // The autosave is read asynchronously (IndexedDB); the editor starts once it is known.
  const [initial, setInitial] = useState<Setup>();
  useEffect(() => { let live = true; loadInitial().then((s) => { if (live) setInitial(s); }); return () => { live = false; }; }, []);
  if (!initial) return <div className="app-loading">Loading…</div>;
  return <ReactFlowProvider><Editor initial={initial} /></ReactFlowProvider>;
}
