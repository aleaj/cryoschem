import { Handle, Position, useReactFlow, useUpdateNodeInternals, type Node, type NodeProps } from '@xyflow/react';
import { createContext, memo, useContext, useEffect, useRef, type CSSProperties, type PointerEvent as RPointerEvent } from 'react';
import { cornerDragScale, estLabelWidth, PORT_LABEL_FONT, scaleAnchored, TERM_GLYPH, terminationReach, type PortLabelPlacement, type TerminationGlyph } from '../layout/geometry';
import type { PortDef, Setup } from '../model/types';
import type { ChangeKind } from '../model/diff';
import { SymbolSvg, TerminationMark } from '../symbols/Symbol';

/**
 * Diameter of a port handle (screen-independent canvas px). Handles are centred on the node border, so React
 * Flow reports an edge end half of this outside the border; WireEdge moves it back. Also sets the CSS size
 * (custom property --port-handle on the node).
 */
export const PORT_HANDLE_PX = 7;

export interface ComponentNodeData extends Record<string, unknown> {
  symbol: string;
  flip: boolean;
  /** Mirrored left ↔ right (then `handles` gives the drawn port sides). */
  flipH?: boolean;
  width: number;
  /** Box height (layout/geometry.ts nodeHeight); 44 when absent. */
  height?: number;
  /** Unrotated, unscaled box the symbol is drawn in (layout/geometry.ts baseSize); defaults: width / height. */
  baseWidth?: number;
  baseHeight?: number;
  /** Instance.rotation (clockwise degrees, after flip) and Instance.scale; the symbol is transformed about the box centre. */
  rotation?: number;
  scale?: number;
  /** Ports with display names applied (model/resolve.ts portsOf), type sides: what the symbol draws. */
  ports: PortDef[];
  /** Ports in the placed box (layout/geometry.ts placedPorts: side after flip + rotation); defaults to `ports` with flip. */
  handles?: PortDef[];
  /** Port names and where to write them (layout/geometry.ts portLabelLayout). */
  portLabels?: PortLabelPlacement[];
  /** 50 Ω terminations on ports, placed frame (layout/geometry.ts terminationGlyphs); undefined when none. */
  terminations?: TerminationGlyph[];
  title?: string;
  summary: string;
  partName?: string;
  serial?: string;
  hasData: boolean;
  diff?: ChangeKind;
  ghost?: boolean;
  /** Custom symbol markup (user .svg); replaces the built-in glyph. Sanitised at render time. */
  svg?: string;
  /** Colour of the element's first tag (model/tags.ts tagColor); the symbol is drawn in it, the text stays dark. */
  color?: string;
  /** One colour and name per tag (sorted by name); small dots next to the element show up to MAX_TAG_DOTS. */
  tagColors?: string[];
  tagNames?: string[];
  /** Dimmed by the tag highlight filter (view only). */
  dim?: boolean;
  /** Names of the PDFs attached to the element or its part (paperclip badge); undefined when none. */
  attachments?: string[];
  /** A file is being dragged over this element (drop to attach). */
  dropTarget?: boolean;
}
const MAX_TAG_DOTS = 4;
export type ComponentNodeT = Node<ComponentNodeData, 'component'>;


const SIDE: Record<PortDef['side'], Position> = { top: Position.Top, bottom: Position.Bottom, left: Position.Left, right: Position.Right };
const FLIPPED: Record<PortDef['side'], PortDef['side']> = { top: 'bottom', bottom: 'top', left: 'left', right: 'right' };

/** Port names as SVG text over the node box (same placement as the exporter, see portLabelLayout). */
function PortLabels({ labels, width, height }: { labels: PortLabelPlacement[]; width: number; height: number }) {
  return (
    <svg className="plabels" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden>
      {labels.map((l) => (
        <text key={l.port} x={l.x} y={l.y} dy="0.35em" textAnchor={l.anchor} fontSize={PORT_LABEL_FONT}
          className={l.inside ? 'plabel inside' : 'plabel'}
          transform={l.rotate ? `rotate(${l.rotate} ${l.x} ${l.y})` : undefined}>{l.text}</text>
      ))}
    </svg>
  );
}

/** 50 Ω termination marks on ports, drawn outside the box (same glyph and placement as the exporter). */
function TerminationMarks({ glyphs, width, height }: { glyphs: TerminationGlyph[]; width: number; height: number }) {
  return (
    <svg className="tmarks" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden>
      {glyphs.map((g) => <TerminationMark key={g.port} side={g.side} x={g.x} y={g.y} k={g.k} dims={TERM_GLYPH} />)}
    </svg>
  );
}

/**
 * The symbol in its base box, rotated / scaled about the box centre into the placed box (data.width × H).
 * Strokes are divided by the scale so a scaled element keeps the line weight of the rest of the drawing.
 */
function symbolIn(data: ComponentNodeData, H: number) {
  const bw = data.baseWidth ?? data.width, bh = data.baseHeight ?? H;
  const rot = data.rotation ?? 0, sc = data.scale ?? 1;
  const sym = (
    <SymbolSvg symbol={data.symbol} flip={data.flip} flipH={data.flipH} size={44} width={bw} height={bh} svg={data.svg}
      portCount={data.ports.length} ports={data.ports} strokeScale={sc !== 1 ? 1 / sc : undefined} />
  );
  if (!rot && sc === 1) return sym;
  return (
    <div className="csym" style={{ left: (data.width - bw) / 2, top: (H - bh) / 2, width: bw, height: bh, transform: `rotate(${rot}deg) scale(${sc})` }}>
      {sym}
    </div>
  );
}

/** The editor's `update(fn, coalesceKey)` (App.tsx), for the corner scale handles. */
export const EditContext = createContext<((fn: (s: Setup) => Setup, coalesce?: string) => void) | null>(null);

const CORNERS = [
  { c: 'nw', sx: -1, sy: -1 }, { c: 'ne', sx: 1, sy: -1 }, { c: 'sw', sx: -1, sy: 1 }, { c: 'se', sx: 1, sy: 1 },
] as const;
let dragSerial = 0;

interface CornerDrag { x: number; y: number; zoom: number; k0: number; w0: number; h0: number; sx: number; sy: number; key: string; last: (() => void) | null; timer: number }

/**
 * Corner handles of the selected element: drag = uniform scale about the opposite corner (Shift: steps of 0.25),
 * double-click = back to 1×. The whole drag is one undo step: every move passes the same coalesce key to `update`,
 * and a keep-alive repeats the (idempotent) edit while the pointer rests so the 1 s merge window never lapses.
 */
function ScaleHandles({ id, width, height, scale }: { id: string; width: number; height: number; scale: number }) {
  const edit = useContext(EditContext);
  const rf = useReactFlow();
  const drag = useRef<CornerDrag | null>(null);
  useEffect(() => () => { if (drag.current) window.clearInterval(drag.current.timer); }, []);
  if (!edit) return null;
  const apply = (sx: number, sy: number, k: number, key: string) => () => edit((s) => scaleAnchored(s, id, k, sx < 0 ? 1 : 0, sy < 0 ? 1 : 0), key);
  const down = (e: RPointerEvent<HTMLDivElement>, sx: number, sy: number) => {
    if (e.button !== 0) return;
    e.stopPropagation(); e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, zoom: rf.getZoom(), k0: scale, w0: width, h0: height, sx, sy, key: `scale:${id}:${++dragSerial}`, last: null, timer: 0 };
  };
  const move = (e: RPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const k = cornerDragScale(d.k0, d.w0, d.h0, d.sx, d.sy, (e.clientX - d.x) / d.zoom, (e.clientY - d.y) / d.zoom, e.shiftKey ? 0.25 : undefined);
    d.last = apply(d.sx, d.sy, k, d.key);
    d.last();
    if (!d.timer) d.timer = window.setInterval(() => drag.current?.last?.(), 400);
  };
  const up = (e: RPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    window.clearInterval(d.timer);
    drag.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
  };
  return (
    <>
      {CORNERS.map(({ c, sx, sy }) => (
        <div key={c} className={`scale-handle nodrag nopan ${c}`} title="Drag to scale (Shift: steps of 0.25); double-click: 1×"
          onPointerDown={(e) => down(e, sx, sy)} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
          onDoubleClick={(e) => { e.stopPropagation(); apply(sx, sy, 1, `scale:${id}:reset`)(); }} />
      ))}
    </>
  );
}

export const ComponentNode = memo(function ComponentNode({ id, data, selected }: NodeProps<ComponentNodeT>) {
  // React Flow measures handle positions only when the node's size changes. Rotating a square box (or by 180°)
  // or flipping moves the handles without resizing it: ask for a re-measure whenever the handle layout changes.
  const updateNodeInternals = useUpdateNodeInternals();
  const handleKey = (data.handles ?? data.ports).map((p) => `${p.id}:${p.side}:${p.offset ?? 0.5}`).join() + (data.flip ? ':f' : '') + (data.flipH ? ':h' : '');
  useEffect(() => { updateNodeInternals(id); }, [id, handleKey, updateNodeInternals]);
  const cls =['cnode', selected ? 'sel' : '', data.diff ? `diff-${data.diff}` : '', data.ghost ? 'ghost' : '', data.dim && !selected ? 'dim' : '', data.color ? 'coloured' : '', data.dropTarget ? 'droptarget' : ''].filter(Boolean).join(' ');
  const H = data.height ?? 44;
  const labels = data.portLabels ?? [];
  // Names written outside on the right side push the element's text label further right.
  const terms = data.terminations ?? [];
  const termRight = terminationReach(terms, 'right');
  // (a name starts 2.5 right of the box, or past a termination glyph: geometry.portLabelLayout)
  const rightText = Math.max(termRight ? termRight + 2 : 0, ...labels.filter((l) => !l.inside && l.side === 'right' && !l.rotate).map((l) => l.x - data.width + estLabelWidth(l.text) + 0.5));
  const terminated = new Set(terms.map((g) => g.port));
  const style = { width: data.width, height: H, '--port-handle': `${PORT_HANDLE_PX}px`, ...(data.color ? { '--node-ink': data.color } : {}) } as CSSProperties;
  return (
    <div className={cls} style={style}>
      {symbolIn(data, H)}
      {terms.length > 0 && <TerminationMarks glyphs={terms} width={data.width} height={H} />}
      {labels.length > 0 && <PortLabels labels={labels} width={data.width} height={H} />}
      {(data.handles ?? data.ports).map((p) => {
        const side = data.handles ? p.side : data.flip ? FLIPPED[p.side] : p.side;
        const off = `${(p.offset ?? 0.5) * 100}%`;
        const pos = side === 'top' || side === 'bottom' ? { left: off } : { top: off };
        const name = p.label ? `${p.label} (port ${p.id})` : `port ${p.id}`;
        // A terminated port takes no wire (model/terminations.ts); it can still be picked in simulation mode (click).
        return terminated.has(p.id) ? (
          <Handle key={p.id} id={p.id} type="source" position={SIDE[side]} style={pos} className="port terminated"
            isConnectable={false} title={`${name}: 50 Ω termination (remove it to wire this port)`} />
        ) : (
          <Handle key={p.id} id={p.id} type="source" position={SIDE[side]} style={pos} className="port" title={name} />
        );
      })}
      <div className="clabel" style={rightText ? { left: `calc(100% + ${6 + rightText}px)` } : undefined}>
        {data.title && <div className="ctitle">{data.title}</div>}
        {data.summary && <div className="csum">{data.summary}</div>}
        {data.partName && <div className="cpart">{data.partName}</div>}
        {data.serial && <div className="cser">SN {data.serial}</div>}
      </div>
      {selected && !data.ghost && <ScaleHandles id={id} width={data.width} height={H} scale={data.scale ?? 1} />}
      {data.tagColors && data.tagColors.length > 0 && (
        <div className="tagdots" title={`Tags: ${data.tagNames?.join(', ')}`} aria-label={`Tags: ${data.tagNames?.join(', ')}`}>
          {data.tagColors.slice(0, MAX_TAG_DOTS).map((c, i) => <span key={i} style={{ background: c }} />)}
          {data.tagColors.length > MAX_TAG_DOTS && <em>+{data.tagColors.length - MAX_TAG_DOTS}</em>}
        </div>
      )}
      {data.hasData && <div className="dataflag" title="Has S-parameter data">S</div>}
      {data.attachments && (
        <div className="clipflag" title={`Attached: ${data.attachments.join(', ')}`} aria-label={`${data.attachments.length} attachment(s)`}>
          <svg width="9" height="11" viewBox="0 0 9 11" aria-hidden><path d="M6.5 3.2v4.3a2 2 0 0 1-4 0V2.6a1.3 1.3 0 0 1 2.6 0v4.6a.6.6 0 0 1-1.2 0V3.4" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" /></svg>
          {data.attachments.length > 1 && <span>{data.attachments.length}</span>}
        </div>
      )}
    </div>
  );
});

export const nodeTypes = { component: ComponentNode };
