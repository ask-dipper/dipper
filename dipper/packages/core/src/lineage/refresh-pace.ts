// How often each load's new data reaches each item of the lineage, along every path, and how old it
// gets there, now and under a proposed rule (concept/data-stack.md#refresh-rules). It adds nothing
// for how long builds take.
import { traceConnected } from "./graph.ts";
import {
  ageOf,
  heldAt,
  joinedRoutes,
  routeOf,
  type Age,
  type DueTimes,
  type Pace,
  type Route,
  type Times,
} from "./refresh-age.ts";
import type { LineageEdge, LineageNode } from "./schema.ts";

/** A load's data can come by several paths, one of them slower than another. */
export interface Reach extends Age {
  readonly fastest: Pace;
  readonly slowest: Pace;
}

/** Each load that reaches an item, by the load's name. */
export type Reaches = ReadonlyMap<string, Reach>;

interface Step {
  readonly fastest: Pace;
  readonly slowest: Pace;
  readonly route: Route;
}

const both = (one: Pace, other: Pace, pick: (...values: number[]) => number): Pace =>
  one === undefined || other === undefined ? undefined : pick(one, other);

const joined = (one: Step | undefined, other: Step): Step =>
  one === undefined
    ? other
    : {
        fastest: both(one.fastest, other.fastest, Math.min),
        slowest: both(one.slowest, other.slowest, Math.max),
        route: joinedRoutes(one.route, other.route),
      };

/** Data waits at a model with a rule of its own until the rule is next met. */
const waiting = (
  step: Step,
  at: { readonly load: string; readonly node: string; readonly due: DueTimes },
): Step => ({
  fastest: both(step.fastest, at.due.pace, Math.max),
  slowest: both(step.slowest, at.due.pace, Math.max),
  route: heldAt(step.route, at),
});

const measuredSteps = (steps: ReadonlyMap<string, Step>, loads: Paces["loads"]): Reaches =>
  new Map(
    [...steps].map(([load, { fastest, slowest, route }]) => [
      load,
      { fastest, slowest, ...ageOf(route, loads.get(load)?.pace) },
    ]),
  );

export interface Paces {
  /** When each load runs, by its name. */
  readonly loads: ReadonlyMap<string, Times>;
  /** When each model with a rule is due, by its node. */
  readonly rules: ReadonlyMap<string, DueTimes>;
}

const NEVER: Times = { pace: undefined, at: [] };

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
  const found = new Map<string, ReadonlyMap<string, Step>>();
  const measured = new Map<string, Reaches>();

  /** What gets to an item: its load's own data, or what each of its inputs holds. */
  function arriving(id: string): Map<string, Step> {
    const load = byId.get(id)?.load;
    if (load !== undefined) {
      const times = loads.get(load) ?? NEVER;
      const { pace } = times;
      return new Map([[load, { fastest: pace, slowest: pace, route: routeOf(times) }]]);
    }
    const all = new Map<string, Step>();
    for (const { from } of into.get(id) ?? []) {
      for (const [name, step] of stepsTo(from)) {
        all.set(name, joined(all.get(name), step));
      }
    }
    return all;
  }

  function stepsTo(id: string): ReadonlyMap<string, Step> {
    const known = found.get(id);
    if (known !== undefined) {
      return known;
    }
    // A loop, which dbt doesn't allow, adds nothing on its second pass.
    found.set(id, new Map());
    const due = rules.get(id);
    const steps = new Map(
      [...arriving(id)].map(([load, step]) => [
        load,
        due === undefined ? step : waiting(step, { load, node: id, due }),
      ]),
    );
    found.set(id, steps);
    return steps;
  }

  return (id) => {
    const reaches = measured.get(id) ?? measuredSteps(stepsTo(id), loads);
    measured.set(id, reaches);
    return reaches;
  };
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
