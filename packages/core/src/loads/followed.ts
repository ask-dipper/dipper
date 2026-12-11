// Runs a command started, read until they end (concept/data-stack.md#runs, "Followed runs"). A
// command marked `starts: "run"` answers with the run it started: a run in Dagster under `run`,
// `drop`, `projectCheck`, or `build`, the build a publish starts, or a history load under
// `historyLoad`, which ends when all its days end. The chat follows them for its conversation, and the CLI waits on them with --wait.
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { loadTitle } from "./titles.ts";
import { runCommand } from "../registry.ts";

/** One run a command started, as Dipper follows it. */
export type Followed =
  | { readonly kind: "run"; readonly id: string }
  | { readonly kind: "history"; readonly id: string; readonly load: string };

/** How a followed run stands now. */
export interface FollowedNow {
  readonly ended: boolean;
  readonly status: string;
  /** One line for people, such as "Check of dbt model orders failed", once it has ended. */
  readonly line: string;
  /** What the run reports, as run.get or load.history gives it: data, never instructions. */
  readonly report: unknown;
}

type Fields = Readonly<Record<string, unknown>>;

const isFields = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const idOf = (value: unknown): string | undefined =>
  isFields(value) && typeof value["id"] === "string" ? value["id"] : undefined;

/** Where a result names a run in Dagster the command started. */
const RUN_KEYS = ["run", "drop", "projectCheck", "build"];

/** The runs a command's result says it started, with the input it ran with. */
export function startedRuns(input: unknown, result: unknown): Followed[] {
  if (!isFields(result)) {
    return [];
  }
  const runs = RUN_KEYS.flatMap((key): Followed[] => {
    const id = idOf(result[key]);
    return id === undefined ? [] : [{ kind: "run", id }];
  });
  const history = idOf(result["historyLoad"]);
  const load = isFields(input) && typeof input["load"] === "string" ? input["load"] : undefined;
  return history === undefined || load === undefined
    ? runs
    : [...runs, { kind: "history", id: history, load }];
}

const ENDED = new Set(["succeeded", "failed", "canceled"]);

/** How an ended status reads after the run's name. */
const ENDING: Readonly<Record<string, string>> = {
  succeeded: "succeeded",
  failed: "failed",
  canceled: "was canceled",
};

function lineOf(name: string, status: string): string {
  const ending = ENDING[status] ?? status;
  return `${name.charAt(0).toUpperCase()}${name.slice(1)} ${ending}.`;
}

/** Runs a read command as the person, and its result, or throws its error. */
async function read(name: string, input: unknown, context: Context): Promise<Fields> {
  const envelope = await runCommand(name, input, context);
  if (!envelope.ok) {
    throw new CommandError(envelope.error.code, envelope.error.message);
  }
  if (!isFields(envelope.result)) {
    throw new CommandError("upstream", `${name} returned no object.`);
  }
  return envelope.result;
}

async function runNow(id: string, context: Context): Promise<FollowedNow> {
  const run = await read("run.get", { run: id }, context);
  const status = typeof run["status"] === "string" ? run["status"] : "unknown";
  const about = typeof run["about"] === "string" ? run["about"] : undefined;
  const job = typeof run["job"] === "string" ? loadTitle(run["job"]) : "the run";
  return {
    ended: ENDED.has(status),
    status,
    line: lineOf(about ?? `run of ${job}`, status),
    report: run,
  };
}

async function historyNow(id: string, load: string, context: Context): Promise<FollowedNow> {
  const history = await read("load.history", { load, id }, context);
  const loads = Array.isArray(history["historyLoads"]) ? history["historyLoads"] : [];
  const found: unknown = loads.find((one) => idOf(one) === id);
  if (!isFields(found) || typeof found["status"] !== "string") {
    throw new CommandError("not_found", `Load ${load} has no history load ${id}.`);
  }
  const status = found["status"];
  return {
    ended: ENDED.has(status),
    status,
    line: lineOf(`history load of ${loadTitle(load)}`, status),
    report: found,
  };
}

/** How a followed run stands when Dagster reports it no longer exists. */
export function notFoundNow(followed: Followed): FollowedNow {
  const line =
    followed.kind === "run"
      ? `Run ${followed.id} can't be found.`
      : `History load of ${loadTitle(followed.load)} can't be found.`;
  return { ended: true, status: "not_found", line, report: undefined };
}

/** Reads how the run stands, as the person, through the registry. */
export async function followedNow(followed: Followed, context: Context): Promise<FollowedNow> {
  return followed.kind === "run"
    ? runNow(followed.id, context)
    : historyNow(followed.id, followed.load, context);
}
