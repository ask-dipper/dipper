// Pure graph traversal, neighborhood extraction, staleness propagation, and node lookup for
// end-to-end lineage. Shared between the backend command and the browser Data page.
import type { LineageEdge, LineageGraph, LineageLayer, LineageNode } from "./schema.ts";

export const LINEAGE_LAYER_ORDER: readonly LineageLayer[] = [
  "raw",
  "staging",
  "intermediate",
  "model",
  "cube",
  "consumer",
];

export const LINEAGE_LAYER_LABEL: Readonly<Record<LineageLayer, string>> = {
  raw: "Raw",
  staging: "Staging",
  intermediate: "Intermediate",
  model: "Models",
  cube: "Cubes",
  consumer: "Apps & alerts",
};

type Direction = "upstream" | "downstream";

interface NeighborhoodOptions {
  readonly direction?: Direction | "both" | undefined;
  readonly hops?: number | undefined;
}

export interface LineageTrace {
  readonly nodeIds: ReadonlySet<string>;
  readonly edgeIds: ReadonlySet<string>;
}

export type LineageTarget =
  | { readonly kind: "id"; readonly id: string }
  | { readonly kind: "model"; readonly name: string }
  | { readonly kind: "cube"; readonly name: string }
  | { readonly kind: "raw"; readonly load: string; readonly table?: string | undefined };

/** Follow one direction breadth-first so the first visit to a node uses the fewest hops. */
function walk(
  edges: readonly LineageEdge[],
  starts: readonly string[],
  direction: Direction,
  hops = Infinity,
): LineageTrace {
  const upstream = direction === "upstream";
  const byNode = Map.groupBy(edges, (edge) => (upstream ? edge.to : edge.from));
  const nodeIds = new Set(starts);
  const edgeIds = new Set<string>();
  const queue = starts.map((id) => ({ id, depth: 0 }));

  for (const { id, depth } of queue) {
    if (depth >= hops) {
      break;
    }
    for (const edge of byNode.get(id) ?? []) {
      edgeIds.add(edge.id);
      const next = upstream ? edge.from : edge.to;
      if (!nodeIds.has(next)) {
        nodeIds.add(next);
        queue.push({ id: next, depth: depth + 1 });
      }
    }
  }
  return { nodeIds, edgeIds };
}

/** Trace each direction separately so a shared input doesn't bring in unrelated consumers. */
export function traceConnected(
  edges: readonly LineageEdge[],
  startId: string,
  { direction = "both", hops }: NeighborhoodOptions = {},
): LineageTrace {
  if (direction !== "both") {
    return walk(edges, [startId], direction, hops);
  }
  const up = walk(edges, [startId], "upstream", hops);
  const down = walk(edges, [startId], "downstream", hops);
  return {
    nodeIds: new Set([...up.nodeIds, ...down.nodeIds]),
    edgeIds: new Set([...up.edgeIds, ...down.edgeIds]),
  };
}

/** Propagates stale or failed source health downstream across the graph. */
export function propagateStaleness(graph: Pick<LineageGraph, "nodes" | "edges">): LineageTrace {
  const unhealthy = graph.nodes.filter(
    (node) => node.freshness?.status === "stale" || node.freshness?.status === "failed",
  );
  return walk(
    graph.edges,
    unhealthy.map((node) => node.id),
    "downstream",
  );
}

/** Marks the nodes a stale or failed source reaches, as the Data page's Freshness view does. */
export function markAffected(graph: LineageGraph): LineageGraph {
  const { nodeIds } = propagateStaleness(graph);
  return {
    ...graph,
    nodes: graph.nodes.map((node) => (nodeIds.has(node.id) ? { ...node, affected: true } : node)),
  };
}

/** Keep the command's nodes and edges in their original order. */
export function extractNeighborhood(
  graph: LineageGraph,
  focusId: string,
  options: NeighborhoodOptions = {},
): LineageGraph {
  const { nodeIds, edgeIds } = traceConnected(graph.edges, focusId, options);
  return {
    ...graph,
    nodes: graph.nodes.filter((node) => nodeIds.has(node.id)),
    edges: graph.edges.filter((edge) => edgeIds.has(edge.id)),
  };
}

function rawMatchesTable(node: LineageNode, table: string): boolean {
  const sought = table.toLowerCase();
  if (node.name.toLowerCase() === sought) {
    return true;
  }
  return (node.rawTables ?? []).some((each) => each.toLowerCase() === sought);
}

function resolveRawNodeId(
  nodes: readonly LineageNode[],
  load: string,
  table?: string,
): string | undefined {
  const rawNodes = nodes.filter(
    (node) => node.layer === "raw" && (node.load === load || node.dagster?.job === load),
  );
  if (table !== undefined) {
    const matched = rawNodes.find((node) => rawMatchesTable(node, table));
    if (matched !== undefined) {
      return matched.id;
    }
  }
  return rawNodes[0]?.id;
}

/** Resolves a typed Data-page target (model, cube, or raw load/table) to a canonical node ID. */
export function resolveLineageNodeId(
  graph: Pick<LineageGraph, "nodes">,
  target: LineageTarget,
): string | undefined {
  if (target.kind === "id") {
    return graph.nodes.find((node) => node.id === target.id)?.id;
  }
  if (target.kind === "cube") {
    return graph.nodes.find((node) => node.id === `cube:${target.name}`)?.id;
  }
  if (target.kind === "model") {
    return (
      graph.nodes.find((node) => node.id === `model:${target.name}`)?.id ??
      graph.nodes.find(
        (node) =>
          (node.layer === "staging" || node.layer === "intermediate" || node.layer === "model") &&
          node.name === target.name,
      )?.id
    );
  }
  return resolveRawNodeId(graph.nodes, target.load, target.table);
}

const LOOKUP_PRIORITY: readonly LineageLayer[] = [
  "model",
  "cube",
  "staging",
  "intermediate",
  "raw",
  "consumer",
];

/** Resolves a user/CLI query string (ID, name, Dagster asset key, or title) to a node ID. */
export function findLineageNodeId(
  graph: Pick<LineageGraph, "nodes">,
  query: string,
): string | undefined {
  const exact = graph.nodes.find((node) => node.id === query || node.dagster?.key === query);
  if (exact !== undefined) {
    return exact.id;
  }
  const byLayer = [...graph.nodes].toSorted(
    (a, b) => LOOKUP_PRIORITY.indexOf(a.layer) - LOOKUP_PRIORITY.indexOf(b.layer),
  );
  const byName = byLayer.find((node) => node.name === query);
  if (byName !== undefined) {
    return byName.id;
  }
  const lower = query.toLowerCase();
  return byLayer.find(
    (node) => node.name.toLowerCase() === lower || node.title.toLowerCase() === lower,
  )?.id;
}
