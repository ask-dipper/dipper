// What the Refresh and Execution time views read from lineage.builds: each model's builds, by node,
// and the lanes of the timeline that lines up loads, builds, and what reads them
// (concept/interface.md#data-page). Two marks near each other are never called cause and effect.
import {
  traceConnected,
  type LineageBuilds,
  type LineageGraph,
  type LineageNode,
  type LoadInWindow,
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

/** One build picked, by what stays the same when the builds are read again. */
export interface BuildKey {
  readonly node: string;
  readonly run: string;
}

export const isBuild = (one: BuildKey | undefined, other: BuildKey): boolean =>
  one?.node === other.node && one.run === other.run;

export const attemptAt = (
  { attempts }: BuildIndex,
  key: BuildKey | undefined,
): ModelAttempt | undefined =>
  key === undefined ? undefined : attempts.get(key.node)?.find((each) => isBuild(key, each));

/** What a lane is of. "beside" is a model the item's loads feed too, that the item doesn't connect to. */
export type LaneKind = "load" | "model" | "beside" | "output";

/** One thing that happened: a load's run, or a project run's try at one model. */
export interface Mark {
  readonly key: string;
  readonly look:
    "load" | "load_failed" | "load_stopped" | "load_running" | "untimed" | ModelAttempt["status"];
  readonly from: number;
  readonly to: number;
  readonly attempt?: ModelAttempt;
  /** The loads' runs, which an attempt names when it was the first to include their data. */
  readonly loadRuns: readonly string[];
  /** How many of a kind stand too close together to draw apart. The newest is the one picked. */
  readonly count: number;
}

export interface BuildLane {
  readonly id: string;
  readonly title: string;
  readonly kind: LaneKind;
  /** Why there is nothing to mark, for a lane with no marks. */
  readonly empty: string;
  readonly marks: readonly Mark[];
}

export interface BuildLanes {
  readonly lanes: readonly BuildLane[];
  /** How many more of the item's loads, models, and readers there are than fit. */
  readonly hidden: number;
}

/** How many lanes of each kind are drawn, so a wide trace stays readable. */
const MOST: Readonly<Record<LaneKind, number>> = { load: 6, model: 8, beside: 4, output: 6 };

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
    loadRuns: [],
    count: 1,
  };
}

const LOAD_LOOK = {
  queued: "load_running",
  running: "load_running",
  succeeded: "load",
  failed: "load_failed",
  canceled: "load_stopped",
} as const satisfies Record<LoadInWindow["status"], Mark["look"]>;

/** A load from its start to its end, or to now while it runs. */
function loadMark({ run, status, startedAt, endedAt }: LoadInWindow, until: string): Mark {
  const to = Date.parse(endedAt ?? until);
  return {
    key: `load ${run}`,
    look: LOAD_LOOK[status],
    from: startedAt === undefined ? to : Date.parse(startedAt),
    to,
    loadRuns: [run],
    count: 1,
  };
}

/** How many gaps long one mark drawn for several may get, so a busy day still shows its hours. */
const LONGEST = 4;

/** Oldest first, with those too close to their neighbor to tell apart drawn as one. */
function spaced(marks: readonly Mark[], gap: number): readonly Mark[] {
  const joins = (last: Mark | undefined, mark: Mark): last is Mark =>
    last?.look === mark.look && mark.from - last.to < gap && mark.to - last.from < gap * LONGEST;
  const shown: Mark[] = [];
  for (const mark of marks.toSorted((one, other) => one.to - other.to)) {
    const last = shown.at(-1);
    if (joins(last, mark)) {
      shown[shown.length - 1] = {
        ...mark,
        from: last.from,
        loadRuns: [...last.loadRuns, ...mark.loadRuns],
        count: last.count + 1,
      };
    } else {
      shown.push(mark);
    }
  }
  return shown;
}

/** Titled by the load's job, as a build's own record names it: one connector can have several. */
function loadLanes(nodes: readonly LineageNode[], { answer }: BuildIndex): BuildLane[] {
  const loads = nodes
    .filter(({ layer }) => layer === "raw")
    .flatMap(({ load, dagster }) => load ?? dagster?.job ?? []);
  return [...new Set(loads)].map((load) => ({
    id: `load:${load}`,
    title: load,
    kind: "load",
    empty: answer.loadsTruncated ? "Not known" : "Didn’t run in this time",
    marks: answer.loads
      .filter((each) => each.load === load)
      .map((each) => loadMark(each, answer.until)),
  }));
}

const isModel = ({ id }: LineageNode): boolean => id.startsWith("model:");

function unmarked({ available, attemptsTruncated }: LineageBuilds): string {
  if (!available) {
    return "Builds unknown";
  }
  return attemptsTruncated ? "Too many builds to draw this one’s" : "No build recorded";
}

function modelLane(
  { id, title }: LineageNode,
  kind: LaneKind,
  { answer, attempts, models, runs }: BuildIndex,
): BuildLane {
  const stored = models.get(id)?.stored;
  return {
    id,
    title,
    kind,
    empty: stored === false ? "A view, read when opened" : unmarked(answer),
    marks: (attempts.get(id) ?? []).flatMap(
      (attempt) => markOf(attempt, runs.get(attempt.run)) ?? [],
    ),
  };
}

const outputLane = ({ id, title }: LineageNode): BuildLane => ({
  id,
  title,
  kind: "output",
  empty: "No build of its own",
  marks: [],
});

/** The other stored models the same loads feed, which show what the item's own timing sets apart. */
function besideOf(
  { edges, nodes }: LineageGraph,
  connected: readonly LineageNode[],
  { models }: BuildIndex,
): LineageNode[] {
  const own = new Set(connected.map(({ id }) => id));
  const fed = new Set(
    connected
      .filter(({ layer }) => layer === "raw")
      .flatMap(({ id }) => [...traceConnected(edges, id, { direction: "downstream" }).nodeIds]),
  );
  return nodes.filter(({ id }) => fed.has(id) && !own.has(id) && models.get(id)?.stored === true);
}

/** The first few lanes of a kind, always with the picked item's own. */
function fitting(lanes: readonly BuildLane[], picked: string): readonly BuildLane[] {
  const most = MOST[lanes[0]?.kind ?? "model"];
  const kept = new Set(
    [...lanes.filter(({ id }) => id === picked), ...lanes].slice(0, most).map(({ id }) => id),
  );
  return lanes.filter(({ id }) => kept.has(id));
}

/**
 * The loads, models, and readers the item connects to, each with what happened to it, and the other
 * models its loads feed. Marks nearer than `gap` milliseconds are drawn as one.
 */
export function buildLanesOf(
  graph: LineageGraph,
  picked: string,
  index: BuildIndex,
  gap: number,
): BuildLanes {
  const { nodeIds } = traceConnected(graph.edges, picked);
  const nodes = graph.nodes.filter(({ id }) => id === picked || nodeIds.has(id));
  // The models that hold rows, and the picked one whatever it is.
  const own = nodes.filter(
    (node) => isModel(node) && (node.id === picked || index.models.get(node.id)?.stored === true),
  );
  const kinds = [
    loadLanes(nodes, index),
    own.map((node) => modelLane(node, "model", index)),
    besideOf(graph, nodes, index).map((node) => modelLane(node, "beside", index)),
    nodes.filter(({ layer }) => layer === "cube" || layer === "consumer").map(outputLane),
  ];
  const lanes = kinds
    .flatMap((each) => fitting(each, picked))
    .map((lane) => ({ ...lane, marks: spaced(lane.marks, gap) }));
  return { lanes, hidden: kinds.flat().length - lanes.length };
}
