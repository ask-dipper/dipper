// What stops a refresh rule, what it breaks, and what to weigh before using one
// (concept/data-stack.md#refresh-rules). Dipper Connectors holds a rule to the same terms when it builds.
import { DBT_BUILD_JOB } from "../toolkit/connector-jobs.ts";
import type { LineageNode } from "./schema.ts";
import { dueAfter, dueAt, loadProblem, type Due, type Regular } from "./refresh-loads.ts";
import type { Pace } from "./refresh-age.ts";
import type { Reaches } from "./refresh-pace.ts";
import type { RefreshFinding, RefreshRule } from "./refresh-schema.ts";
import { ageWords, isAutomatic, named, paceWords } from "./refresh-words.ts";

const HOUR = 60;
const DAY = 24 * HOUR;
/**
 * The longest one build may take. SQL that counts days back from now does so when its model runs,
 * so Dipper Connectors counts a wait as this much longer.
 */
export const LONGEST_BUILD = 4 * HOUR;

export interface Proposal {
  readonly model: LineageNode;
  /** How dbt stores it, when known. */
  readonly kind: string | undefined;
  readonly rule: RefreshRule;
  /** Every load Dagster lists, by name. Undefined when it couldn't list them. */
  readonly loads: ReadonlyMap<string, Regular> | undefined;
  /** The names of the loads whose data gets to the model. */
  readonly upstream: readonly string[];
  readonly timezone: string;
  readonly now: () => Date;
  /** How the loads' data would reach the model under the rule. */
  readonly reaches: Reaches;
}

type Level = RefreshFinding["level"];
const say = (level: Level, code: string, text: string): RefreshFinding => ({ level, code, text });
const block = (code: string, text: string): RefreshFinding[] => [say("blocker", code, text)];

type Timed = Pick<Proposal, "rule" | "loads" | "timezone" | "now">;

/** The loads the rule follows, as far as Dagster lists them. */
const followed = ({ rule, loads }: Timed): Regular[] =>
  (rule.after ?? []).flatMap((name) => loads?.get(name) ?? []);

/** When the rule is met. Nothing is known of one that follows a load that is off or missing. */
export function dueOf(timed: Timed): Due {
  const { rule, timezone, now } = timed;
  if (rule.at !== undefined) {
    return dueAt(rule.at, rule.weekdays, { now, timezone });
  }
  const loads = followed(timed);
  return loads.length === 0 ||
    loads.length < (rule.after?.length ?? 0) ||
    loads.some((load) => loadProblem(load) !== undefined)
    ? { next: [], pace: undefined, at: [] }
    : dueAfter(loads, timezone);
}

const KINDS: Readonly<Record<string, string>> = {
  view: "is a view, which has no rows of its own to refresh: it reads its inputs each time. Set the rule on a stored model that reads it",
  ephemeral:
    "is folded into the models that read it and is never built. Set the rule on one of those",
  seed: "is a seed, which holds a file from the project. No load feeds it",
  snapshot:
    "is a snapshot, which records each change as it sees it. A longer wait would lose changes for good",
  microbatch:
    "is built in batches of time, and one build after a long wait would leave batches out",
};

/** The names Dipper Connectors takes a rule for. */
const RULE_MODEL = /^[A-Za-z_]\w*$/u;

/** Why the model can't take a rule, whatever the rule says. */
export function targetProblem(name: string, kind: string | undefined): string | undefined {
  if (!RULE_MODEL.test(name)) {
    return /^\w+$/u.test(name)
      ? `${name} starts with a number, and client.yaml can only name a model that starts with a letter.`
      : `${name} is one version of a model, and a rule can only name a whole model.`;
  }
  if (kind === "table" || kind === "incremental") {
    return undefined;
  }
  return kind === undefined
    ? `Dipper can't tell how dbt stores ${name}. Its first build with this Dipper Connectors version says.`
    : `${name} ${KINDS[kind] ?? `is stored as ${kind}, which Dipper Connectors can't hold back safely`}.`;
}

function targetFindings({ model, kind }: Proposal): RefreshFinding[] {
  const problem = targetProblem(model.name, kind);
  return problem === undefined ? [] : block("unsupported_model", problem);
}

function buildsOff({ model: { refresh } }: Proposal): RefreshFinding[] {
  return refresh === undefined || refresh.on || refresh.rule === "schedule"
    ? []
    : block(
        "builds_off",
        "Builds after loads are off here, so nothing would start this one. Turn on dbt.build_after_loads in client.yaml first.",
      );
}

function followedProblem(name: string, proposal: Proposal): RefreshFinding[] {
  const { loads, upstream, model } = proposal;
  if (name === DBT_BUILD_JOB) {
    return block("cycle", `${model.name} can't wait for the build that builds it.`);
  }
  const load = loads?.get(name);
  if (load === undefined) {
    return block("unknown_load", `There's no load named ${name}. Pick one in lineage.refresh.get.`);
  }
  if (!upstream.includes(name)) {
    const feeding = upstream.length === 0 ? "" : ` These do: ${named(upstream)}.`;
    return block("not_upstream", `${model.name} reads nothing ${name} loads.${feeding}`);
  }
  const problem = loadProblem(load);
  return problem === undefined ? [] : block("load_off", problem);
}

function followedFindings(proposal: Proposal): RefreshFinding[] {
  const { rule, loads } = proposal;
  if (rule.after === undefined) {
    return [];
  }
  return loads === undefined
    ? block(
        "loads_unknown",
        "Dipper can't list the loads, so it can't check the ones this follows. Reconnect Dagster first.",
      )
    : rule.after.flatMap((name) => followedProblem(name, proposal));
}

/** Several loads can only be matched by date, so each must have one refresh a date. */
function dateFindings(proposal: Proposal, pace: Pace): RefreshFinding[] {
  const loads = followed(proposal);
  const often = loads.filter(({ daily }) => daily === false).map(({ load }) => load.title);
  const drifting = loads.filter(({ drifts }) => drifts).map(({ load }) => load.title);
  if (loads.length > 1 && often.length > 0 && drifting.length === often.length) {
    return block(
      "ambiguous_date",
      `${named(often)} starts near midnight in ${proposal.timezone}. When the clocks change it moves to another date, so one date would have two refreshes or none. Move it an hour or more from midnight, or follow one load.`,
    );
  }
  if (loads.length > 1 && often.length > 0) {
    return block(
      "ambiguous_date",
      `${named(often)} can refresh more than once a day, so which refresh completes a date isn't clear. Follow only loads that run once a day together, or follow one load.`,
    );
  }
  if (pace !== undefined) {
    return [];
  }
  const unclear = loads.filter(({ daily }) => daily === undefined).map(({ load }) => load.title);
  return unclear.length > 0 || loads.length < 2
    ? block(
        "unknown_schedule",
        `Dipper can't work out how often ${named(loads.map(({ load }) => load.title))} runs, so it can't say how old this data would get.`,
      )
    : block(
        "no_shared_date",
        `${named(loads.map(({ load }) => load.title))} don't run on the same dates often enough to follow together.`,
      );
}

/** A limit the rule breaks. One that a load's own schedule breaks is no fault of the rule's. */
function ageFindings({ model, rule, reaches, loads }: Proposal, pace: Pace): RefreshFinding[] {
  const { maxAgeHours } = rule;
  if (maxAgeHours === undefined || pace === undefined) {
    return [];
  }
  const limit = maxAgeHours * HOUR;
  const ages = [...reaches].flatMap(([load, { age }]) =>
    age !== undefined && (loads?.get(load)?.pace ?? Infinity) < limit ? [age] : [],
  );
  const oldest = Math.max(pace, ...ages);
  return oldest < limit
    ? []
    : block(
        "too_old",
        `${model.name}'s data may be at most ${String(maxAgeHours)} hours old, and this rule builds it ${paceWords(pace)}, with data ${ageWords(oldest)}. Refresh it more often, build it sooner after its loads, or change the limit.`,
      );
}

/** An incremental model reads again only so far back, so a longer wait would leave rows out. */
function rereadFindings({ model, kind, rule }: Proposal, pace: Pace): RefreshFinding[] {
  const { rereadDays } = rule;
  if (kind !== "incremental") {
    return rereadDays === undefined || kind === undefined
      ? []
      : block(
          "reread_unused",
          "Days to read again are only for an incremental model. Leave them out.",
        );
  }
  if (rereadDays === undefined) {
    return block(
      "reread_unknown",
      `${model.name} is incremental, so each build reads only recent changes. Say how many days its SQL reads again, so a longer wait never leaves rows out.`,
    );
  }
  if (pace === undefined) {
    return [];
  }
  const reads = rereadDays * DAY - LONGEST_BUILD;
  if (reads <= pace) {
    return block(
      "reread_too_short",
      `${model.name} reads ${String(rereadDays)} days again, no longer than the wait between its builds and the 4 hours a build may take, so rows would be left out.`,
    );
  }
  return reads <= pace * 2
    ? [
        say(
          "warning",
          "reread_tight",
          `If one refresh is missed, ${model.name} waits longer than the ${String(rereadDays)} days it reads again. It would then need a full refresh and stop until it has one.`,
        ),
      ]
    : [];
}

/** What is wrong with the rule itself, or to weigh about it. */
export function ruleFindings(proposal: Proposal): RefreshFinding[] {
  if (isAutomatic(proposal.rule)) {
    const { kind, rule } = proposal;
    const holdsNone = kind === "view" || kind === "ephemeral";
    return rule.maxAgeHours !== undefined && holdsNone ? targetFindings(proposal) : [];
  }
  const target = [...targetFindings(proposal), ...buildsOff(proposal)];
  const loads = followedFindings(proposal);
  if (loads.length > 0) {
    return [...target, ...loads];
  }
  const { pace } = dueOf(proposal);
  const dates = dateFindings(proposal, pace);
  return dates.length > 0
    ? [...target, ...dates]
    : [...target, ...ageFindings(proposal, pace), ...rereadFindings(proposal, pace)];
}
