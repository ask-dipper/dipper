// What the lineage explorer shows: the scope, search, and view picked, the selected card, the
// trace through it, and the columns and lines that leaves on screen.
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
import { useMemo, useState } from "react";
import type { Clock } from "../../../data/clock.ts";
import {
  indexBuilds,
  readsBuilds,
  type BuildIndex,
  type BuildsRead,
  type LineageShow,
} from "./builds.ts";
import type { RulesApi } from "./refresh-trial.tsx";

type ExploreScope = "connected" | "all";
type LineageTrace = ReturnType<typeof traceConnected>;

export interface ExplorerOptions {
  readonly graph: LineageGraph;
  readonly focusId: string;
  readonly clock?: Clock | undefined;
  readonly initialScope?: ExploreScope | undefined;
  readonly initialShow?: LineageShow | undefined;
  /** Told of each view picked, so a page can keep it as the focus moves. */
  readonly onShow?: ((show: LineageShow) => void) | undefined;
  /** What the Refresh and Execution time views read. */
  readonly builds?: BuildsRead | undefined;
  /** How the Refresh view reads and tries out what makes a model due. */
  readonly rules?: RulesApi | undefined;
  /** Reads the lineage and the builds again, keeping what is on screen until they come. */
  readonly onRefresh?: (() => void) | undefined;
  readonly onFocusNode: (node: LineageNode) => void;
  readonly onOpenNode: (node: LineageNode) => void;
}

export interface ExplorerColumn {
  readonly layer: LineageLayer;
  readonly label: string;
  readonly nodes: readonly LineageNode[];
}

/** Everything the explorer's parts read and change, handed whole to each of them. */
export interface Explorer extends Pick<
  ExplorerOptions,
  "graph" | "focusId" | "clock" | "builds" | "rules" | "onRefresh" | "onFocusNode" | "onOpenNode"
> {
  readonly scope: ExploreScope;
  readonly setScope: (next: ExploreScope) => void;
  readonly search: string;
  readonly setSearch: (next: string) => void;
  readonly show: LineageShow;
  readonly setShow: (next: LineageShow) => void;
  /** Whether the view marks what is stale or failed. */
  readonly showFreshness: boolean;
  /** The builds, in the views that read them, once they load. */
  readonly index: BuildIndex | undefined;
  readonly selectedId: string | undefined;
  readonly toggleSelect: (id: string) => void;
  readonly clearSelection: () => void;
  /** What the selected card connects to, or the focus while nothing is selected. */
  readonly trace: LineageTrace;
  /** What a stale or failed item leaves out of date downstream, itself included. */
  readonly staleness: LineageTrace;
  /** The layers with something to show, in order. */
  readonly columns: readonly ExplorerColumn[];
  readonly drawnEdges: readonly LineageEdge[];
  readonly layoutKey: string;
}

const matchesQuery = (node: LineageNode, query: string): boolean =>
  [node.title, node.name, node.group, node.description ?? ""].some((field) =>
    field.toLowerCase().includes(query),
  );

function buildColumns(nodes: readonly LineageNode[]): readonly ExplorerColumn[] {
  const byLayer = Map.groupBy(nodes, (node) => node.layer);
  return LINEAGE_LAYER_ORDER.map((layer) => ({
    layer,
    label: LINEAGE_LAYER_LABEL[layer],
    nodes: byLayer.get(layer) ?? [],
  })).filter((column) => column.nodes.length > 0);
}

/** The columns and lines on screen, the same ones until something they depend on changes. */
function useVisible({
  graph,
  scope,
  search,
  focused,
  trace,
}: Pick<Explorer, "graph" | "scope" | "search" | "trace"> & {
  readonly focused: LineageTrace;
}): Pick<Explorer, "columns" | "drawnEdges" | "layoutKey"> {
  const query = search.trim().toLowerCase();
  const nodes = useMemo(
    () =>
      graph.nodes.filter(
        (node) => (scope === "all" || focused.nodeIds.has(node.id)) && matchesQuery(node, query),
      ),
    [graph.nodes, focused.nodeIds, query, scope],
  );
  const { edgeIds } = scope === "connected" ? focused : trace;
  const drawnEdges = useMemo(() => {
    const visibleIds = new Set(nodes.map((node) => node.id));
    return graph.edges.filter(
      (edge) => edgeIds.has(edge.id) && visibleIds.has(edge.from) && visibleIds.has(edge.to),
    );
  }, [edgeIds, graph.edges, nodes]);
  const columns = useMemo(() => buildColumns(nodes), [nodes]);
  const layoutKey = useMemo(() => nodes.map((node) => node.id).join("\0"), [nodes]);
  return { columns, drawnEdges, layoutKey };
}

/** What each card says, and the builds behind it once a view that needs them has read them. */
function useShow({
  initialShow = "links",
  onShow,
  builds,
}: Pick<ExplorerOptions, "initialShow" | "onShow" | "builds">): Pick<
  Explorer,
  "show" | "setShow" | "showFreshness" | "index"
> {
  const [show, setShow] = useState(initialShow);
  const read = readsBuilds(show) && builds?.load.state === "loaded" ? builds.load.value : undefined;
  const index = useMemo(() => (read === undefined ? undefined : indexBuilds(read)), [read]);
  return {
    show,
    setShow: (next) => {
      setShow(next);
      onShow?.(next);
    },
    showFreshness: show === "freshness",
    index,
  };
}

export function useExplorer({
  graph,
  focusId,
  clock,
  initialScope = "connected",
  initialShow,
  onShow,
  builds,
  rules,
  onRefresh,
  onFocusNode,
  onOpenNode,
}: ExplorerOptions): Explorer {
  const [scope, setScope] = useState(initialScope);
  const [search, setSearch] = useState("");
  const shown = useShow({ initialShow, onShow, builds });
  // Kept with the focus it was made under, so a new focus opens with nothing selected.
  const [selection, setSelection] = useState<{ readonly focusId: string; readonly id: string }>();
  const selectedId = selection?.focusId === focusId ? selection.id : undefined;

  const focused = useMemo(() => traceConnected(graph.edges, focusId), [graph.edges, focusId]);
  const trace = useMemo(
    () =>
      selectedId === undefined || selectedId === focusId
        ? focused
        : traceConnected(graph.edges, selectedId),
    [graph.edges, selectedId, focusId, focused],
  );
  const staleness = useMemo(() => propagateStaleness(graph), [graph]);
  const visible = useVisible({ graph, scope, search, focused, trace });

  return {
    graph,
    focusId,
    clock,
    onRefresh,
    onFocusNode,
    onOpenNode,
    scope,
    setScope,
    search,
    setSearch,
    ...shown,
    builds,
    rules,
    selectedId,
    toggleSelect: (id) => {
      setSelection(id === selectedId ? undefined : { focusId, id });
    },
    clearSelection: () => {
      setSelection(undefined);
    },
    trace,
    staleness,
    ...visible,
  };
}
