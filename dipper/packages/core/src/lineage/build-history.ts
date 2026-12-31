// Works out which models ran, when, for how long, and why, from the reports dbt_build leaves on
// its runs (concept/data-stack.md#model-builds). A run that succeeded is not a build of every model,
// and a run that says nothing is a gap, never a zero.
import { nodeOfDbt } from "./dbt-node.ts";
import type { BuildRun, BuildRuns } from "../dagster/reads.ts";
import { STORED_KINDS, type ModelResults, type RuleResult } from "../dagster/model-results.ts";
import { BACKFILL_TAG, SCHEDULE_TAG, STARTED_BY_TAG } from "../dagster/queue.ts";
import { AFTER_TRIM } from "../loads/drop-runner.ts";
import type { RunHistory } from "../loads/run-reader.ts";
import type {
  BuildCause,
  BuildCounts,
  BuildEvidence,
  LineageBuilds,
  LoadInWindow,
  LoadRead,
  ModelAttempt,
  ModelBuilds,
  ProjectRun,
} from "./build-schema.ts";

const AFTER_LOADS_TAG = "analytics/after-loads";
const REFRESH_DUE_TAG = "analytics/refresh-due";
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
  [REFRESH_DUE_TAG, "refresh_rule"],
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

/** The loads whose data the attempt was the first of its model to include, as its run found them. */
function newLoadsOf({ report, model }: Attempt): Pick<ModelAttempt, "newLoads" | "loadsKnown"> {
  const newLoads = model.loads.flatMap((place) => {
    const load = report.loads[place];
    return load === undefined ? [] : [loadOf(load)];
  });
  return { newLoads, loadsKnown: model.loads_known && newLoads.length === model.loads.length };
}

function modelAttemptOf(attempt: Attempt): ModelAttempt {
  const { run, report, model } = attempt;
  const rule = report.refresh?.find(({ id }) => id === model.id);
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
    ...(rule?.state === "builds" ? { rule: rule.why } : {}),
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

/** Each model's latest known build before `until`, from every report read. */
function latestBuilds({ runs, before }: BuildRuns, until: number): Map<string, string> {
  const reports = [...runs, before].flatMap((run) => (run?.report ? [run.report] : []));
  const latest = new Map<string, string>();
  const inTime = reports.flatMap(lastBuildsIn).filter(([, at]) => Date.parse(at) < until);
  for (const [id, at] of inTime) {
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
  waits: number;
  /** What the newest run did about its refresh rule. */
  rule?: RuleResult;
}

/** The states in which a run leaves a model as it was, though its inputs may have newer data. */
const LEFT: ReadonlySet<RuleResult["state"]> = new Set(["waiting", "stopped"]);

function ruleOf({ rule }: Seen): Pick<ModelBuilds, "rule"> {
  if (rule === undefined) {
    return {};
  }
  const { state, waiting_for: waiting, read_at: readAt, problem } = rule;
  return {
    rule: {
      state,
      waitingFor: waiting,
      ...known({ readAt: said(readAt), problem: said(problem) }),
    },
  };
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
    waits: seen.waits,
    ...ruleOf(seen),
    ...known({ latest: models[0]?.status }),
    ...lastSuccessOf(attempts, earlier),
    ...(usualSeconds === undefined ? {} : { usualSeconds }),
    samples: samples.length,
    ...timeOf(models),
  };
}

/** The newest run that says anything of rules says where each stands: one it leaves out is gone. */
function noteRules(
  { refresh = [] }: ModelResults,
  seenOf: (id: string) => Seen,
  isNewest: boolean,
): void {
  for (const rule of refresh) {
    if (typeof rule.id === "string") {
      const seen = seenOf(rule.id);
      seen.waits += LEFT.has(rule.state) ? 1 : 0;
      if (isNewest && rule.rule !== null) {
        seen.rule = rule;
      }
    }
  }
}

/** Each model by its dbt ID. */
function byModel(runs: readonly BuildRun[], within: (at: string) => boolean) {
  const found = new Map<string, Seen>();
  const seenOf = (id: string): Seen => {
    const seen = found.get(id) ?? { attempts: [], unchanged: 0, waits: 0 };
    found.set(id, seen);
    return seen;
  };
  const newest = runs.find(({ report }) => report?.refresh !== undefined)?.report;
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
      noteRules(report, seenOf, report === newest);
    }
  }
  return found;
}

const loadOf = ({ job, run, ended_at: endedAt }: ModelResults["loads"][number]): LoadRead => ({
  load: job,
  run,
  endedAt,
});

/** The loads' runs of the window, as Dagster lists them. */
export interface LoadRuns {
  readonly runs: RunHistory["runs"];
  readonly truncated: boolean;
}

const loadInWindow = (run: LoadRuns["runs"][number]): LoadInWindow => ({
  load: run.job,
  run: run.id,
  status: run.status,
  ...(run.backfillId === undefined ? {} : { history: true }),
  ...known({ startedAt: run.startedAt, endedAt: run.endedAt }),
});

const lastSeen = ({ startedAt, endedAt }: LoadInWindow): number =>
  Date.parse(endedAt ?? startedAt ?? "") || Number.POSITIVE_INFINITY;

/** The loads that ran. Where Dagster couldn't list them, those a build recorded. */
function loadsIn(
  runs: readonly BuildRun[],
  loads: LoadRuns | undefined,
  within: (at: string) => boolean,
): Pick<LineageBuilds, "loads" | "loadsTruncated"> {
  const recorded = runs
    .flatMap(({ report }) => report?.loads ?? [])
    .map((load): LoadInWindow => ({ ...loadOf(load), status: "succeeded" }));
  const listed = loads?.runs.map(loadInWindow) ?? [];
  const each = new Map([...recorded, ...listed].map((load) => [load.run, load]));
  return {
    loads: [...each.values()]
      .filter(({ endedAt }) => endedAt === undefined || within(endedAt))
      .toSorted((one, other) => lastSeen(other) - lastSeen(one)),
    loadsTruncated: loads?.truncated ?? true,
  };
}

const TOO_OLD =
  "These builds don't say what they did to each model. Dipper Connectors records it from its next release on, so update it, and later builds show here. Earlier ones stay unknown.";
const UNREADABLE = "These builds report in a form this Dipper can't read. Update Dipper.";

/** Why the one run asked for says nothing. */
function gapOfRun({ status, unreadable }: BuildRun): string {
  if (unreadable === true) {
    return UNREADABLE;
  }
  return status === "canceled"
    ? "This run was stopped before it could say what it built, so that is unknown."
    : "This run left no report, so what it built is unknown. It was cut off partway, or it ran before Dipper Connectors recorded this.";
}

function gapOfAll(silent: readonly BuildRun[], reporting: boolean): string {
  if (silent.some(({ unreadable }) => unreadable)) {
    return UNREADABLE;
  }
  // Another run that reports, or one a person stopped, shows the toolkit isn't what is missing.
  return reporting || silent.every(({ status }) => status === "canceled")
    ? "Every project run in this window was stopped before it could say what it built, so that is unknown."
    : TOO_OLD;
}

function gapOfRuns({ runs, before }: BuildRuns, asked: Asked): string | undefined {
  const ended = runs.filter((run) => evidenceOf(run) !== "pending");
  const silent = ended.filter(({ report }) => report === undefined);
  const [first] = silent;
  if (first === undefined) {
    return ended.length === 0 && runs.length > 0
      ? "A project run is still going or waiting. What it does to each model shows once it ends."
      : undefined;
  }
  if (asked.run !== undefined) {
    return gapOfRun(first);
  }
  return silent.length === ended.length
    ? gapOfAll(silent, before?.report !== undefined)
    : `${String(silent.length)} of ${String(ended.length)} project runs left no report, as one that was stopped partway does. What they built is unknown and isn't counted.`;
}

/** Why the model asked for isn't there. */
function gapOfModel(runs: readonly BuildRun[], node: string, model: string): string {
  const waiting = runs
    .flatMap(({ report }) => report?.not_loaded ?? [])
    .some((id) => nodeOfDbt(id) === node);
  return waiting
    ? `${model} isn't built yet: its raw tables have never loaded.`
    : `No project run in this window built ${model}, left it unchanged, or failed on it. Check its name with lineage.get.`;
}

function gapOf(
  found: BuildRuns,
  asked: Asked,
  missing: string | undefined,
): Pick<LineageBuilds, "gap"> {
  const gap =
    gapOfRuns(found, asked) ??
    (asked.model === undefined || missing === undefined
      ? undefined
      : gapOfModel(found.runs, missing, asked.model)) ??
    (found.runs.length === 0 ? "The dbt project didn't run in this window." : undefined);
  return gap === undefined ? {} : { gap };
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
export function buildHistory(found: BuildRuns, asked: Asked, loads?: LoadRuns): LineageBuilds {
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
  const latest = latestBuilds(found, run === undefined ? to : Number.POSITIVE_INFINITY);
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
  return {
    since,
    until,
    timezone,
    available: runs.some(({ report }) => report !== undefined),
    ...gapOf({ ...found, runs }, asked, seen.length === 0 ? wanted : undefined),
    runs: runs.map(projectRunOf),
    models,
    attempts: attempts.slice(0, limit).map(modelAttemptOf),
    ...loadsIn(runs, loads, within),
    truncated: found.truncated,
    attemptsTruncated: attempts.length > limit,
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
  attemptsTruncated: false,
  loadsTruncated: true,
});
