// Works out which models ran, when, for how long, and why, from the reports dbt_build leaves on
// its runs (concept/data-stack.md#model-builds). A run that succeeded is not a build of every model,
// and a run that says nothing is a gap, never a zero.
import { nodeOfDbt } from "./dbt-node.ts";
import type { BuildRun, BuildRuns } from "../dagster/reads.ts";
import { STORED_KINDS, type ModelResults } from "../dagster/model-results.ts";
import { BACKFILL_TAG, SCHEDULE_TAG, STARTED_BY_TAG } from "../dagster/queue.ts";
import { AFTER_TRIM } from "../loads/drop-runner.ts";
import type {
  BuildCause,
  BuildCounts,
  BuildEvidence,
  LineageBuilds,
  LoadRead,
  ModelAttempt,
  ModelBuilds,
  ProjectRun,
} from "./build-schema.ts";

const AFTER_LOADS_TAG = "analytics/after-loads";
const HISTORY_TAG = "analytics/full-refresh-after-history";
const PARENT_TAG = "dagster/parent_run_id";
const RETRY_TAG = "dagster/retry_number";
/** Dipper Connectors cuts the list of loads here, so a longer one ends partway through a name. */
const LOADS_CUT = 255;
const STORED: ReadonlySet<string> = new Set(STORED_KINDS);

type Reported = ModelResults["models"][number];

interface Attempt {
  readonly run: BuildRun;
  readonly report: ModelResults;
  readonly model: Reported;
}

/** The part of the history to answer with. */
export interface Asked {
  readonly since: string;
  readonly until: string;
  readonly timezone: string;
  /** One model, by its node or name. */
  readonly model?: string | undefined;
  /** One project run. It is read whole, whatever the window. */
  readonly run?: string | undefined;
  readonly limit: number;
}

const said = (value: string | null | undefined): string | undefined => value ?? undefined;
const sum = (values: readonly number[]): number =>
  Math.round(values.reduce((total, value) => total + value, 0) * 1000) / 1000;
const between = (from: string | undefined, to: string | undefined): number | undefined =>
  from === undefined || to === undefined
    ? undefined
    : Math.max(0, (Date.parse(to) - Date.parse(from)) / 1000);

/** The fields that are set, so an unknown one is left out rather than null. */
function known<T extends Record<string, unknown>>(
  fields: T,
): Partial<{ [K in keyof T]: NonNullable<T[K]> }>;
function known(fields: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
}

function median(values: readonly number[]): number | undefined {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const high = sorted[middle];
  const low = sorted.length % 2 === 0 ? sorted[middle - 1] : high;
  return high === undefined || low === undefined ? undefined : (low + high) / 2;
}

function loadsAsking(tags: BuildRun["tags"]): string[] {
  const text = tags[AFTER_LOADS_TAG] ?? "";
  const names = text.split(", ").filter((name) => name !== "");
  return text.length >= LOADS_CUT ? names.slice(0, -1) : names;
}

const CAUSES: readonly (readonly [string, BuildCause])[] = [
  [HISTORY_TAG, "history"],
  [BACKFILL_TAG, "history"],
  [AFTER_TRIM, "history_trim"],
  [AFTER_LOADS_TAG, "loads"],
  [SCHEDULE_TAG, "schedule"],
  [STARTED_BY_TAG, "person"],
];

/** Someone rerunning a run copies its tags, so only an automatic retry keeps the first one's cause. */
function causeOf(tags: BuildRun["tags"]): BuildCause {
  if (tags[PARENT_TAG] !== undefined && tags[RETRY_TAG] === undefined) {
    return "rerun";
  }
  return CAUSES.find(([tag]) => tags[tag] !== undefined)?.[1] ?? "unknown";
}

function attemptOf(tags: BuildRun["tags"]): Pick<ProjectRun, "attempt"> {
  const of = tags[PARENT_TAG];
  if (of === undefined) {
    return {};
  }
  const retry = Number(tags[RETRY_TAG]);
  return { attempt: Number.isInteger(retry) ? { of, number: retry + 1 } : { of } };
}

function evidenceOf({ status, report }: BuildRun): BuildEvidence {
  if (report !== undefined) {
    return report.complete ? "complete" : "partial";
  }
  return status === "queued" || status === "running" ? "pending" : "missing";
}

const countOf = (models: readonly Reported[], status: Reported["status"]): number =>
  models.filter((model) => model.status === status).length;

/** The attempts whose time counts: a skipped model took none. */
const timed = (models: readonly Reported[]): Reported[] =>
  models.filter(({ status }) => status !== "skipped");
const secondsIn = (models: readonly Reported[]): number[] =>
  timed(models).flatMap(({ seconds }) => (typeof seconds === "number" ? [seconds] : []));

/** The time added up, unless nothing recorded any. */
function timeOf(models: readonly Reported[]): { modelSeconds?: number; missingDurations: number } {
  const seconds = secondsIn(models);
  const missingDurations = timed(models).length - seconds.length;
  return seconds.length === 0
    ? { missingDurations }
    : { modelSeconds: sum(seconds), missingDurations };
}

/** What the run's own report says. Without one its models are unknown, so nothing is counted. */
function reportedBy(report: ModelResults | undefined): Partial<ProjectRun> {
  if (report === undefined) {
    return {};
  }
  const { models, unchanged, scope, tests } = report;
  const counts: BuildCounts = {
    built: countOf(models, "built"),
    failed: countOf(models, "failed"),
    skipped: countOf(models, "skipped"),
    unchanged: unchanged.length,
  };
  return { ...timeOf(models), scope, counts, tests };
}

function projectRunOf(run: BuildRun): ProjectRun {
  const { id, status, askedAt, startedAt, endedAt, tags, report } = run;
  return {
    id,
    status,
    cause: causeOf(tags),
    loads: loadsAsking(tags),
    ...attemptOf(tags),
    askedAt,
    ...known({
      startedAt,
      endedAt,
      queueSeconds: between(askedAt, startedAt),
      elapsedSeconds: between(startedAt, endedAt),
    }),
    ...reportedBy(report),
    evidence: evidenceOf(run),
  };
}

/**
 * The loads whose data the attempt was the first of its model to include: of a dataset the model
 * reads that changed, ended after the model's last build read its inputs. Two things that happened
 * near each other are not linked by that alone.
 */
function newLoadsOf({ report, model }: Attempt): Pick<ModelAttempt, "newLoads" | "loadsKnown"> {
  const { inputs, since } = model;
  if (!Array.isArray(inputs) || typeof since !== "string") {
    return { newLoads: [], loadsKnown: false };
  }
  const read = report.loads.filter(
    ({ dataset, ended_at: ended }) =>
      typeof dataset === "string" &&
      inputs.includes(dataset) &&
      Date.parse(ended) > Date.parse(since),
  );
  const datasets = new Set(read.map(({ dataset }) => dataset));
  const wholeSpan =
    typeof report.loads_since === "string" && Date.parse(report.loads_since) <= Date.parse(since);
  return {
    newLoads: read.map(loadOf),
    loadsKnown: inputs.length === 0 || (wholeSpan && inputs.every((name) => datasets.has(name))),
  };
}

function modelAttemptOf(attempt: Attempt): ModelAttempt {
  const { run, model } = attempt;
  return {
    node: nodeOfDbt(model.id),
    run: run.id,
    status: model.status,
    ...known({
      startedAt: said(model.started_at),
      endedAt: said(model.ended_at),
      seconds: model.status === "skipped" ? undefined : (model.seconds ?? undefined),
    }),
    why: model.why,
    ...(model.status === "skipped" ? { newLoads: [], loadsKnown: true } : newLoadsOf(attempt)),
  };
}

const endOf = ({ endedAt, startedAt, askedAt }: BuildRun): string =>
  endedAt ?? startedAt ?? askedAt;

/** When the attempt happened: when dbt finished it, or for one with no time, when its run did. */
const timeAt = ({ run, model }: Attempt): string => model.ended_at ?? endOf(run);

const newestFirst = (one: Attempt, other: Attempt): number =>
  Date.parse(timeAt(other)) - Date.parse(timeAt(one));

/** Each model's last build as one report knew it: those it left alone, and those it built. */
const lastBuildsIn = ({ last_built: left, models }: ModelResults): [string, string][] => [
  ...Object.entries(left),
  ...models.flatMap(({ id, status, ended_at: ended }): [string, string][] =>
    status === "built" && typeof ended === "string" ? [[id, ended]] : [],
  ),
];

/** Each model's latest known build, from every report read. */
function latestBuilds({ runs, before }: BuildRuns): Map<string, string> {
  const reports = [...runs, before].flatMap((run) => (run?.report ? [run.report] : []));
  const latest = new Map<string, string>();
  for (const [id, at] of reports.flatMap(lastBuildsIn)) {
    const other = latest.get(id);
    if (other === undefined || Date.parse(at) > Date.parse(other)) {
      latest.set(id, at);
    }
  }
  return latest;
}

function lastSuccessOf(
  attempts: readonly Attempt[],
  earlier: string | undefined,
): Pick<ModelBuilds, "lastSuccess"> {
  const last = attempts.find(({ model }) => model.status === "built");
  if (last !== undefined) {
    return { lastSuccess: { at: timeAt(last), run: last.run.id } };
  }
  return earlier === undefined ? {} : { lastSuccess: { at: earlier } };
}

interface Seen {
  readonly attempts: Attempt[];
  unchanged: number;
}

function modelBuildsOf(id: string, seen: Seen, earlier: string | undefined): ModelBuilds {
  const attempts = seen.attempts.toSorted(newestFirst);
  const models = attempts.map(({ model }) => model);
  const kind = models[0]?.kind;
  const samples = secondsIn(models.filter(({ status }) => status === "built"));
  const usualSeconds = median(samples);
  const node = nodeOfDbt(id);
  return {
    node,
    name: node.slice("model:".length),
    kind: kind ?? "unknown",
    // Only a stored model's last build is reported while it stays unchanged.
    stored: kind === undefined ? earlier !== undefined : STORED.has(kind),
    builds: countOf(models, "built"),
    failures: countOf(models, "failed"),
    skips: countOf(models, "skipped"),
    unchanged: seen.unchanged,
    ...lastSuccessOf(attempts, earlier),
    ...(usualSeconds === undefined ? {} : { usualSeconds }),
    samples: samples.length,
    ...timeOf(models),
  };
}

/** Each model by its dbt ID. */
function byModel(runs: readonly BuildRun[], within: (at: string) => boolean) {
  const found = new Map<string, Seen>();
  const seenOf = (id: string): Seen => {
    const seen = found.get(id) ?? { attempts: [], unchanged: 0 };
    found.set(id, seen);
    return seen;
  };
  for (const run of runs) {
    const { report } = run;
    if (report === undefined) {
      continue;
    }
    for (const model of report.models) {
      const attempt = { run, report, model };
      if (within(timeAt(attempt))) {
        seenOf(model.id).attempts.push(attempt);
      }
    }
    if (within(endOf(run))) {
      report.unchanged.forEach((id) => (seenOf(id).unchanged += 1));
    }
  }
  return found;
}

const loadOf = ({ job, run, ended_at: endedAt }: ModelResults["loads"][number]): LoadRead => ({
  load: job,
  run,
  endedAt,
});

/** Several builds may list the same load. */
function loadsIn(runs: readonly BuildRun[], within: (at: string) => boolean): LoadRead[] {
  const loads = runs.flatMap(({ report }) => report?.loads ?? []);
  return [...new Map(loads.map((load) => [load.run, loadOf(load)])).values()]
    .filter(({ endedAt }) => within(endedAt))
    .toSorted((one, other) => Date.parse(other.endedAt) - Date.parse(one.endedAt));
}

function gapOf(runs: readonly BuildRun[], shown: number, { model }: Asked): string | undefined {
  const ended = runs.filter((run) => evidenceOf(run) !== "pending");
  const silent = ended.filter(({ report }) => report === undefined);
  if (silent.length > 0 && silent.length === ended.length) {
    return silent.some(({ unreadable }) => unreadable)
      ? "These builds report in a form this Dipper can't read. Update Dipper."
      : "These builds don't say what they did to each model. Dipper Connectors records it from its next release on, so update it, and later builds show here. Earlier ones stay unknown.";
  }
  if (silent.length > 0) {
    return `${String(silent.length)} of ${String(ended.length)} project runs left no report, as one that was stopped partway does. What they built is unknown and isn't counted.`;
  }
  if (model !== undefined && shown === 0) {
    return `No project run in this window built ${model}, left it unchanged, or failed on it. Check its name with lineage.get.`;
  }
  return runs.length === 0 ? "The dbt project didn't run in this window." : undefined;
}

const onceEach = <T extends { readonly id: string }>(items: readonly T[]): T[] => [
  ...new Map(items.map((item) => [item.id, item])).values(),
];

const withEachModelOnce = (run: BuildRun): BuildRun =>
  run.report === undefined
    ? run
    : {
        ...run,
        report: {
          ...run.report,
          models: onceEach(run.report.models),
          unchanged: [...new Set(run.report.unchanged)],
        },
      };

/** The history of a window or of one run. Runs and models repeated in a reply count once. */
export function buildHistory(found: BuildRuns, asked: Asked): LineageBuilds {
  const { since, until, timezone, model, run, limit } = asked;
  const from = Date.parse(since);
  const to = Date.parse(until);
  // An old run whose tags someone edited is listed too, as Dagster goes by when it last changed.
  const during = ({ status, endedAt, askedAt }: BuildRun): boolean =>
    Date.parse(askedAt) < to &&
    (status === "queued" || status === "running" || Date.parse(endedAt ?? askedAt) >= from);
  const runs = onceEach(found.runs)
    .filter((each) => run !== undefined || during(each))
    .map(withEachModelOnce);
  const wanted = model === undefined || model.startsWith("model:") ? model : `model:${model}`;
  const within = (at: string): boolean =>
    run !== undefined || (Date.parse(at) >= from && Date.parse(at) < to);
  const latest = latestBuilds(found);
  const seen = [...byModel(runs, within)].filter(
    ([id]) => wanted === undefined || nodeOfDbt(id) === wanted,
  );
  const models = seen
    .map(([id, each]) => modelBuildsOf(id, each, latest.get(id)))
    .toSorted((a, b) => b.builds - a.builds || a.name.localeCompare(b.name));
  const attempts = seen
    .flatMap(([, each]) => each.attempts)
    .filter((each) => wanted !== undefined || run !== undefined || STORED.has(each.model.kind))
    .toSorted(newestFirst);
  const gap = gapOf(runs, seen.length, asked);
  return {
    since,
    until,
    timezone,
    available: runs.some(({ report }) => report !== undefined),
    ...(gap === undefined ? {} : { gap }),
    runs: runs.map(projectRunOf),
    models,
    attempts: attempts.slice(0, limit).map(modelAttemptOf),
    loads: loadsIn(runs, within),
    truncated: found.truncated || attempts.length > limit,
  };
}

/** The answer where no history can be read, and why. */
export const noHistory = ({ since, until, timezone }: Asked, gap: string): LineageBuilds => ({
  since,
  until,
  timezone,
  available: false,
  gap,
  runs: [],
  models: [],
  attempts: [],
  loads: [],
  truncated: false,
});
