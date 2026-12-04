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
  consumer: "Apps & Alerts",
};

type LineageDirection = "both" | "upstream" | "downstream";

interface NeighborhoodOptions {
  readonly direction?: LineageDirection | undefined;
  readonly hops?: number | undefined;
}

export interface LineageNeighborhood {
  readonly nodes: readonly LineageNode[];
  readonly edges: readonly LineageEdge[];
  readonly upstreamIds: ReadonlySet<string>;
  readonly downstreamIds: ReadonlySet<string>;
  readonly stalePathNodeIds: ReadonlySet<string>;
  readonly stalePathEdgeIds: ReadonlySet<string>;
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

function buildAdjacency(edges: readonly LineageEdge[]): {
  readonly upstream: ReadonlyMap<string, readonly LineageEdge[]>;
  readonly downstream: ReadonlyMap<string, readonly LineageEdge[]>;
} {
  const upstream = new Map<string, LineageEdge[]>();
  const downstream = new Map<string, LineageEdge[]>();
  for (const edge of edges) {
    const down = downstream.get(edge.from) ?? [];
    down.push(edge);
    downstream.set(edge.from, down);

    const up = upstream.get(edge.to) ?? [];
    up.push(edge);
    upstream.set(edge.to, up);
  }
  return { upstream, downstream };
}

function walkBfs(
  adj: ReadonlyMap<string, readonly LineageEdge[]>,
  startId: string,
  nextId: (edge: LineageEdge) => string,
  maxHops?: number,
): { readonly visited: Set<string>; readonly edges: Set<string> } {
  const visited = new Set<string>();
  const edges = new Set<string>();
  const queue: { readonly id: string; readonly depth: number }[] = [{ id: startId, depth: 0 }];

  while (queue.length > 0) {
    const item = queue.shift();
    if (item === undefined || (maxHops !== undefined && item.depth >= maxHops)) {
      continue;
    }
    for (const edge of adj.get(item.id) ?? []) {
      edges.add(edge.id);
      const neighbor = nextId(edge);
      if (neighbor !== startId && !visited.has(neighbor)) {
        visited.add(neighbor);
        queue.push({ id: neighbor, depth: item.depth + 1 });
      }
    }
  }
  return { visited, edges };
}

/** Traces all upstream and downstream nodes and edges connected to `startId`. */
export function traceConnected(edges: readonly LineageEdge[], startId: string): LineageTrace {
  const { upstream, downstream } = buildAdjacency(edges);
  const up = walkBfs(upstream, startId, (edge) => edge.from);
  const down = walkBfs(downstream, startId, (edge) => edge.to);
  return {
    nodeIds: new Set([startId, ...up.visited, ...down.visited]),
    edgeIds: new Set([...up.edges, ...down.edges]),
  };
}

const isUnhealthy = (node: LineageNode): boolean =>
  node.freshness?.status === "stale" || node.freshness?.status === "failed";

/** Propagates stale or failed source health downstream across the graph. */
export function propagateStaleness(graph: Pick<LineageGraph, "nodes" | "edges">): LineageTrace {
  const { downstream } = buildAdjacency(graph.edges);
  const queue = graph.nodes.filter(isUnhealthy).map((node) => node.id);
  const nodeIds = new Set<string>(queue);
  const edgeIds = new Set<string>();

  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined) {
      continue;
    }
    for (const edge of downstream.get(current) ?? []) {
      edgeIds.add(edge.id);
      if (!nodeIds.has(edge.to)) {
        nodeIds.add(edge.to);
        queue.push(edge.to);
      }
    }
  }
  return { nodeIds, edgeIds };
}

/** Extracts the focused node's upstream and/or downstream slice with propagated staleness. */
export function extractNeighborhood(
  graph: Pick<LineageGraph, "nodes" | "edges">,
  focusId: string,
  options: LineageNeighborhoodOptions = {},
): LineageNeighborhood {
  const direction = options.direction ?? "both";
  const { upstream, downstream } = buildAdjacency(graph.edges);
  const up =
    direction === "downstream"
      ? { visited: new Set<string>(), edges: new Set<string>() }
      : walkBfs(upstream, focusId, (edge) => edge.from, options.hops);
  const down =
    direction === "upstream"
      ? { visited: new Set<string>(), edges: new Set<string>() }
      : walkBfs(downstream, focusId, (edge) => edge.to, options.hops);

  const visibleIds = new Set<string>([focusId, ...up.visited, ...down.visited]);
  const keptEdgeIds = new Set<string>([...up.edges, ...down.edges]);
  const nodes = graph.nodes.filter((node) => visibleIds.has(node.id));
  const edges = graph.edges.filter((edge) => keptEdgeIds.has(edge.id));
  const stale = propagateStaleness({ nodes, edges });

  return {
    nodes,
    edges,
    upstreamIds: up.visited,
    downstreamIds: down.visited,
    stalePathNodeIds: stale.nodeIds,
    stalePathEdgeIds: stale.edgeIds,
  };
}

type LineageNeighborhoodOptions = NeighborhoodOptions;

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
