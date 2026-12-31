// How old the data a model holds is, by what its last build read and not by when that build ran.
import type { RuleResult } from "../dagster/model-results.ts";
import type { RunHistory } from "../loads/run-reader.ts";
import { rawTableKey } from "./graph.ts";
import type { Regular } from "./refresh-loads.ts";
import { pathsFrom } from "./refresh-pace.ts";
import type { Pace } from "./refresh-age.ts";
import type { RefreshRule } from "./refresh-schema.ts";
import { isAutomatic } from "./refresh-words.ts";
import type { LineageGraph } from "./schema.ts";

/** The loads' runs that ended lately, newest first. */
export type PastLoads = RunHistory["runs"];

export interface HeldData {
  /** From when each load's data is, in milliseconds. */
  readonly loads: readonly {
    readonly load: string;
    readonly at: number;
    readonly pace: Pace;
  }[];
  /** Whether that is known of every raw table it reads. */
  readonly known: boolean;
  /** The oldest of them, when all are known. */
  readonly oldest: number | undefined;
}

interface AgeSource {
  readonly graph: Pick<LineageGraph, "nodes" | "edges">;
  readonly loads: ReadonlyMap<string, Regular> | undefined;
  readonly rules: ReadonlyMap<string, RefreshRule>;
  readonly past: PastLoads;
}

const leafOf = (source: string): string => rawTableKey(source.slice(source.lastIndexOf(".") + 1));

/** What feeds the model: the load of each raw table, and whether a model on the way waits too. */
function feedsOf(node: string, { graph, rules }: AgeSource) {
  const before = pathsFrom(
    graph.edges.map(({ from, to, ...edge }) => ({ ...edge, from: to, to: from })),
    node,
  );
  const feeding = graph.nodes.filter(({ id }) => id !== node && before.has(id));
  const tables = Map.groupBy(
    feeding.filter(({ layer }) => layer === "raw"),
    ({ name }) => rawTableKey(name),
  );
  return {
    loadOf: (source: string): string | undefined => {
      const found = tables.get(leafOf(source)) ?? [];
      return found.length === 1 ? found[0]?.load : undefined;
    },
    waits: feeding.some(({ id, name }) => {
      const rule = id.startsWith("model:") ? rules.get(name) : undefined;
      return rule !== undefined && !isAutomatic(rule);
    }),
  };
}

/** When the load last looked for data and succeeded in time for the build to read it. */
function lookedAt(past: PastLoads, load: string, readAt: string | undefined): number | undefined {
  const by = Date.parse(readAt ?? "");
  const run = past.find(
    ({ job, status, endedAt, backfill }) =>
      job === load &&
      status === "succeeded" &&
      backfill !== true &&
      Date.parse(endedAt ?? "") <= by,
  );
  return run?.startedAt === undefined ? undefined : Date.parse(run.startedAt);
}

/**
 * From when the data the model holds is. A load that found nothing new writes no new rows, so its
 * last success in time counts too, unless a model on the way held the data back.
 */
export function dataOf(node: string, entry: RuleResult | undefined, source: AgeSource): HeldData {
  const { loadOf, waits } = feedsOf(node, source);
  const readAt = entry?.read_at ?? undefined;
  const tables = Object.entries(entry?.loaded ?? {}).map(([table, at]) => {
    const load = loadOf(table);
    const looked = waits || load === undefined ? undefined : lookedAt(source.past, load, readAt);
    const loaded = typeof at === "string" ? Date.parse(at) : undefined;
    const times = [looked, loaded].filter((time) => time !== undefined);
    return {
      load: load ?? table,
      at: times.length === 0 ? undefined : Math.max(...times),
      pace: load === undefined ? undefined : source.loads?.get(load)?.pace,
    };
  });
  const loads = tables.flatMap(({ at, ...each }) => (at === undefined ? [] : [{ ...each, at }]));
  const known = tables.length > 0 && loads.length === tables.length;
  // Several tables of one load are as old as the oldest of them.
  const byLoad = [...Map.groupBy(loads, ({ load }) => load).values()].flatMap((each) =>
    each.toSorted((one, other) => one.at - other.at).slice(0, 1),
  );
  return {
    loads: byLoad,
    known,
    oldest: known ? Math.min(...byLoad.map(({ at }) => at)) : undefined,
  };
}
