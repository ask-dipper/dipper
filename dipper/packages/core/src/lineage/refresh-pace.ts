// How often each load's new data reaches each item of the lineage, along every path, now and under a
// proposed rule (concept/data-stack.md#refresh-rules). It adds nothing for how long builds take.
import { traceConnected } from "./graph.ts";
import type { LineageEdge, LineageNode } from "./schema.ts";

/** The longest wait between refreshes, in minutes. Undefined where nobody can say. */
export type Pace = number | undefined;

/** A load's data can come by several paths, one of them slower than another. */
export interface Reach {
  readonly fastest: Pace;
  readonly slowest: Pace;
}

/** Each load that reaches an item, by the load's name. */
export type Reaches = ReadonlyMap<string, Reach>;

const both = (one: Pace, other: Pace, pick: (...values: number[]) => number): Pace =>
  one === undefined || other === undefined ? undefined : pick(one, other);

function joined(one: Reach | undefined, other: Reach): Reach {
  return one === undefined
    ? other
    : {
        fastest: both(one.fastest, other.fastest, Math.min),
        slowest: both(one.slowest, other.slowest, Math.max),
      };
}

/** Data waits at a model with a rule of its own until the rule is next met. */
const held = (reach: Reach, pace: Pace): Reach => ({
  fastest: both(reach.fastest, pace, Math.max),
  slowest: both(reach.slowest, pace, Math.max),
});

export interface Paces {
  /** How often each load runs, by its name. */
  readonly loads: ReadonlyMap<string, Pace>;
  /** How often each model with a rule is due, by its node. */
  readonly rules: ReadonlyMap<string, Pace>;
}

/** What reaches an item, worked out once for each. */
export function reachesOf(
  {
    nodes,
    edges,
  }: { readonly nodes: readonly LineageNode[]; readonly edges: readonly LineageEdge[] },
  { loads, rules }: Paces,
): (node: string) => Reaches {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const into = Map.groupBy(edges, ({ to }) => to);
  const found = new Map<string, Reaches>();

  function reaching(id: string): Reaches {
    const load = byId.get(id)?.load;
    if (load !== undefined) {
      const pace = loads.get(load);
      return new Map([[load, { fastest: pace, slowest: pace }]]);
    }
    const all = new Map<string, Reach>();
    for (const { from } of into.get(id) ?? []) {
      for (const [name, reach] of reachesTo(from)) {
        all.set(name, joined(all.get(name), reach));
      }
    }
    return rules.has(id)
      ? new Map([...all].map(([name, reach]) => [name, held(reach, rules.get(id))]))
      : all;
  }

  function reachesTo(id: string): Reaches {
    const known = found.get(id);
    if (known !== undefined) {
      return known;
    }
    // A loop, which dbt doesn't allow, adds nothing on its second pass.
    found.set(id, new Map());
    const reaches = reaching(id);
    found.set(id, reaches);
    return reaches;
  }

  return reachesTo;
}

/** The shortest way from one item to each after it, both ends included. */
export function pathsFrom(edges: readonly LineageEdge[], start: string): Map<string, string[]> {
  const after = Map.groupBy(edges, ({ from }) => from);
  const paths = new Map([[start, [start]]]);
  for (const [id, path] of paths) {
    for (const { to } of after.get(id) ?? []) {
      if (!paths.has(to)) {
        paths.set(to, [...path, to]);
      }
    }
  }
  return paths;
}

/** The loads whose data gets to an item, however far upstream. */
export function loadsBehind(
  graph: { readonly nodes: readonly LineageNode[]; readonly edges: readonly LineageEdge[] },
  id: string,
): string[] {
  const { nodeIds } = traceConnected(graph.edges, id, { direction: "upstream" });
  return [
    ...new Set(
      graph.nodes.flatMap(({ id: node, load }) =>
        load !== undefined && node !== id && nodeIds.has(node) ? [load] : [],
      ),
    ),
  ];
}
