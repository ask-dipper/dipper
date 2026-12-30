// What the Refresh and Execution time views read from lineage.builds: each model's builds, by node,
// and the lanes of the timeline that lines up loads, builds, and what reads them
// (concept/interface.md#data-page). Two marks near each other are never called cause and effect.
import {
  traceConnected,
  type LineageBuilds,
  type LineageGraph,
  type LineageNode,
  type ModelAttempt,
  type ModelBuilds,
  type ProjectRun,
} from "@dipper/core/browser";
import type { Load } from "../../../data/load.ts";
import { rangeOf, type Range } from "../../../data/time-axis.ts";

/** What the map says of each item. */
export type LineageShow = "links" | "freshness" | "refresh" | "time";

/** The builds the views read, and how far back they look. */
export interface BuildsRead {
  readonly load: Load<LineageBuilds>;
  readonly range: Range;
  readonly setRange: (range: Range) => void;
}

export const DAY_RANGE = rangeOf("24h");
export const BUILD_RANGES: readonly Range[] = [DAY_RANGE, rangeOf("7d")];

export const readsBuilds = (show: LineageShow): boolean => show === "refresh" || show === "time";

export interface BuildIndex {
  readonly answer: LineageBuilds;
  readonly models: ReadonlyMap<string, ModelBuilds>;
  /** Newest first. */
  readonly attempts: ReadonlyMap<string, readonly ModelAttempt[]>;
  readonly runs: ReadonlyMap<string, ProjectRun>;
  /** The most time any one model took in all, which the others are drawn against. */
  readonly mostSeconds: number;
}

export function indexBuilds(answer: LineageBuilds): BuildIndex {
  return {
    answer,
    models: new Map(answer.models.map((model) => [model.node, model])),
    attempts: Map.groupBy(answer.attempts, ({ node }) => node),
    runs: new Map(answer.runs.map((run) => [run.id, run])),
    mostSeconds: Math.max(0, ...answer.models.map(({ modelSeconds = 0 }) => modelSeconds)),
  };
}

/** One thing that happened: a load that ended, or a run's try at one model. */
export interface Mark {
  readonly key: string;
  readonly look: "load" | "untimed" | ModelAttempt["status"];
  readonly from: number;
  readonly to: number;
  readonly attempt?: ModelAttempt;
  /** The load's run, which an attempt names when it was the first to include its data. */
  readonly loadRun?: string;
}

export interface BuildLane {
  readonly id: string;
  readonly title: string;
  readonly kind: "load" | "model" | "output";
  readonly marks: readonly Mark[];
}

export interface BuildLanes {
  readonly lanes: readonly BuildLane[];
  /** How many more of the item's loads, models, and readers there are than fit. */
  readonly hidden: number;
}

/** How many lanes of each kind are drawn, so a wide trace stays readable. */
const MOST: Readonly<Record<BuildLane["kind"], number>> = { load: 6, model: 8, output: 6 };

/** Where an attempt goes on the axis. One with no recorded time is placed by its run. */
function markOf(attempt: ModelAttempt, run: ProjectRun | undefined): Mark | undefined {
  const { node, status, startedAt, endedAt } = attempt;
  const placed = endedAt ?? run?.endedAt ?? run?.startedAt;
  if (placed === undefined) {
    return undefined;
  }
  const timed = startedAt !== undefined && endedAt !== undefined;
  return {
    key: `${node} ${attempt.run}`,
    look: status === "built" && !timed ? "untimed" : status,
    from: Date.parse(timed ? startedAt : placed),
    to: Date.parse(placed),
    attempt,
  };
}

function loadLanes(nodes: readonly LineageNode[], { answer }: BuildIndex): BuildLane[] {
  const byLoad = Map.groupBy(
    nodes.filter(({ layer }) => layer === "raw"),
    ({ load, dagster }) => load ?? dagster?.job,
  );
  return [...byLoad].flatMap(([load, [first]]): BuildLane[] =>
    load === undefined || first === undefined
      ? []
      : [
          {
            id: `load:${load}`,
            title: first.group,
            kind: "load",
            marks: answer.loads
              .filter((ended) => ended.load === load)
              .map(({ run, endedAt }) => ({
                key: `load ${run}`,
                look: "load",
                from: Date.parse(endedAt),
                to: Date.parse(endedAt),
                loadRun: run,
              })),
          },
        ],
  );
}

const isModel = ({ id }: LineageNode): boolean => id.startsWith("model:");

/** The models that hold rows, and the picked one whatever it is. */
function modelLanes(
  nodes: readonly LineageNode[],
  picked: string,
  { models, attempts, runs }: BuildIndex,
): BuildLane[] {
  return nodes
    .filter((node) => isModel(node) && (node.id === picked || models.get(node.id)?.stored === true))
    .map(({ id, title }) => ({
      id,
      title,
      kind: "model",
      // Oldest first, so where two overlap the newer one is on top.
      marks: (attempts.get(id) ?? []).toReversed().flatMap((attempt) => {
        const mark = markOf(attempt, runs.get(attempt.run));
        return mark === undefined ? [] : [mark];
      }),
    }));
}

const outputLanes = (nodes: readonly LineageNode[]): BuildLane[] =>
  nodes
    .filter(({ layer }) => layer === "cube" || layer === "consumer")
    .map(({ id, title }) => ({ id, title, kind: "output", marks: [] }));

/** The first few lanes of a kind, always with the picked item's own. */
function fitting(lanes: readonly BuildLane[], picked: string): readonly BuildLane[] {
  const most = MOST[lanes[0]?.kind ?? "model"];
  const kept = new Set(
    [...lanes.filter(({ id }) => id === picked), ...lanes].slice(0, most).map(({ id }) => id),
  );
  return lanes.filter(({ id }) => kept.has(id));
}

/** The loads, models, and readers the item connects to, each with what happened to it. */
export function buildLanesOf(graph: LineageGraph, picked: string, index: BuildIndex): BuildLanes {
  const { nodeIds } = traceConnected(graph.edges, picked);
  const nodes = graph.nodes.filter(({ id }) => id === picked || nodeIds.has(id));
  const kinds = [loadLanes(nodes, index), modelLanes(nodes, picked, index), outputLanes(nodes)];
  const lanes = kinds.flatMap((each) => fitting(each, picked));
  return { lanes, hidden: kinds.flat().length - lanes.length };
}
