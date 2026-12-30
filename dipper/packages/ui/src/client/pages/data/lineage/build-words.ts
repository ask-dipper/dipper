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
  new_load: "New data arrived in something it reads.",
  unknown_input: "Dipper can’t tell whether something it reads changed, so it was built.",
  project_changed: "Its definition changed, or something it’s built from did.",
  not_built_before: "It hadn’t been built here before.",
  always_builds: "It’s built every time.",
  whole_project: "This run built the whole project.",
  upstream_failed: "Something it reads failed, so it was left as it was.",
};

export const whyWords = (why: readonly string[]): string => {
  const known = why.flatMap((code) => WHY[code] ?? []);
  return known.length === 0 ? "The run didn’t say why." : known.join(" ");
};

const CAUSE: Readonly<Record<ProjectRun["cause"], string>> = {
  loads: "Loads finished",
  history: "A history load ended",
  history_trim: "Old history was trimmed",
  schedule: "A schedule",
  rerun: "Someone ran an earlier run again",
  person: "Someone started it in Dipper",
  unknown: "Unknown",
};

export const causeWords = ({ cause, loads }: ProjectRun): string =>
  loads.length === 0 ? CAUSE[cause] : `${CAUSE[cause]}: ${loads.join(", ")}`;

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
  if (rule === "by_hand") {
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

/** What the card of an item with no builds to count says. */
function cardOfOther(node: LineageNode, show: LineageShow): CardBuilds {
  if (node.layer !== "raw") {
    return { text: "No build of its own" };
  }
  if (show === "time") {
    return { text: "Loaded, not built" };
  }
  return {
    text: node.refresh?.rule === "schedule" && !node.refresh.on ? "Schedule off" : ruleWords(node),
  };
}

function refreshCard(
  model: ModelBuilds,
  latest: ModelAttempt | undefined,
  clock: Clock | undefined,
): CardBuilds {
  if (latest?.status === "failed") {
    return { text: "Last build failed", pill: HEALTH.failed.pill };
  }
  if (latest?.status === "skipped") {
    return { text: "Skipped after a failure", pill: HEALTH.stale.pill };
  }
  const built = agoText(model.lastSuccess?.at, clock);
  const last = built === undefined ? "Last build unknown" : `Built ${built}`;
  return { text: `${last} · ${counted(model.builds, "build")}` };
}

function timeCard(model: ModelBuilds, most: number): CardBuilds {
  const { modelSeconds, usualSeconds, missingDurations: missing } = model;
  if (modelSeconds === undefined) {
    return { text: missing === 0 ? "Not built" : "Time unknown" };
  }
  const usual = usualSeconds === undefined ? "" : ` · usually ${tookWords(usualSeconds)}`;
  const unknown = missing === 0 ? "" : ` · ${String(missing)} unknown`;
  return {
    text: `${tookWords(modelSeconds)}${usual}${unknown}`,
    ...(most > 0 ? { share: modelSeconds / most } : {}),
  };
}

/** What the card says of its item's builds, or nothing until they are read. */
export function cardBuilds(
  node: LineageNode,
  show: LineageShow,
  index: BuildIndex | undefined,
  clock: Clock | undefined,
): CardBuilds | undefined {
  if (!node.id.startsWith("model:")) {
    return cardOfOther(node, show);
  }
  if (index === undefined) {
    return undefined;
  }
  const model = index.models.get(node.id);
  if (model === undefined) {
    return { text: index.answer.available ? "No build recorded" : "Builds unknown" };
  }
  return show === "time"
    ? timeCard(model, index.mostSeconds)
    : refreshCard(model, index.attempts.get(node.id)?.[0], clock);
}

const total = (values: readonly (number | undefined)[]): number =>
  values.reduce<number>((sum, value) => sum + (value ?? 0), 0);

/** The project's runs in one line: how many, and in the time view, each kind of time apart. */
export function summaryWords({ answer }: BuildIndex, show: LineageShow): string {
  const { runs } = answer;
  if (show === "refresh") {
    const built = total(runs.map(({ counts }) => counts?.built));
    return `${counted(runs.length, "project run")} · ${counted(built, "model build")}`;
  }
  const missing = total(runs.map(({ missingDurations }) => missingDurations));
  return [
    counted(runs.length, "project run"),
    `${tookWords(total(runs.map(({ queueSeconds }) => queueSeconds)))} waiting in the queue`,
    `${tookWords(total(runs.map(({ elapsedSeconds }) => elapsedSeconds)))} on the clock`,
    `${tookWords(total(runs.map(({ modelSeconds }) => modelSeconds)))} of model time`,
    ...(missing === 0 ? [] : [`${counted(missing, "build")} of unknown length`]),
  ].join(" · ");
}
