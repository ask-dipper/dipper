// Layered Columns lineage explorer: horizontal scrollable layer columns with clipped SVG
// Bezier connectors, click-to-inspect trace highlighting, search, and freshness propagation.
import {
  LINEAGE_LAYER_LABEL,
  LINEAGE_LAYER_ORDER,
  propagateStaleness,
  traceConnected,
  type LineageEdge,
  type LineageGraph,
  type LineageLayer,
  type LineageNode,
} from "@dipper/core/browser";
import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { cn } from "../../../../vendor/shadcn/utils.ts";
import type { Clock } from "../../../data/clock.ts";
import { LineageCard } from "./lineage-card.tsx";
import { LineageControls, type ExploreScope } from "./lineage-controls.tsx";
import { LineageInspector } from "./lineage-inspector.tsx";
import { LayerIcon } from "./lineage-labels.tsx";
import { useConnectors, type MeasuredPath } from "./use-connectors.ts";

export interface LineageExplorerProps {
  readonly graph: LineageGraph;
  readonly focusId: string;
  readonly clock?: Clock | undefined;
  readonly initialScope?: ExploreScope | undefined;
  readonly initialShowFreshness?: boolean | undefined;
  readonly onFocusNode: (node: LineageNode) => void;
  readonly onOpenNode: (node: LineageNode) => void;
  readonly onRefresh?: (() => void) | undefined;
}

function groupNodes(nodes: readonly LineageNode[]): readonly {
  readonly group: string;
  readonly items: readonly LineageNode[];
}[] {
  const byGroup = new Map<string, LineageNode[]>();
  for (const node of nodes) {
    const bucket = byGroup.get(node.group) ?? [];
    bucket.push(node);
    byGroup.set(node.group, bucket);
  }
  return [...byGroup.entries()].map(([group, items]) => ({ group, items }));
}

function matchesQuery(node: LineageNode, query: string): boolean {
  if (query === "") {
    return true;
  }
  const fields = [node.title, node.name, node.group, node.description ?? ""];
  return fields.some((field) => field.toLowerCase().includes(query));
}

function buildColumns(nodes: readonly LineageNode[]) {
  const byLayer = new Map<LineageLayer, LineageNode[]>();
  for (const node of nodes) {
    const bucket = byLayer.get(node.layer) ?? [];
    bucket.push(node);
    byLayer.set(node.layer, bucket);
  }
  return LINEAGE_LAYER_ORDER.map((layer) => ({
    layer,
    label: LINEAGE_LAYER_LABEL[layer],
    nodes: byLayer.get(layer) ?? [],
  })).filter((col) => col.nodes.length > 0);
}

// One neutral wire colour in both scopes: a trace shows by weight and opacity, amber means stale.
function edgeStrokeClass({
  isStale,
  inSelection,
  hasSelection,
}: {
  readonly isStale: boolean;
  readonly inSelection: boolean;
  readonly hasSelection: boolean;
}): string {
  if (isStale) {
    return "stroke-warning";
  }
  return hasSelection && inSelection ? "stroke-foreground" : "stroke-fg-3";
}

function EdgeLayer({
  paths,
  clipPath,
  showFreshness,
  staleEdgeIds,
  hasSelection,
  activeEdgeIds,
}: {
  readonly paths: readonly MeasuredPath[];
  readonly clipPath: string | undefined;
  readonly showFreshness: boolean;
  readonly staleEdgeIds: ReadonlySet<string>;
  readonly hasSelection: boolean;
  readonly activeEdgeIds: ReadonlySet<string>;
}): ReactNode {
  return (
    <svg
      aria-hidden="true"
      style={clipPath === undefined ? undefined : { clipPath }}
      className="pointer-events-none absolute inset-0 z-0 h-full w-full overflow-visible"
    >
      {paths.map((item) => {
        const isStale = showFreshness && staleEdgeIds.has(item.edge.id);
        const inSelection = !hasSelection || activeEdgeIds.has(item.edge.id);
        const strokeClass = edgeStrokeClass({ isStale, inSelection, hasSelection });
        const opacity = inSelection ? (isStale ? "opacity-95" : "opacity-80") : "opacity-30";
        return (
          <path
            key={item.id}
            d={item.d}
            fill="none"
            className={cn(strokeClass, "transition-opacity duration-150", opacity)}
            strokeWidth={isStale || (hasSelection && inSelection) ? 2 : 1.4}
            strokeLinecap="round"
          />
        );
      })}
    </svg>
  );
}

function neighborCounts(edges: readonly LineageEdge[], nodeId: string | undefined) {
  if (nodeId === undefined) {
    return { upstream: 0, downstream: 0 };
  }
  return {
    upstream: edges.filter((edge) => edge.to === nodeId).length,
    downstream: edges.filter((edge) => edge.from === nodeId).length,
  };
}

interface ColumnRenderProps {
  readonly focusId: string;
  readonly selectedId: string | undefined;
  readonly scope: ExploreScope;
  readonly hasSelection: boolean;
  readonly activeNodeIds: ReadonlySet<string>;
  readonly showFreshness: boolean;
  readonly stalePathNodeIds: ReadonlySet<string>;
  readonly clock: Clock | undefined;
  readonly registerCard: (id: string, el: HTMLElement | null) => void;
  readonly onSelect: (id: string) => void;
  readonly onFocus: (node: LineageNode) => void;
}

function ColumnGroup({
  group,
  items,
  showHeader,
  render,
}: {
  readonly group: string;
  readonly items: readonly LineageNode[];
  readonly showHeader: boolean;
  readonly render: ColumnRenderProps;
}): ReactNode {
  return (
    <div className="flex flex-col gap-1.5">
      {showHeader ? <p className="px-1 text-[11px] font-medium text-fg-3">{group}</p> : null}
      {items.map((node) => {
        const inTrace = render.activeNodeIds.has(node.id);
        const isDimmed = render.scope === "all" ? !inTrace : render.hasSelection && !inTrace;
        const isSourceUnhealthy =
          node.freshness?.status === "stale" || node.freshness?.status === "failed";
        return (
          <LineageCard
            key={node.id}
            node={node}
            isFocus={node.id === render.focusId}
            isSelected={node.id === render.selectedId}
            isDimmed={isDimmed}
            showFreshness={render.showFreshness}
            isDownstreamStale={
              render.showFreshness && !isSourceUnhealthy && render.stalePathNodeIds.has(node.id)
            }
            clock={render.clock}
            registerCard={render.registerCard}
            onSelect={render.onSelect}
            onFocus={render.onFocus}
          />
        );
      })}
    </div>
  );
}

function ColumnList({
  col,
  registerColBody,
  onColumnScroll,
  render,
}: {
  readonly col: {
    readonly layer: LineageLayer;
    readonly label: string;
    readonly nodes: readonly LineageNode[];
  };
  readonly registerColBody: (layer: LineageLayer, el: HTMLElement | null) => void;
  readonly onColumnScroll: () => void;
  readonly render: ColumnRenderProps;
}): ReactNode {
  const groups = groupNodes(col.nodes);
  const showHeaders = groups.length > 1 || col.layer === "consumer";

  return (
    <section aria-label={col.label} className="relative z-10 flex w-[212px] shrink-0 flex-col">
      <header className="flex shrink-0 items-center justify-between px-1 pb-2 text-[12.5px] font-semibold text-fg-2">
        <span className="inline-flex items-center gap-1.5">
          <LayerIcon layer={col.layer} />
          <span>{col.label}</span>
        </span>
        <span className="tabular-nums">{col.nodes.length}</span>
      </header>

      <div
        ref={(el) => {
          registerColBody(col.layer, el);
        }}
        onScroll={onColumnScroll}
        className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-y-contain pr-1 pb-2"
      >
        {groups.map((grp) => (
          <ColumnGroup
            key={grp.group}
            group={grp.group}
            items={grp.items}
            showHeader={showHeaders}
            render={render}
          />
        ))}
      </div>
    </section>
  );
}

function NoMatches({
  search,
  scope,
  onSearch,
  onScope,
}: {
  readonly search: string;
  readonly scope: ExploreScope;
  readonly onSearch: (next: string) => void;
  readonly onScope: (next: ExploreScope) => void;
}): ReactNode {
  const ghost =
    "inline-flex h-8 items-center rounded-control px-3 text-[12.5px] font-medium text-foreground outline-none hover:bg-hover focus-visible:ring-[3px] focus-visible:ring-ring";
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-[13px] text-fg-2">
      <p>
        {scope === "connected"
          ? `Nothing connected to this item matches “${search}”.`
          : `No items match “${search}”.`}
      </p>
      <div className="flex items-center gap-1">
        {scope === "connected" ? (
          <button
            type="button"
            className={ghost}
            onClick={() => {
              onScope("all");
            }}
          >
            Search the whole stack
          </button>
        ) : null}
        <button
          type="button"
          className={ghost}
          onClick={() => {
            onSearch("");
          }}
        >
          Clear search
        </button>
      </div>
    </div>
  );
}

function ExplorerCanvas({
  columns,
  search,
  onSearch,
  onScope,
  overlay,
  innerRef,
  registerColBody,
  onColumnScroll,
  staleEdgeIds,
  activeEdgeIds,
  render,
}: {
  readonly columns: ReturnType<typeof buildColumns>;
  readonly search: string;
  readonly onSearch: (next: string) => void;
  readonly onScope: (next: ExploreScope) => void;
  readonly overlay: ReturnType<typeof useConnectors>["overlay"];
  readonly innerRef: ReturnType<typeof useConnectors>["innerRef"];
  readonly registerColBody: (layer: LineageLayer, el: HTMLElement | null) => void;
  readonly onColumnScroll: () => void;
  readonly staleEdgeIds: ReadonlySet<string>;
  readonly activeEdgeIds: ReadonlySet<string>;
  readonly render: ColumnRenderProps;
}): ReactNode {
  if (columns.length === 0) {
    return <NoMatches search={search} scope={render.scope} onSearch={onSearch} onScope={onScope} />;
  }
  return (
    <div ref={innerRef} className="relative flex h-full min-w-max items-stretch gap-8 px-4 py-3">
      <EdgeLayer
        paths={overlay.paths}
        clipPath={overlay.clipPath}
        showFreshness={render.showFreshness}
        staleEdgeIds={staleEdgeIds}
        hasSelection={render.hasSelection}
        activeEdgeIds={activeEdgeIds}
      />
      {columns.map((col) => (
        <ColumnList
          key={col.layer}
          col={col}
          registerColBody={registerColBody}
          onColumnScroll={onColumnScroll}
          render={render}
        />
      ))}
    </div>
  );
}

function useSelection(focusId: string) {
  const [selection, setSelection] = useState<
    { readonly focusId: string; readonly id: string } | undefined
  >(undefined);
  const selectedId = selection?.focusId === focusId ? selection.id : undefined;
  return {
    selectedId,
    toggleSelect: (id: string) => {
      setSelection((prev) =>
        prev?.focusId === focusId && prev.id === id ? undefined : { focusId, id },
      );
    },
    clearSelection: () => {
      setSelection(undefined);
    },
  };
}

function useVisibleGraph({
  graph,
  focusId,
  scope,
  search,
  selectedId,
}: {
  readonly graph: LineageGraph;
  readonly focusId: string;
  readonly scope: ExploreScope;
  readonly search: string;
  readonly selectedId: string | undefined;
}) {
  const focused = useMemo(() => traceConnected(graph.edges, focusId), [graph.edges, focusId]);
  const activeTrace = useMemo(
    () =>
      selectedId === undefined || selectedId === focusId
        ? focused
        : traceConnected(graph.edges, selectedId),
    [graph.edges, selectedId, focusId, focused],
  );
  const staleness = useMemo(() => propagateStaleness(graph), [graph]);
  const query = search.trim().toLowerCase();
  const visibleNodes = useMemo(
    () =>
      graph.nodes.filter(
        (node) =>
          (scope !== "connected" || focused.nodeIds.has(node.id)) && matchesQuery(node, query),
      ),
    [graph.nodes, focused.nodeIds, query, scope],
  );
  const edgeIds = scope === "connected" ? focused.edgeIds : activeTrace.edgeIds;
  const drawnEdges = useMemo(() => {
    const visibleIds = new Set(visibleNodes.map((node) => node.id));
    return graph.edges.filter(
      (edge) => edgeIds.has(edge.id) && visibleIds.has(edge.from) && visibleIds.has(edge.to),
    );
  }, [edgeIds, graph.edges, visibleNodes]);

  const columns = useMemo(() => buildColumns(visibleNodes), [visibleNodes]);
  const layoutKey = useMemo(() => visibleNodes.map((n) => n.id).join("\0"), [visibleNodes]);
  return { staleness, activeTrace, drawnEdges, columns, layoutKey };
}

function useExplorerState({
  graph,
  focusId,
  initialScope,
  initialShowFreshness,
}: {
  readonly graph: LineageGraph;
  readonly focusId: string;
  readonly initialScope: ExploreScope;
  readonly initialShowFreshness: boolean;
}) {
  const [scope, setScope] = useState<ExploreScope>(initialScope);
  const [search, setSearch] = useState("");
  const [showFreshness, setShowFreshness] = useState(initialShowFreshness);
  const selection = useSelection(focusId);
  const visible = useVisibleGraph({
    graph,
    focusId,
    scope,
    search,
    selectedId: selection.selectedId,
  });
  const selectedNode = useMemo(
    () =>
      selection.selectedId === undefined
        ? undefined
        : graph.nodes.find((n) => n.id === selection.selectedId),
    [graph.nodes, selection.selectedId],
  );
  const counts = useMemo(
    () => neighborCounts(graph.edges, selection.selectedId),
    [graph.edges, selection.selectedId],
  );

  return {
    scope,
    setScope,
    search,
    setSearch,
    showFreshness,
    toggleFreshness: () => {
      setShowFreshness((prev) => !prev);
    },
    ...selection,
    ...visible,
    selectedNode,
    counts,
    hasSelection: selection.selectedId !== undefined && selection.selectedId !== focusId,
  };
}

function ExplorerInspector({
  graph,
  focusId,
  state,
  clock,
  onFocusNode,
  onOpenNode,
}: {
  readonly graph: LineageGraph;
  readonly focusId: string;
  readonly state: ReturnType<typeof useExplorerState>;
  readonly clock: Clock | undefined;
  readonly onFocusNode: (node: LineageNode) => void;
  readonly onOpenNode: (node: LineageNode) => void;
}): ReactNode {
  if (state.selectedNode === undefined) {
    return null;
  }
  return (
    <LineageInspector
      node={state.selectedNode}
      focusId={focusId}
      upstreamCount={state.counts.upstream}
      downstreamCount={state.counts.downstream}
      dagsterConnected={graph.dagsterConnected}
      showFreshness={state.showFreshness}
      clock={clock}
      onFocus={onFocusNode}
      onOpen={onOpenNode}
      onClose={state.clearSelection}
    />
  );
}

function ExplorerToolbar({
  state,
  graph,
  onRefresh,
}: {
  readonly state: ReturnType<typeof useExplorerState>;
  readonly graph: LineageGraph;
  readonly onRefresh?: (() => void) | undefined;
}): ReactNode {
  return (
    <LineageControls
      scope={state.scope}
      onScope={state.setScope}
      search={state.search}
      onSearch={state.setSearch}
      showFreshness={state.showFreshness}
      onToggleFreshness={state.toggleFreshness}
      dagsterConnected={graph.dagsterConnected}
      dagsterWarning={graph.dagsterWarning}
      onRefresh={onRefresh}
    />
  );
}

function columnRenderOf({
  focusId,
  state,
  clock,
  registerCard,
  onFocusNode,
}: {
  readonly focusId: string;
  readonly state: ReturnType<typeof useExplorerState>;
  readonly clock: Clock | undefined;
  readonly registerCard: (id: string, el: HTMLElement | null) => void;
  readonly onFocusNode: (node: LineageNode) => void;
}): ColumnRenderProps {
  return {
    focusId,
    selectedId: state.selectedId,
    scope: state.scope,
    hasSelection: state.hasSelection,
    activeNodeIds: state.activeTrace.nodeIds,
    showFreshness: state.showFreshness,
    stalePathNodeIds: state.staleness.nodeIds,
    clock,
    registerCard,
    onSelect: state.toggleSelect,
    onFocus: onFocusNode,
  };
}

// Brings the focus card into view once it mounts, so a narrow window never opens with it clipped.
function useRevealFocus(
  focusId: string,
  registerCard: (id: string, el: HTMLElement | null) => void,
): (id: string, el: HTMLElement | null) => void {
  const revealed = useRef<string | undefined>(undefined);
  return useCallback(
    (id: string, el: HTMLElement | null) => {
      registerCard(id, el);
      if (id !== focusId || el === null || revealed.current === focusId) {
        return;
      }
      revealed.current = focusId;
      if (typeof el.scrollIntoView === "function") {
        el.scrollIntoView({ block: "nearest", inline: "center" });
      }
    },
    [focusId, registerCard],
  );
}

export function LineageExplorer({
  graph,
  focusId,
  clock,
  initialScope = "connected",
  initialShowFreshness = false,
  onFocusNode,
  onOpenNode,
  onRefresh,
}: LineageExplorerProps): ReactNode {
  const state = useExplorerState({ graph, focusId, initialScope, initialShowFreshness });
  const { innerRef, overlay, registerCard, registerColBody, onColumnScroll } = useConnectors(
    state.drawnEdges,
    state.layoutKey,
  );
  const registerAndReveal = useRevealFocus(focusId, registerCard);
  const columnRender = columnRenderOf({
    focusId,
    state,
    clock,
    registerCard: registerAndReveal,
    onFocusNode,
  });

  return (
    <div
      onKeyDown={(event) => {
        if (event.key === "Escape" && state.selectedId !== undefined) {
          state.clearSelection();
        }
      }}
      className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-control bg-sunken"
    >
      <ExplorerToolbar state={state} graph={graph} onRefresh={onRefresh} />
      <div className="relative min-h-[360px] flex-1 overflow-x-auto overflow-y-hidden">
        <ExplorerCanvas
          columns={state.columns}
          search={state.search}
          onSearch={state.setSearch}
          onScope={state.setScope}
          overlay={overlay}
          innerRef={innerRef}
          registerColBody={registerColBody}
          onColumnScroll={onColumnScroll}
          staleEdgeIds={state.staleness.edgeIds}
          activeEdgeIds={state.activeTrace.edgeIds}
          render={columnRender}
        />
      </div>
      <ExplorerInspector
        graph={graph}
        focusId={focusId}
        state={state}
        clock={clock}
        onFocusNode={onFocusNode}
        onOpenNode={onOpenNode}
      />
    </div>
  );
}
