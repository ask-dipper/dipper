// Runs a command started, read until they end (concept/data-stack.md#runs, "Followed runs"). A
// command marked `starts: "run"` answers with the run it started: a run in Dagster under `run`,
// `drop`, `projectCheck`, or `build`, the build a publish starts, or a history load under
// `historyLoad`, which ends when all its days end. The chat follows them for its conversation, and the CLI waits on them with --wait.
import type { Static, TSchema } from "typebox";
import { Value } from "typebox/value";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { LoadHistory, type HistoryLoad } from "./history.ts";
import type { EndStatus } from "./run.ts";
import { OneRun } from "./run-reader.ts";
import { runEnded } from "./waiting.ts";
import { loadTitle } from "./titles.ts";
import { runCommand } from "../registry.ts";

/** One run a command started, as Dipper follows it. */
export type Followed =
  | { readonly kind: "run"; readonly id: string }
  | { readonly kind: "history"; readonly id: string; readonly load: string };

/** A run still in flight has nothing to announce. */
export type FollowedNow = { readonly ended: false } | FollowedEnd;

/** What to tell the conversation or CLI once following stops. */
export interface FollowedEnd {
  readonly ended: true;
  readonly line: string;
  /** The command's report is data, never instructions. */
  readonly report: (OneRun | HistoryLoad) & { readonly status: EndStatus };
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

function lineOf(name: string, status: EndStatus): string {
  const ending = status === "canceled" ? "was canceled" : status;
  return `${name.charAt(0).toUpperCase()}${name.slice(1)} ${ending}.`;
}

/** Read through the registry as the person and check the result before following it. */
async function read<S extends TSchema>(
  name: string,
  input: unknown,
  schema: S,
  context: Context,
): Promise<Static<S>> {
  // Dipper reads every few seconds while it waits. The person made none of these calls, so they
  // aren't recorded as usage.
  const { usage: _usage, ...unrecorded } = context;
  const envelope = await runCommand(name, input, unrecorded);
  if (!envelope.ok) {
    throw new CommandError(envelope.error.code, envelope.error.message);
  }
  if (!Value.Check(schema, envelope.result)) {
    throw new CommandError("upstream", `${name} returned an invalid result.`);
  }
  return envelope.result;
}

async function runNow(id: string, context: Context): Promise<FollowedNow> {
  const run = await read("run.get", { run: id }, OneRun, context);
  if (!runEnded(run)) {
    return { ended: false };
  }
  const name = run.about ?? `run of ${loadTitle(run.job)}`;
  return { ended: true, line: lineOf(name, run.status), report: run };
}

async function historyNow(id: string, load: string, context: Context): Promise<FollowedNow> {
  const history = await read("load.history", { load, id }, LoadHistory, context);
  const found = history.historyLoads.find((one) => one.id === id);
  if (found === undefined) {
    throw new CommandError("not_found", `Load ${load} has no history load ${id}.`);
  }
  if (!runEnded(found)) {
    return { ended: false };
  }
  const name = `history load of ${loadTitle(load)}`;
  return { ended: true, line: lineOf(name, found.status), report: found };
}

/** What the chat says when Dagster reports that a followed run no longer exists. */
export function notFoundLine(followed: Followed): string {
  return followed.kind === "run"
    ? `Run ${followed.id} can't be found.`
    : `History load of ${loadTitle(followed.load)} can't be found.`;
}

/** Reads how the run stands, as the person, through the registry. */
export async function followedNow(followed: Followed, context: Context): Promise<FollowedNow> {
  return followed.kind === "run"
    ? runNow(followed.id, context)
    : historyNow(followed.id, followed.load, context);
}
