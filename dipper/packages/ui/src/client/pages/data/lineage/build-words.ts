// The words the Refresh and Execution time views use for what builds did. A time or a cause nobody
// recorded is called unknown, never zero.
import type { LineageNode, ModelAttempt, ModelBuilds, ProjectRun } from "@dipper/core/browser";
import type { Clock } from "../../../data/clock.ts";
import { counted } from "../../../data/format.ts";
import { durationInWords } from "../../../data/time-axis.ts";
import type { BuildIndex, LineageShow } from "./builds.ts";
import { agoText, HEALTH } from "./lineage-labels.tsx";

export const tookWords = (seconds: number): string =>
  seconds < 1 ? "under 1 sec" : durationInWords(seconds * 1000);

/** The time zone in words, such as "New York time". */
export const zoneWords = (timezone: string): string =>
  `${timezone.slice(timezone.lastIndexOf("/") + 1).replaceAll("_", " ")} time`;

export const STATUS_WORD: Readonly<Record<ModelAttempt["status"], string>> = {
  built: "Built",
  failed: "Failed",
  skipped: "Skipped",
};

const WHY: Readonly<Record<string, string>> = {
  new_load: "New data arrived in a source it reads.",
  unknown_input: "Dipper can’t tell whether something it reads changed, so it was built.",
  project_changed: "Its definition changed, or something it’s built from did.",
  not_built_before: "It hadn’t been built here before.",
  always_builds: "It’s built every time.",
  whole_project: "This run built the whole project.",
  refresh_rule: "A refresh rule made it, or something it reads, due.",
  upstream_failed: "Something it reads failed, so it was left as it was.",
};

/** Why a model with a refresh rule was built other than because its rule was met. */
const OVERRIDE: Readonly<Record<string, string>> = {
  not_automatic: "A run someone started builds every model, whatever its rule.",
  project_changed: "A change to its definition doesn’t wait for its rule.",
  rule_removed: "Its rule was taken out, so it got what it had waited for.",
  tests_not_passed: "A test of its last build didn’t pass, so it was still due.",
  read_stopped: "A model it reads had been stopped, and has been built since.",
  gap_too_long:
    "Rows had waited longer to reach it than its SQL reads back, so all its rows were built again.",
};

export const whyWords = ({ why, rule }: Pick<ModelAttempt, "why" | "rule">): string => {
  const said = rule === undefined ? undefined : OVERRIDE[rule];
  // An exception to the rule is said in full, so the rule isn't named as the reason too.
  const codes = said === undefined ? why : why.filter((code) => code !== "refresh_rule");
  const known = [
    ...codes.flatMap((code) => WHY[code] ?? []),
    ...(said === undefined ? [] : [said]),
  ];
  return known.length === 0 ? "The run didn’t say why." : known.join(" ");
};

const CAUSE: Readonly<Record<ProjectRun["cause"], string>> = {
  loads: "Loads finished",
  refresh_rule: "A time of day a refresh rule names",
  history: "A history load ended",
  history_trim: "Old history was trimmed",
  schedule: "A schedule",
  rerun: "Someone ran an earlier run again",
  person: "Someone started it in Dipper",
  unknown: "Unknown",
};

/** A rerun carries the first run's loads, which didn't ask for it. */
export const causeWords = ({ cause, loads }: ProjectRun): string =>
  loads.length === 0 || cause === "rerun" ? CAUSE[cause] : `${CAUSE[cause]}: ${loads.join(", ")}`;

const RESULT: Readonly<Record<ProjectRun["status"], string>> = {
  queued: "Waiting to start",
  running: "Still going",
  succeeded: "Succeeded",
  failed: "Failed",
  canceled: "Stopped",
};

/** How the project run went, which isn't how any one model did. */
export const resultWords = ({ status, evidence }: ProjectRun): string =>
  evidence === "partial"
    ? `${RESULT[status]}. It ended before it said what it did to every model.`
    : RESULT[status];

/** What is set to refresh an item, which says nothing of whether it has been. */
export function ruleWords({ refresh, layer }: LineageNode): string {
  if (layer === "cube" || layer === "consumer") {
    return "Nothing. It reads the tables it’s connected to when someone opens it.";
  }
  if (refresh === undefined) {
    return "Unknown";
  }
  const { rule, on, when } = refresh;
  if (rule === "automatic") {
    return on ? "Automatic, after loads it reads" : "By hand. Building after loads is off.";
  }
  if (rule === "by_hand" || (rule === "own_rule" && !on)) {
    return "By hand";
  }
  return on ? when.join(", ") : `Off (${when.join(", ")})`;
}

/** What a card says in these views. */
export interface CardBuilds {
  readonly text: string;
  /** Set for something wrong, which the text says too. */
  readonly pill?: string;
  /** How its time compares with the longest, from 0 to 1. */
  readonly share?: number;
}

const VIEW = "View, read when opened";

/** What a load's card says first when its own data is late or its last run failed. */
const sourceTrouble = { stale: "Late", failed: "Load failed" } as const;

function loadCard(node: LineageNode, show: LineageShow): CardBuilds {
  if (show === "time") {
    return { text: "Loaded, not built" };
  }
  const { refresh, freshness } = node;
  const rule = refresh?.rule === "schedule" && !refresh.on ? "Schedule off" : ruleWords(node);
  return freshness === undefined || freshness.status === "fresh"
    ? { text: rule }
    : { text: `${sourceTrouble[freshness.status]} · ${rule}`, pill: HEALTH[freshness.status].pill };
}

const TROUBLE = {
  failed: { word: "Last build failed", pill: HEALTH.failed.pill },
  skipped: { word: "Skipped after a failure", pill: HEALTH.stale.pill },
} as const;

const WAITS = { word: "Waiting", pill: "bg-info-bg text-foreground" };
const LEFT = { word: "Stopped", pill: HEALTH.failed.pill };

const OLD_INPUT = { word: "Old input", pill: HEALTH.stale.pill };

function builtWords(
  { stored, lastSuccess, builds }: ModelBuilds,
  clock: Clock | undefined,
): readonly string[] {
  if (!stored) {
    return [VIEW];
  }
  const ago = agoText(lastSuccess?.at, clock);
  return [
    ago === undefined ? "Last build unknown" : `Built ${ago}`,
    ...(builds === 0 ? [] : [counted(builds, "build")]),
  ];
}

function troubleOf({ latest, rule }: ModelBuilds, behind: boolean) {
  if (rule?.state === "stopped") {
    return LEFT;
  }
  if (latest === "failed" || latest === "skipped") {
    return TROUBLE[latest];
  }
  // It waits on purpose, and its inputs may have newer data: neither wrong nor up to date.
  if (rule?.state === "waiting") {
    return WAITS;
  }
  return behind ? OLD_INPUT : undefined;
}

/** What is wrong comes first, since a card cuts a long line short. */
function refreshCard(model: ModelBuilds, behind: boolean, clock: Clock | undefined): CardBuilds {
  const trouble = troubleOf(model, behind);
  const built = builtWords(model, clock).join(" · ");
  return trouble === undefined
    ? { text: built }
    : {
        text: `${trouble.word} · ${built.charAt(0).toLowerCase()}${built.slice(1)}`,
        pill: trouble.pill,
      };
}

function timeCard(model: ModelBuilds, most: number): CardBuilds {
  const { modelSeconds, usualSeconds, missingDurations: missing, stored } = model;
  if (!stored) {
    return { text: VIEW };
  }
  if (modelSeconds === undefined) {
    return { text: missing === 0 ? "No build recorded" : "Time unknown" };
  }
  const unknown = missing === 0 ? "" : ` · ${String(missing)} unknown`;
  const usual = usualSeconds === undefined ? "" : ` · usually ${tookWords(usualSeconds)}`;
  return {
    text: `${tookWords(modelSeconds)}${unknown}${usual}`,
    ...(most > 0 ? { share: modelSeconds / most } : {}),
  };
}

/** What a card's builds are read from. */
export interface CardSource {
  readonly show: LineageShow;
  readonly index: BuildIndex | undefined;
  readonly failed: boolean;
  readonly clock: Clock | undefined;
  /** Whether something the item reads is late or failed. */
  readonly behind: boolean;
}

/** What the card says of its item's builds. */
export function cardBuilds(node: LineageNode, source: CardSource): CardBuilds {
  const { show, index, failed, clock, behind } = source;
  if (node.layer === "raw") {
    return loadCard(node, show);
  }
  const old = behind && show === "refresh";
  const plain = (text: string): CardBuilds =>
    old ? { text: `Old input · ${text}`, pill: HEALTH.stale.pill } : { text };
  if (!node.id.startsWith("model:")) {
    return plain("No build of its own");
  }
  if (index === undefined) {
    return plain(failed ? "Builds unknown" : "Reading builds…");
  }
  const model = index.models.get(node.id);
  if (model === undefined) {
    return plain(index.answer.available ? "No build recorded" : "Builds unknown");
  }
  return show === "time" ? timeCard(model, index.mostSeconds) : refreshCard(model, old, clock);
}

/** The known values added up, or undefined where none is known. */
function total(values: readonly (number | undefined)[]): number | undefined {
  const known = values.filter((value) => value !== undefined);
  return known.length === 0 ? undefined : known.reduce((sum, value) => sum + value, 0);
}

const timeOf = (seconds: number | undefined, what: string): string =>
  seconds === undefined ? `${what} unknown` : `${tookWords(seconds)} ${what}`;

function runWords(runs: readonly ProjectRun[]): string[] {
  const like = (evidence: ProjectRun["evidence"]) =>
    runs.filter((run) => run.evidence === evidence).length;
  return [
    counted(runs.length, "project run"),
    ...(like("pending") === 0 ? [] : [`${String(like("pending"))} not finished`]),
    ...(like("partial") === 0 ? [] : [`${String(like("partial"))} with a partial record`]),
  ];
}

/** The project's runs in one line: how many, and in the time view, each kind of time apart. */
export function summaryWords({ answer }: BuildIndex, show: LineageShow): string {
  const { runs } = answer;
  if (show === "refresh") {
    const built = total(runs.map(({ counts }) => counts?.built));
    return [
      ...runWords(runs),
      built === undefined ? "model builds unknown" : counted(built, "model build"),
    ].join(" · ");
  }
  const missing = total(runs.map(({ missingDurations }) => missingDurations)) ?? 0;
  return [
    ...runWords(runs),
    timeOf(total(runs.map(({ queueSeconds }) => queueSeconds)), "waiting in the queue"),
    timeOf(total(runs.map(({ elapsedSeconds }) => elapsedSeconds)), "on the clock"),
    timeOf(total(runs.map(({ modelSeconds }) => modelSeconds)), "of model time"),
    ...(missing === 0 ? [] : [`${counted(missing, "build")} of unknown length`]),
  ].join(" · ");
}
