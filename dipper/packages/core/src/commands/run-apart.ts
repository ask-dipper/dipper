// Starts a function's run for whoever asks (concept/functions.md#where-it-runs) and waits a little, so
// a quick one answers at once. A slower one goes on without them, and is read like any other run.
import { createHash, randomUUID } from "node:crypto";
import type { Static, TSchema } from "typebox";
import { Value } from "typebox/value";
import { personOf } from "../access/person.ts";
import { bundleOf, findFunction } from "../apps/functions.ts";
import type { Outcome } from "../calls/command.ts";
import type { Commands, Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { canonical } from "../json.ts";
import { runId, start, stop } from "../kernel/runs.ts";
import { isOver, type Run } from "../kernel/schema.ts";
import { advance, attended } from "../kernel/steps.ts";
import type { Kernel } from "../kernel/types.ts";
import type { OneRun } from "../loads/run-reader.ts";
import { pause, runEnded } from "../loads/waiting.ts";
import { linkWork } from "../tasks/activity.ts";
import { callerOf, openWork } from "../tasks/open.ts";
import { Asked, Finished, FUNCTION_TASK, functionTask } from "../functions/background.ts";
import { checkCode, codeName } from "../functions/code.ts";
import { StartedFunction, type FunctionRunInput } from "../functions/schema.ts";

/** How long whoever starts a function waits for it before they get its run's ID. */
const WAIT_MS = 20_000;
/** How long the person's own dry run can stand for a new one, where that will do. */
const RECENT_MS = 10 * 60_000;
const LOOK_MS = 1000;

interface ApartCall {
  readonly command: string;
  readonly input: FunctionRunInput;
}

/**
 * Whether a call starts a run of its own. A script and an app's page have someone waiting, so they
 * run it at once with a script's limits.
 */
export const runsApart = ({ surface, work, functionRun }: Context): boolean =>
  work !== undefined && functionRun === undefined && surface.name !== "sandbox";

const nameOf = ({ input }: Run): string =>
  Value.Check(Asked, input) ? String(input.input["name"]) : "a function";

const STATUS = {
  ready: "queued",
  waiting: "queued",
  running: "running",
  done: "succeeded",
} as const;

function statusOf({ state, result }: Run): OneRun["status"] {
  if (state === "stopped") {
    return "canceled";
  }
  const failed = state === "failed" || state === "unknown";
  return failed || (Value.Check(Finished, result) && "error" in result) ? "failed" : STATUS[state];
}

interface Ran {
  readonly result: unknown;
  readonly asOf?: string | null;
}

/** What the command gave, for a run that worked. */
const ranOf = ({ result }: Run): Ran | undefined =>
  Value.Check(Finished, result) && "result" in result
    ? { result: result.result, ...(result.asOf === undefined ? {} : { asOf: result.asOf }) }
    : undefined;

/** Why a run that is over gave nothing. */
function whyNot({ result, state, error }: Run): CommandError {
  return Value.Check(Finished, result) && "error" in result
    ? new CommandError(result.code, result.error)
    : new CommandError(
        state === "unknown" ? "unsure" : "upstream",
        error ?? "The run was stopped.",
      );
}

/** A function's run as any other run is read. */
function runOf(run: Run): OneRun {
  const status = statusOf(run);
  const name = nameOf(run);
  const ran = ranOf(run);
  return {
    ...{ id: run.id, job: name, about: `run of ${name}`, status, queuedAt: run.created },
    ...(status === "running" ? { startedAt: run.updated } : {}),
    ...(run.ended === null ? {} : { endedAt: run.ended }),
    ...(status === "failed" ? { reason: whyNot(run).message } : {}),
    ...(ran === undefined ? {} : { returned: { result: ran.result, asOf: ran.asOf ?? null } }),
  };
}

/** The person's own function run, or undefined for any other work. */
export async function functionRunOf(context: Context, id: string): Promise<OneRun | undefined> {
  const run = await context.work?.read(id);
  return run?.task === FUNCTION_TASK && run.person === personOf(context) ? runOf(run) : undefined;
}

/** Waits as run.wait does, for the person's own function run. */
export async function waitForFunction(
  context: Context,
  id: string,
  seconds: number,
): Promise<(OneRun & { ended: boolean }) | undefined> {
  const until = Date.now() + seconds * 1000;
  for (;;) {
    const run = await functionRunOf(context, id);
    const waited = Date.now() >= until || context.signal?.aborted === true;
    if (run === undefined || runEnded(run) || waited) {
      return run && { ...run, ended: runEnded(run) };
    }
    await pause(LOOK_MS, context.signal);
  }
}

function givenBy(run: Run): Ran {
  const ran = ranOf(run);
  if (ran === undefined) {
    throw whyNot(run);
  }
  return ran;
}

const goesOn = (run: Run): StartedFunction => ({ run: runOf(run) });

/** The kernel that can run a function as whoever asks, where no server's worker does. */
const kernelFor = (context: Context, commands: Commands): Kernel =>
  openWork(context, [
    functionTask({
      commands,
      contextOf: async () => Promise.resolve(context),
      report: () => "",
    }),
  ]);

/**
 * Waits a little for the run. Until whoever asked has its ID it ends with them, whether they stop it
 * or this server stops, since nobody would hear how it went.
 */
async function awaited(k: Kernel, context: Context, id: string): Promise<Ran> {
  // With no server at work here, as in the CLI's own process, this process runs it to its end.
  const served = attended.has(k.store);
  const until = Date.now() + WAIT_MS;
  for (;;) {
    const run = served ? await k.store.read(id) : await advance(k, id);
    if (run === undefined) {
      throw new CommandError("not_found", "The run can't be found any more.");
    }
    if (isOver(run)) {
      return givenBy(run);
    }
    if (context.signal?.aborted === true || attended.has(k.store) !== served) {
      await stop(k, callerOf(context), id);
    } else if (served && Date.now() >= until) {
      return { result: goesOn(run) };
    } else {
      await pause(100, undefined);
    }
  }
}

/** Names the runs that show this person the same: this code, draft or published, and input. */
async function originOf(context: Context, { command, input }: ApartCall): Promise<string> {
  const { name, tables, params, code, draft = false } = input;
  const { sources } = await bundleOf(context, await findFunction(context, name, draft), draft);
  checkCode(name, code, sources);
  const from = [personOf(context), context.surface.name, command, codeName(sources), draft];
  // A shared chat may read less than a private one.
  const shared = context.origin?.shared === true;
  return `function:${createHash("sha256")
    .update(canonical([...from, shared, name, tables, params]))
    .digest("hex")}`;
}

/** The newest run of the same, while it goes on or when it worked in the last 10 minutes. */
async function recentOf(context: Context, origin: string): Promise<Ran | undefined> {
  const { work, now } = context;
  const [last] = (await work?.newest([origin], 1)) ?? [];
  // An address can pass to someone else, who gets nothing of whoever had it before.
  if (last === undefined || last.person !== personOf(context)) {
    return undefined;
  }
  if (!isOver(last)) {
    return { result: goesOn(last) };
  }
  const since = new Date(now().getTime() - RECENT_MS).toISOString();
  return (last.ended ?? "") > since ? ranOf(last) : undefined;
}

async function started(
  context: Context,
  commands: Commands,
  call: ApartCall,
  origin: string,
): Promise<Ran> {
  const k = kernelFor(context, commands);
  const key = randomUUID();
  await linkWork(context, runId(key));
  const { surface, origin: chat } = context;
  const id = await start(k, callerOf(context), {
    ...{
      task: FUNCTION_TASK,
      input: { ...call, surface, ...(chat && { origin: chat }) },
      key,
      origin,
    },
    // A change was allowed before its command ran.
    allowed: "They ran it.",
  });
  context.activityMoved?.();
  return awaited(k, context, id);
}

/** Runs the function as work of its own, and gives its answer if it ends soon, or else its run. */
export async function runApart<S extends TSchema>(
  context: Context,
  commands: Commands,
  call: ApartCall,
  output: S,
): Promise<Outcome<Static<S> | StartedFunction>> {
  const origin = await originOf(context, call);
  const recent = context.recentRun === true ? await recentOf(context, origin) : undefined;
  const { result, asOf } = recent ?? (await started(context, commands, call, origin));
  if (!Value.Check(output, result) && !Value.Check(StartedFunction, result)) {
    throw new CommandError("upstream", `${call.command} gave something Dipper can't read.`);
  }
  return { result, ...(asOf === undefined ? {} : { asOf }) };
}
