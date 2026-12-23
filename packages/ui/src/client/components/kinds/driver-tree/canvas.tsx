// Interactive pan/zoom canvas rendering SVG connectors, centered operator glyphs, node cards, the
// waterfall across the top of a full-page tree, and export-hidden viewport controls.
import type {
  App,
  DriverDatasetState,
  DriverImpactUnits,
  DriverNodeOrigin,
  DriverNodeSplitSpec,
  DriverNodeSplitState,
  ResolvedDriverNode,
  SplitDimension,
} from "@dipper/core/browser";
import {
  ChevronsLeftIcon,
  ChevronsRightIcon,
  ExpandIcon,
  Maximize2Icon,
  Minimize2Icon,
  MinusIcon,
  PlusIcon,
} from "lucide-react";
import { useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { cn } from "../../../../vendor/shadcn/utils.ts";
import { edgePillContent } from "./format.ts";
import {
  layoutDriverTree,
  type JunctionOperator,
  type PositionedEdge,
  type TreeLayout,
} from "./layout.ts";
import { NodeCard, type TreeSurface } from "./node-card.tsx";
import type { SplitControl } from "./split-menu.tsx";
import type { Load } from "../../../data/load.ts";
import { useTreeViewport, type ViewportState } from "./use-viewport.ts";
import { waterfallSteps } from "./waterfall.ts";
import { Waterfall, WATERFALL_RESERVE } from "./waterfall.tsx";

export interface SplitCallbacks {
  readonly app: App;
  readonly canSplitApi: boolean;
  readonly origins: ReadonlyMap<string, DriverNodeOrigin>;
  readonly splits: ReadonlyMap<string, DriverNodeSplitState>;
  readonly dimensionsFor: (dataset: string) => Load<readonly SplitDimension[]> | undefined;
  readonly onOpenDimensions: (dataset: string) => void;
  readonly onSelectSplit: (
    nodeId: string,
    spec: DriverNodeSplitSpec,
    origin: DriverNodeOrigin,
  ) => void;
  readonly onClearSplit: (nodeId: string) => void;
  readonly onRetrySplit: (nodeId: string) => void;
}

export interface DriverTreeCanvasProps {
  readonly root: ResolvedDriverNode;
  readonly impactUnits?: DriverImpactUnits | undefined;
  readonly surface: TreeSurface;
  readonly expandedIds: ReadonlySet<string>;
  readonly allExpanded: boolean;
  readonly selectedNodeId?: string | undefined;
  readonly sparklines: ReadonlyMap<string, DriverDatasetState>;
  readonly isFullscreen?: boolean | undefined;
  readonly onToggleFullscreen?: ((button: HTMLElement) => void) | undefined;
  readonly onSelectNode: (nodeId: string) => void;
  readonly onToggleExpand: (nodeId: string) => void;
  readonly onToggleExpandAll: () => void;
  readonly onRetryDataset: (dataset: string) => void;
  readonly onRequestSparkline: (dataset: string) => void;
  readonly askableNodeIds?: ReadonlySet<string> | undefined;
  readonly onAskAboutNode?: ((nodeId: string) => void) | undefined;
  readonly splitCallbacks?: SplitCallbacks | undefined;
  readonly className?: string | undefined;
}

const OPERATOR_LABEL: Readonly<Record<JunctionOperator, string>> = {
  "+": "Sum of drivers",
  "-": "Added and subtracted drivers",
  "×": "Product of drivers",
  "÷": "Quotient of drivers",
  ƒ: "Formula over drivers",
  "~": "Directional drivers",
};

function OperatorGlyph({ operator }: { readonly operator: JunctionOperator }): ReactNode {
  return (
    <svg
      viewBox="0 0 12 12"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      className="size-2.5 shrink-0"
      aria-hidden="true"
    >
      {operator === "+" ? <path d="M6 2.5V9.5M2.5 6H9.5" /> : null}
      {operator === "-" ? <path d="M2.5 6H9.5" /> : null}
      {operator === "×" ? <path d="M3.2 3.2L8.8 8.8M8.8 3.2L3.2 8.8" /> : null}
      {operator === "÷" ? <path d="M2.5 6H9.5M6 3.3H6.01M6 8.7H6.01" /> : null}
      {operator === "ƒ" ? (
        <path d="M8.8 2.4C7.4 2 6.5 2.8 6.3 4.2L5.5 8.6C5.3 9.9 4.5 10.3 3.3 9.9M4.1 5.4H8.1" />
      ) : null}
      {operator === "~" ? <path d="M2.2 6.3C3.6 4.2 4.9 4.2 6 6C7.1 7.8 8.4 7.8 9.8 5.7" /> : null}
    </svg>
  );
}

function edgeStroke(
  edge: PositionedEdge,
  root: ResolvedDriverNode,
  impactUnits: DriverImpactUnits | undefined,
): { readonly className: string; readonly width: number } {
  const { child } = edge;
  const pill = edgePillContent(edge.parent, child, { root, impactUnits });
  if (pill?.emphasized === true) {
    return {
      className: pill.sentiment === "good" ? "stroke-good/55" : "stroke-bad/55",
      width: 2.2,
    };
  }
  if (child.isPrimaryDriver) {
    return { className: "stroke-line-strong", width: 2 };
  }
  return { className: "stroke-line-strong/80", width: 1.5 };
}

function TreeEdgesLayer({
  layout,
  root,
  impactUnits,
}: {
  readonly layout: TreeLayout;
  readonly root: ResolvedDriverNode;
  readonly impactUnits?: DriverImpactUnits | undefined;
}): ReactNode {
  return (
    <svg
      width={layout.bounds.width}
      height={layout.bounds.height}
      className="pointer-events-none absolute inset-0 overflow-visible"
      aria-hidden="true"
    >
      {layout.junctions.map((junction) => (
        <path
          key={junction.id}
          d={junction.stemPath}
          fill="none"
          className="stroke-line-strong"
          strokeWidth={1.5}
          strokeLinecap="round"
        />
      ))}
      {layout.edges.map((edge) => {
        const stroke = edgeStroke(edge, root, impactUnits);
        return (
          <path
            key={edge.id}
            d={edge.path}
            fill="none"
            className={stroke.className}
            strokeWidth={stroke.width}
            strokeLinecap="round"
            strokeDasharray={edge.parent.node.relation === "directional" ? "4 4" : undefined}
          />
        );
      })}
    </svg>
  );
}

const CTL_BTN =
  "flex size-7 items-center justify-center rounded-md text-fg-2 outline-none hover:bg-hover hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring";

function ZoomControls({
  zoom,
  onZoomBy,
  onResetZoom,
  onFit,
}: {
  readonly zoom: number;
  readonly onZoomBy: (factor: number) => void;
  readonly onResetZoom: () => void;
  readonly onFit: () => void;
}): ReactNode {
  return (
    <>
      <button
        type="button"
        aria-label="Zoom out"
        title="Zoom out"
        onClick={() => {
          onZoomBy(1 / 1.18);
        }}
        className={CTL_BTN}
      >
        <MinusIcon className="size-3.5" aria-hidden="true" />
      </button>

      <button
        type="button"
        onClick={onResetZoom}
        title="Reset to 100%"
        className="h-7 min-w-11 rounded-md px-1.5 text-[12px] font-medium text-fg-2 tabular-nums outline-none hover:bg-hover hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring"
      >
        {`${String(Math.round(zoom * 100))}%`}
      </button>

      <button
        type="button"
        aria-label="Zoom in"
        title="Zoom in"
        onClick={() => {
          onZoomBy(1.18);
        }}
        className={CTL_BTN}
      >
        <PlusIcon className="size-3.5" aria-hidden="true" />
      </button>

      <button
        type="button"
        onClick={onFit}
        title="Fit tree to view"
        className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12px] font-medium text-fg-2 outline-none hover:bg-hover hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring"
      >
        <Maximize2Icon className="size-3.5" aria-hidden="true" />
        <span>Fit</span>
      </button>
    </>
  );
}

function ExpandAllButton({
  allExpanded,
  onToggleExpandAll,
}: {
  readonly allExpanded: boolean;
  readonly onToggleExpandAll: () => void;
}): ReactNode {
  return (
    <button
      type="button"
      onClick={onToggleExpandAll}
      title={allExpanded ? "Collapse to overview" : "Expand all drivers"}
      className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[12px] font-medium text-fg-2 outline-none hover:bg-hover hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring"
    >
      {allExpanded ? (
        <>
          <ChevronsLeftIcon className="size-3.5" aria-hidden="true" />
          <span>Overview</span>
        </>
      ) : (
        <>
          <ChevronsRightIcon className="size-3.5" aria-hidden="true" />
          <span>Expand all</span>
        </>
      )}
    </button>
  );
}

function FullscreenButton({
  isFullscreen,
  onToggleFullscreen,
}: {
  readonly isFullscreen?: boolean | undefined;
  readonly onToggleFullscreen: (button: HTMLElement) => void;
}): ReactNode {
  return (
    <>
      <span className="h-4 w-px bg-border" aria-hidden="true" />
      <button
        type="button"
        onClick={(event) => {
          onToggleFullscreen(event.currentTarget);
        }}
        aria-label={isFullscreen === true ? "Exit full view" : "Expand full view"}
        title={isFullscreen === true ? "Exit full view" : "Expand full view"}
        className={CTL_BTN}
      >
        {isFullscreen === true ? (
          <Minimize2Icon className="size-3.5" aria-hidden="true" />
        ) : (
          <ExpandIcon className="size-3.5" aria-hidden="true" />
        )}
      </button>
    </>
  );
}

function ViewportControls({
  zoom,
  allExpanded,
  isFullscreen,
  onToggleExpandAll,
  onZoomBy,
  onResetZoom,
  onFit,
  onToggleFullscreen,
}: {
  readonly zoom: number;
  readonly allExpanded: boolean;
  readonly isFullscreen?: boolean | undefined;
  readonly onToggleExpandAll: () => void;
  readonly onZoomBy: (factor: number) => void;
  readonly onResetZoom: () => void;
  readonly onFit: () => void;
  readonly onToggleFullscreen?: ((button: HTMLElement) => void) | undefined;
}): ReactNode {
  return (
    <div
      data-node-interactive="true"
      data-export-hidden="true"
      className="absolute right-4 bottom-4 z-20 flex items-center gap-1 rounded-control border border-border bg-card p-1 shadow-card"
    >
      <ExpandAllButton allExpanded={allExpanded} onToggleExpandAll={onToggleExpandAll} />
      <span className="h-4 w-px bg-border" aria-hidden="true" />
      <ZoomControls zoom={zoom} onZoomBy={onZoomBy} onResetZoom={onResetZoom} onFit={onFit} />
      {onToggleFullscreen !== undefined ? (
        <FullscreenButton isFullscreen={isFullscreen} onToggleFullscreen={onToggleFullscreen} />
      ) : null}
    </div>
  );
}

function TreeOverlayBadges({ layout }: { readonly layout: TreeLayout }): ReactNode {
  return (
    <>
      {layout.junctions.map((junction) => (
        <div
          key={junction.id}
          aria-label={OPERATOR_LABEL[junction.operator]}
          title={OPERATOR_LABEL[junction.operator]}
          className="pointer-events-none absolute flex size-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-line-strong bg-card text-fg-2 shadow-card"
          style={{ left: junction.x, top: junction.y }}
        >
          <OperatorGlyph operator={junction.operator} />
        </div>
      ))}
    </>
  );
}

const MAX_SPLIT_DEPTH = 5;

function isScalarCube(dataset: NonNullable<App["datasets"]>[string] | undefined): boolean {
  if (dataset === undefined || dataset.source === "derived") {
    return false;
  }
  const ungrouped = (dataset.dimensions ?? []).length === 0;
  const unbucketed = dataset.timeDimension?.granularity === undefined;
  return ungrouped && unbucketed && (dataset.measures ?? []).length > 0;
}

function canSplitOrigin(
  app: App,
  origin: DriverNodeOrigin | undefined,
): origin is DriverNodeOrigin {
  return (
    origin !== undefined && !origin.isRolledUpOther && isScalarCube(app.datasets?.[origin.dataset])
  );
}

function splitControlFor(
  node: ResolvedDriverNode,
  splitCallbacks: SplitCallbacks | undefined,
): SplitControl | undefined {
  if (
    splitCallbacks === undefined ||
    !splitCallbacks.canSplitApi ||
    node.status !== "ready" ||
    node.isSynthetic === true ||
    node.depth >= MAX_SPLIT_DEPTH
  ) {
    return undefined;
  }
  const origin = splitCallbacks.origins.get(node.id);
  if (!canSplitOrigin(splitCallbacks.app, origin)) {
    return undefined;
  }
  return {
    active: splitCallbacks.splits.get(node.id)?.spec,
    dimensionsState: splitCallbacks.dimensionsFor(origin.dataset),
    usedDimensions: new Set(origin.slice.map((entry) => entry.member)),
    onOpenDimensions: () => {
      splitCallbacks.onOpenDimensions(origin.dataset);
    },
    onSelectDimension: (spec) => {
      splitCallbacks.onSelectSplit(node.id, spec, origin);
    },
    onClearSplit: () => {
      splitCallbacks.onClearSplit(node.id);
    },
  };
}

function splitErrorParentId(nodeId: string): string | undefined {
  const suffix = "__split__error";
  return nodeId.endsWith(suffix) ? nodeId.slice(0, -suffix.length) : undefined;
}

interface TreeWorldProps {
  readonly layout: TreeLayout;
  readonly root: ResolvedDriverNode;
  readonly impactUnits?: DriverImpactUnits | undefined;
  readonly suppressHover: boolean;
  readonly surface: TreeSurface;
  readonly expandedIds: ReadonlySet<string>;
  readonly selectedNodeId?: string | undefined;
  readonly sparklines: ReadonlyMap<string, DriverDatasetState>;
  readonly onSelectNode: (nodeId: string) => void;
  readonly onToggleExpand: (nodeId: string) => void;
  readonly onRetryDataset: (dataset: string) => void;
  readonly onRequestSparkline: (dataset: string) => void;
  readonly askableNodeIds?: ReadonlySet<string> | undefined;
  readonly onAskAboutNode?: ((nodeId: string) => void) | undefined;
  readonly splitCallbacks?: SplitCallbacks | undefined;
}

function NodeTile({
  item,
  world,
}: {
  readonly item: TreeLayout["nodes"][number];
  readonly world: TreeWorldProps;
}): ReactNode {
  const { node } = item;
  const failedParent = splitErrorParentId(node.id);
  const { splitCallbacks } = world;
  const onAskAbout =
    world.onAskAboutNode !== undefined && world.askableNodeIds?.has(node.id) === true
      ? () => {
          world.onAskAboutNode?.(node.id);
        }
      : undefined;
  const onRetryDataset =
    failedParent !== undefined && splitCallbacks !== undefined
      ? () => {
          splitCallbacks.onRetrySplit(failedParent);
        }
      : world.onRetryDataset;

  return (
    <div className="absolute" style={{ left: item.x, top: item.y }}>
      <NodeCard
        node={node}
        parent={item.parent}
        root={world.root}
        impactUnits={world.impactUnits}
        suppressHover={world.suppressHover}
        surface={world.surface}
        width={item.width}
        height={item.height}
        isSelected={world.selectedNodeId === node.id}
        isExpanded={world.expandedIds.has(node.id)}
        sparkline={world.sparklines.get(node.node.dataset)}
        onSelectNode={world.onSelectNode}
        onToggleExpand={world.onToggleExpand}
        onRetryDataset={onRetryDataset}
        onRequestSparkline={world.onRequestSparkline}
        onAskAbout={onAskAbout}
        splitControl={splitControlFor(node, splitCallbacks)}
      />
    </div>
  );
}

function TreeWorld(world: TreeWorldProps): ReactNode {
  return (
    <>
      <TreeEdgesLayer layout={world.layout} root={world.root} impactUnits={world.impactUnits} />
      <TreeOverlayBadges layout={world.layout} />
      {world.layout.nodes.map((item) => (
        <NodeTile key={item.node.id} item={item} world={world} />
      ))}
    </>
  );
}

function findUnreconciled(node: ResolvedDriverNode): ResolvedDriverNode | undefined {
  if (node.reconciliation?.status === "unreconciled") {
    return node;
  }
  for (const child of node.children) {
    const found = findUnreconciled(child);
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
}

function anchoredSplits(
  splitCallbacks: SplitCallbacks | undefined,
  captureAnchor: (nodeId: string) => void,
): SplitCallbacks | undefined {
  if (splitCallbacks === undefined) {
    return undefined;
  }
  return {
    ...splitCallbacks,
    onSelectSplit: (nodeId, spec, origin) => {
      captureAnchor(nodeId);
      splitCallbacks.onSelectSplit(nodeId, spec, origin);
    },
    onClearSplit: (nodeId) => {
      captureAnchor(nodeId);
      splitCallbacks.onClearSplit(nodeId);
    },
  };
}

function UnreconciledBadge({
  message,
  top,
}: {
  readonly message: string | undefined;
  readonly top: number;
}): ReactNode {
  if (message === undefined) {
    return null;
  }
  return (
    <div
      className="pointer-events-none absolute left-3 z-20 rounded-control border border-border bg-card/95 px-2.5 py-1 text-xs text-fg-2 shadow-card"
      style={{ top: top + 12 }}
    >
      {message}
    </div>
  );
}

/** Holds the tree where the viewport has panned and zoomed it. */
function PannedWorld({
  viewport,
  bounds,
  children,
}: {
  readonly viewport: ViewportState;
  readonly bounds: TreeLayout["bounds"];
  readonly children: ReactNode;
}): ReactNode {
  const { x, y, zoom } = viewport.transform;
  return (
    <div
      className={cn(
        "absolute top-0 left-0 origin-top-left will-change-transform",
        viewport.animateTransform
          ? "transition-transform duration-200 ease-out motion-reduce:transition-none"
          : "",
      )}
      style={{
        width: bounds.width,
        height: bounds.height,
        transform: `translate(${String(x)}px, ${String(y)}px) scale(${String(zoom)})`,
      }}
    >
      {children}
    </div>
  );
}

/** The waterfall needs the page's width, so a tree in a dashboard well shows it in full view only. */
function useWaterfallSteps(
  root: ResolvedDriverNode,
  surface: TreeSurface,
): ReturnType<typeof waterfallSteps> {
  return useMemo(() => (surface === "page" ? waterfallSteps(root) : undefined), [root, surface]);
}

/** Expand all and Overview change the whole tree's size, so the next layout shows all of it again. */
function useRefitAfter(
  action: () => void,
  fitToView: (animate: boolean) => boolean,
  layout: TreeLayout,
): () => void {
  const refitRef = useRef(false);
  useLayoutEffect(() => {
    if (refitRef.current) {
      refitRef.current = false;
      fitToView(true);
    }
  }, [fitToView, layout]);
  return () => {
    refitRef.current = true;
    action();
  };
}

export function DriverTreeCanvas(props: DriverTreeCanvasProps): ReactNode {
  const { root, surface, allExpanded, isFullscreen, onToggleFullscreen, onToggleExpandAll } = props;

  const containerRef = useRef<HTMLDivElement>(null);
  const layout = useMemo(() => layoutDriverTree(root), [root]);
  const steps = useWaterfallSteps(root, surface);
  const topReserve = steps === undefined ? 0 : WATERFALL_RESERVE;
  const viewport = useTreeViewport(containerRef, layout, surface, topReserve);
  const unreconciled = useMemo(() => findUnreconciled(root), [root]);
  const toggleExpandAll = useRefitAfter(onToggleExpandAll, viewport.fitToView, layout);

  const handleToggleExpand = (nodeId: string): void => {
    viewport.captureAnchor(nodeId);
    props.onToggleExpand(nodeId);
  };
  const splitCallbacks = anchoredSplits(props.splitCallbacks, viewport.captureAnchor);

  return (
    <div
      ref={containerRef}
      onPointerDown={viewport.handlePointerDown}
      className={cn(
        "relative overflow-hidden select-none",
        surface === "page" ? "bg-background" : "rounded-control bg-sunken",
        viewport.dragging ? "cursor-grabbing" : "cursor-grab",
        props.className,
      )}
    >
      {steps === undefined ? null : (
        <Waterfall
          root={root}
          steps={steps}
          selectedNodeId={props.selectedNodeId}
          onSelectNode={props.onSelectNode}
        />
      )}
      <UnreconciledBadge message={unreconciled?.reconciliation?.message} top={topReserve} />

      <PannedWorld viewport={viewport} bounds={layout.bounds}>
        <TreeWorld
          {...props}
          layout={layout}
          suppressHover={viewport.panning}
          onToggleExpand={handleToggleExpand}
          splitCallbacks={splitCallbacks}
        />
      </PannedWorld>

      <ViewportControls
        zoom={viewport.transform.zoom}
        allExpanded={allExpanded}
        isFullscreen={isFullscreen}
        onToggleExpandAll={toggleExpandAll}
        onZoomBy={viewport.zoomBy}
        onResetZoom={viewport.resetZoomToOne}
        onFit={() => {
          viewport.fitToView(true);
        }}
        onToggleFullscreen={onToggleFullscreen}
      />
    </div>
  );
}
