/**
 * Custom React Flow edge for a Setup connection ("wire").
 *
 * - Path: the orthogonal route from the router (layout/route.ts, computed by App from the Setup), drawn with
 *   4-unit rounded corners. While a node is being dragged its Setup position is stale, so a wire whose live end
 *   points no longer match its route falls back to React Flow's smoothstep path until the drop updates the Setup.
 * - Interaction width kept at >= 16 screen px at any zoom, so a wire stays clickable on a fitted overview.
 * - Selected: a round "×" button at the midpoint of the longest segment (constant screen size) deletes it.
 * - Bus wires (DC looms, see wireStyle in model/resolve.ts): heavier earthy stroke plus the schematic bus
 *   convention, a short 45° slash across the wire with the pair count ("12 TP").
 * - Pair wires (one twisted pair, e.g. breakout pair → flux coil): thin, in the DC colour (CSS class "pair").
 * - Cable material colour (data.color, model/materials.ts): only the stroke colour changes, bus/pair shape stays.
 * - Ends sit on the node border (see onBorder), where the symbol leads end.
 * Everything shown here is derived from the Setup document by App; this component holds no state.
 */
import { BaseEdge, EdgeLabelRenderer, getSmoothStepPath, Position, useViewportStore, type Edge, type EdgeProps } from '@xyflow/react';
import { createContext, memo, useContext, type CSSProperties } from 'react';
import type { Pt } from '../layout/geometry';
import { longestSegmentMid, roundedPath } from '../layout/route';
import { PORT_HANDLE_PX } from './nodes';

export interface WireEdgeData extends Record<string, unknown> {
  /** Drawing style from wireStyle (model/resolve.ts): 'pair' = one twisted pair, thin in the DC colour. */
  kind?: 'coax' | 'bus' | 'pair';
  /** Multi-pair DC loom drawn as a bus. */
  bus?: boolean;
  /** Number of twisted pairs (bus only), if known. */
  pairs?: number;
  /** Cable type name · length, if a cable is assigned. */
  cableLabel?: string;
  /** Routed polyline from the source port to the target port (layout/route.ts routeWires). */
  route?: Pt[];
  /** Colour of the cable material (model/materials.ts cableColor); CSS class "material" on the edge uses it. */
  color?: string;
}
export type WireEdgeT = Edge<WireEdgeData, 'wire'>;

/** Actions the edge can trigger; provided by the editor so every edit goes through its update(). */
export const WireActions = createContext<{ remove: (connectionId: string) => void }>({ remove: () => {} });

const SCREEN_HIT_PX = 16;   // minimum clickable width on screen
const X_BUTTON_PX = 18;     // diameter of the delete button on screen

/**
 * React Flow ends an edge on the outer edge of the port handle, i.e. half a handle outside the node border,
 * while the symbol leads end on the border. Move the end point back onto the border (= the port position of
 * layout/geometry.ts portPosition), so wire and lead meet without a gap.
 */
function onBorder(x: number, y: number, pos: Position): [number, number] {
  const h = PORT_HANDLE_PX / 2;
  switch (pos) {
    case Position.Top: return [x, y + h];
    case Position.Bottom: return [x, y - h];
    case Position.Left: return [x + h, y];
    case Position.Right: return [x - h, y];
    default: return [x, y];
  }
}

/** Route end points may differ from React Flow's handle positions by rounding (route: 0.1) and measurement. */
const END_TOL = 1;
const near = (p: Pt, x: number, y: number) => Math.abs(p.x - x) <= END_TOL && Math.abs(p.y - y) <= END_TOL;

/**
 * The route with its ends moved exactly onto the live port positions (keeping the end segments orthogonal),
 * or undefined when it does not belong to these end points (node being dragged, or no route).
 */
function fitRoute(route: Pt[] | undefined, sx: number, sy: number, tx: number, ty: number): Pt[] | undefined {
  if (!route || route.length < 2 || !near(route[0], sx, sy) || !near(route[route.length - 1], tx, ty)) return undefined;
  const pts = route.map((p) => ({ ...p }));
  const snap = (end: number, next: number, x: number, y: number) => {
    const e = pts[end], n = pts[next];
    if (e.x === n.x) n.x = x; else if (e.y === n.y) n.y = y;
    e.x = x; e.y = y;
  };
  // One straight segment: between the two live ports (aligned ports are equal; anything else is < END_TOL off).
  if (pts.length === 2) return [{ x: sx, y: sy }, { x: tx, y: ty }];
  snap(0, 1, sx, sy);
  snap(pts.length - 1, pts.length - 2, tx, ty);
  return pts;
}

export const WireEdge = memo(function WireEdge(props: EdgeProps<WireEdgeT>) {
  const { id, sourcePosition, targetPosition, selected, data, deletable, selectable } = props;
  const [sourceX, sourceY] = onBorder(props.sourceX, props.sourceY, sourcePosition);
  const [targetX, targetY] = onBorder(props.targetX, props.targetY, targetPosition);
  const zoom = useViewportStore((s) => s.transform[2]);
  const { remove } = useContext(WireActions);
  const route = fitRoute(data?.route, sourceX, sourceY, targetX, targetY);
  let path: string, mx: number, my: number;
  if (route) {
    path = roundedPath(route, 4);
    ({ x: mx, y: my } = longestSegmentMid(route));
  } else {
    [path, mx, my] = getSmoothStepPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, borderRadius: 4 });
  }

  const hit = Math.max(20, SCREEN_HIT_PX / zoom);
  const showX = !!selected && deletable !== false && selectable !== false;
  const bus = !!data?.bus;
  // Material colour as a CSS variable, so selection / hover / diff styles still win (styles.css).
  const ink = data?.color ? ({ '--wire-color': data.color } as CSSProperties) : undefined;
  // Side labels start to the right of the midpoint; when the × button is shown they clear it.
  const side = showX ? (X_BUTTON_PX / 2 + 4) / zoom : 7;

  return (
    <>
      <BaseEdge id={id} path={path} interactionWidth={hit} style={ink} />
      {bus && (
        <path d={`M ${mx - 5} ${my + 5} L ${mx + 5} ${my - 5}`} className="wire-bus-slash" style={ink} />
      )}
      {(bus || data?.cableLabel) && (
        <EdgeLabelRenderer>
          <div className="wire-label" style={{ transform: `translate(${mx + side}px, ${my}px) translateY(-50%)` }}>
            {bus && <div className="wire-bus-label">{data?.pairs !== undefined ? `${data.pairs} TP` : 'loom'}</div>}
            {data?.cableLabel && <div className="wire-cable-label">{data.cableLabel}</div>}
          </div>
        </EdgeLabelRenderer>
      )}
      {showX && (
        <EdgeLabelRenderer>
          <button
            className="wire-x nodrag nopan"
            title="Delete connection"
            style={{
              transform: `translate(${mx}px, ${my}px) translate(-50%, -50%) scale(${1 / zoom})`,
              width: X_BUTTON_PX, height: X_BUTTON_PX,
            }}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => { e.stopPropagation(); remove(id); }}
          >×</button>
        </EdgeLabelRenderer>
      )}
    </>
  );
});

export const edgeTypes = { wire: WireEdge };
