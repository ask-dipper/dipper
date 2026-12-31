// Where each model with a refresh rule stands: waiting, built, or in need of someone, and how old
// the data it holds is (concept/data-stack.md#refresh-rules). A project run that succeeded says
// nothing by itself: only what that run says it did about the rule counts.
import type { BuildRun } from "../dagster/reads.ts";
import type { RuleResult } from "../dagster/model-results.ts";
import { isRecord } from "../json.ts";
import type { PastLoads } from "./refresh-data-age.ts";
import { dataOf, type HeldData } from "./refresh-data-age.ts";
import type { Stack } from "./refresh-activation.ts";
import { loadProblem, type Regular } from "./refresh-loads.ts";
import type { RefreshProblem, RefreshRule, RefreshStanding } from "./refresh-schema.ts";
import { isAutomatic, named, ruleWords } from "./refresh-words.ts";
import { isSameRule, rulesHeld } from "./refresh-yaml.ts";
import type { LineageGraph } from "./schema.ts";
import { DBT_BUILD_JOB } from "../toolkit/connector-jobs.ts";

const HOUR_MS = 3_600_000;

export interface StandingSource {
  readonly graph: Pick<LineageGraph, "nodes" | "edges">;
  readonly rules: ReadonlyMap<string, RefreshRule>;
  readonly loads: ReadonlyMap<string, Regular> | undefined;
  readonly stack: Stack;
  readonly past: PastLoads;
  readonly now: Date;
  /** One model's rule. Every one, unset. */
  readonly only?: string;
}

type State = RefreshStanding["state"];

interface Ruled {
  readonly name: string;
  readonly rule: RefreshRule;
  readonly titleOf: (load: string) => string;
  /** What the newest build that says anything of the rule did about it. */
  readonly entry: RuleResult | undefined;
  readonly cutShort: boolean;
  readonly held: boolean | undefined;
}

interface Newest {
  readonly entry: RuleResult | undefined;
  /** Whether a run since then failed or was stopped without a word on any rule. */
  readonly cutShort: boolean;
}

const FAILED: ReadonlySet<string> = new Set(["failed", "canceled"]);

/** A run that ended badly before it said what it did with any rule. */
const endedSilent = ({ status, report }: BuildRun): boolean =>
  FAILED.has(status) && (report?.refresh?.length ?? 0) === 0;

/** What the newest run that says anything of the model's rule did about it. */
function newestOf({ builds }: Stack, model: string): Newest {
  const runs = [builds?.runs ?? [], builds?.before ?? []].flat();
  const said = runs.map(({ report }) => report?.refresh?.find((each) => each.model === model));
  const place = said.findIndex((entry) => entry !== undefined);
  const newer = runs.slice(0, place === -1 ? runs.length : place);
  return { entry: said[place], cutShort: newer.some((run) => endedSilent(run)) };
}

/** Whether what a build said was about the rule as it is now. */
const isOfRule = ({ entry, rule, name }: Ruled): boolean =>
  isRecord(entry?.rule) && isSameRule(rulesHeld({ [name]: entry.rule }).get(name) ?? {}, rule);

const BY_ENTRY: Readonly<Record<RuleResult["state"], State>> = {
  builds: "built",
  waiting: "waiting",
  stopped: "stopped",
  not_applied: "not_held",
  follows_loads: "follows_loads",
};

function stateOf(ruled: Ruled): State {
  const { rule, entry, held } = ruled;
  if (held === false) {
    return "not_held";
  }
  if (isAutomatic(rule)) {
    return "follows_loads";
  }
  if (entry === undefined || !isOfRule(ruled)) {
    return "no_build";
  }
  return entry.state === "builds" && entry.still_due ? "failed" : BY_ENTRY[entry.state];
}

/** The loads it waits for, as long as the rule still follows them. */
const waitingFor = ({ rule, entry }: Ruled, state: State): string[] =>
  state === "waiting"
    ? (entry?.waiting_for ?? []).filter((load) => rule.after?.includes(load) === true)
    : [];

const DATE = /^\d{4}-\d{2}-\d{2}$/u;

function waitingWords({ entry, titleOf }: Ruled, waits: readonly string[]): string {
  if (waits.length === 0) {
    return "It waits for its next time. Until then it keeps the data of its last build.";
  }
  const period = entry?.period ?? "";
  const date = DATE.test(period) ? ` for ${period}` : "";
  return `It waits for the scheduled refresh of ${named(waits.map(titleOf))} to succeed${date}. Until then it keeps the data of its last build.`;
}

const TEXT: Readonly<Record<Exclude<State, "waiting">, string>> = {
  built: "Its last build included everything that was due.",
  failed:
    "It is still due: its last build failed, or a test that reads it did. The next project run tries again.",
  stopped: "Dipper Connectors left it as it was, since building it could leave rows out.",
  not_held: "The running stack doesn't apply this rule, so any load it reads builds it.",
  no_build: "No build has said what it did under this rule yet. The next project run goes by it.",
  follows_loads: "It is built after any load it reads. Only its limit on age is checked.",
};

const problem = (code: string, text: string): RefreshProblem => ({ code, text });

/** A load it waits for whose last run didn't work, which only another run can fix. */
function failedProblems(
  { entry, titleOf }: Ruled,
  name: string,
  { load }: Regular,
): RefreshProblem[] {
  const { status } = load.lastRun ?? {};
  const isLate = entry?.state === "waiting" && entry.waiting_for.includes(name);
  if (!isLate || (status !== "failed" && status !== "canceled")) {
    return [];
  }
  const how = status === "failed" ? "failed" : "was stopped";
  return [
    problem(
      "trigger_failed",
      `${titleOf(name)}'s last run ${how}, so it waits until one succeeds.`,
    ),
  ];
}

/** Why the loads it follows wouldn't make it due. */
function triggerProblems(ruled: Ruled, loads: StandingSource["loads"]): RefreshProblem[] {
  if (loads === undefined) {
    return [];
  }
  return (ruled.rule.after ?? []).flatMap((name) => {
    const load = loads.get(name);
    if (load === undefined) {
      return [problem("trigger_missing", `It follows ${name}, and there is no such load.`)];
    }
    const off = loadProblem(load);
    return off === undefined ? failedProblems(ruled, name, load) : [problem("trigger_off", off)];
  });
}

/** Whether anything would start the build that a rule, once met, makes due. */
function buildProblems({ rule }: Ruled, loads: StandingSource["loads"]): RefreshProblem[] {
  const build = loads?.get(DBT_BUILD_JOB)?.load;
  if (build === undefined || isAutomatic(rule)) {
    return [];
  }
  // A time of day has a schedule of its own, which works with the sensor off.
  const starts = rule.at === undefined ? (build.sensors ?? []) : build.schedules;
  return starts.some(({ on }) => on)
    ? []
    : [
        problem(
          "builds_off",
          "What starts dbt_build is off, so nothing builds this once it is due.",
        ),
      ];
}

const hoursOf = (ms: number): string => {
  const hours = Math.floor(ms / HOUR_MS);
  return `${String(hours)} ${hours === 1 ? "hour" : "hours"}`;
};

/** Data past the stated limit, or of an age nobody can tell. */
function ageProblems({ rule, titleOf }: Ruled, data: HeldData, now: Date): RefreshProblem[] {
  const { maxAgeHours } = rule;
  if (maxAgeHours === undefined) {
    return [];
  }
  const limit = maxAgeHours * HOUR_MS;
  const late = data.loads.flatMap(({ load, at, pace }) => {
    const age = now.getTime() - at;
    // One whose own schedule is slower than the limit can never keep to it, rule or no rule.
    return age <= limit || (pace !== undefined && pace * 60_000 >= limit)
      ? []
      : [`its ${titleOf(load)} data is ${hoursOf(age)} old`];
  });
  return [
    ...(late.length === 0
      ? []
      : [
          problem(
            "overdue",
            `Past its limit of ${hoursOf(limit)}: ${named(late)}, counted from when it was loaded.`,
          ),
        ]),
    ...(data.known
      ? []
      : [
          problem(
            "coverage_unknown",
            "Nothing says how old some of its data is, so its limit can't be checked.",
          ),
        ]),
  ];
}

const LEFT_OUT: ReadonlySet<State> = new Set(["stopped", "not_held"]);

function ownProblems(ruled: Ruled, state: State): RefreshProblem[] {
  const { entry, held, cutShort } = ruled;
  if (held === false) {
    return [
      problem(
        "not_in_force",
        "client.yaml has this rule, and the running stack doesn't. Preview it and save it again, or return the model to Automatic.",
      ),
    ];
  }
  const said = entry?.problem ?? "";
  if (said !== "" && LEFT_OUT.has(state)) {
    return [problem(state === "stopped" ? "stopped" : "not_applied", said)];
  }
  return [
    ...(state === "failed" ? [problem("build_failed", TEXT.failed)] : []),
    ...(cutShort
      ? [
          problem(
            "builds_failing",
            "A newer project run failed or was stopped before it said what it did here, so this may be out of date.",
          ),
        ]
      : []),
  ];
}

/** Whether the running stack holds the model to this rule. Undefined when it couldn't be asked. */
function isInForce({ held }: Stack, name: string, rule: RefreshRule): boolean | undefined {
  if (held === "unread") {
    return undefined;
  }
  const inForce = held === "none" ? undefined : held.get(name);
  return inForce !== undefined && isSameRule(inForce, rule);
}

function problemsOf(
  ruled: Ruled,
  state: State,
  data: HeldData,
  { graph, loads, now }: StandingSource,
): RefreshProblem[] {
  const { name } = ruled;
  if (!graph.nodes.some(({ id }) => id === `model:${name}`)) {
    return [
      problem(
        "unknown_model",
        `The project has no model named ${name}. Ask in the chat to return it to Automatic, which takes the rule out.`,
      ),
    ];
  }
  return [
    ...ownProblems(ruled, state),
    ...triggerProblems(ruled, loads),
    ...buildProblems(ruled, loads),
    ...ageProblems(ruled, data, now),
  ];
}

function standingOf(name: string, rule: RefreshRule, source: StandingSource): RefreshStanding {
  const { graph, loads, stack, past } = source;
  const node = `model:${name}`;
  const titleOf = (load: string) => loads?.get(load)?.load.title ?? load;
  const ruled: Ruled = {
    name,
    rule,
    titleOf,
    ...newestOf(stack, name),
    held: isInForce(stack, name, rule),
  };
  const state = stateOf(ruled);
  const waits = waitingFor(ruled, state);
  const data = dataOf(node, ruled.entry, { graph, loads, rules: source.rules, past });
  return {
    node,
    name,
    rule,
    words: ruleWords(rule, titleOf),
    state,
    text: state === "waiting" ? waitingWords(ruled, waits) : TEXT[state],
    waitingFor: waits,
    ...(typeof ruled.entry?.read_at === "string" ? { readAt: ruled.entry.read_at } : {}),
    ...(data.oldest === undefined ? {} : { oldestData: new Date(data.oldest).toISOString() }),
    coverage: data.known ? "known" : "unknown",
    problems: problemsOf(ruled, state, data, source),
  };
}

/** Every model with a rule, those that need someone first. */
export function standingsOf(source: StandingSource): RefreshStanding[] {
  return [...source.rules]
    .filter(([name]) => source.only === undefined || source.only === name)
    .map(([name, rule]) => standingOf(name, rule, source))
    .toSorted(
      (one, other) =>
        Number(other.problems.length > 0) - Number(one.problems.length > 0) ||
        one.name.localeCompare(other.name),
    );
}
