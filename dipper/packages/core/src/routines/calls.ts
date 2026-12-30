// What a routine without a chat runs (concept/routines.md#a-routine-without-ai): the command its
// task names, whether it may, and what that does beyond reading.
import { Value } from "typebox/value";
import { bundleOf, findFunction } from "../apps/functions.ts";
import { asksFirst } from "../asks.ts";
import type { Command, Commands, Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { checkedCall } from "../calls/command.ts";
import { APPLY, ApplyInput, applyWords } from "../connections/apply.ts";
import { checkCode } from "../functions/code.ts";
import { FunctionRunInput } from "../functions/schema.ts";
import { LENT_TO_FUNCTION, readMcpServers } from "../mcp/file.ts";
import { offers, unknownCommand } from "../surface.ts";
import { canonical } from "../json.ts";
import { grantTargetOf } from "./grants.ts";
import { callOf, usesAi, type StoredRoutine, type TaskCall } from "./schema.ts";
import { triedOut } from "./trial.ts";

/** What the task does beyond reading, such as "Pin app sales", or undefined when it only reads. */
export function routineAction(task: TaskCall): string | undefined {
  const { command, input } = callOf(task);
  return command === APPLY && Value.Check(ApplyInput, input)
    ? applyWords(input)
    : grantTargetOf(command, input)?.label;
}

/**
 * Refuses to set up an action from an outside AI app. Setting it up is the permission to do it
 * unattended, and only in Dipper does the person confirm exactly what that is.
 */
export function refuseOutside({ surface }: Context, task: TaskCall): void {
  const action = routineAction(task);
  if (surface.name === "mcp" && action !== undefined) {
    throw new CommandError(
      "forbidden",
      `This routine acts by itself (${action}), so set it up, change it or turn it on in Dipper's chat, where you confirm that.`,
    );
  }
}

/**
 * Refuses a change, from an outside AI app on the analyst profile, to a routine that does more than
 * check data. The person let that app manage their alerts (concept/external-mcp.md#profiles).
 */
export function refuseMoreThanAlerts(
  { surface }: Context,
  routine: Partial<Pick<StoredRoutine, "prompt" | "skill" | "task">>,
): void {
  const analyst = surface.name === "mcp" && surface.profile !== "developer";
  if (analyst && (usesAi(routine) || Boolean(routine.task))) {
    throw new CommandError(
      "forbidden",
      "This connection can change alerts, not routines that run a prompt, a skill or a task. Do that in Dipper's chat, or connect again with developer access.",
    );
  }
}

/**
 * Whether the command does its work somewhere other than a chat, and leaves routines alone. Of those
 * that reach outside Dipper, only the one that keeps to what its owner allowed may.
 */
const runsAlone = (command: Command): boolean =>
  command.agent !== false &&
  command.chatOnly !== true &&
  command.agentsOnly !== true &&
  command.webSession !== true &&
  (command.effects !== "external" || command.name === APPLY) &&
  !(command.name.startsWith("routine.") && command.effects !== "read");

/**
 * Refuses a task the person couldn't run themselves from here, and one that must ask each time. A
 * function that makes changes is tried out first, unless the routine has this task already.
 */
export async function checkTask(
  context: Context,
  commands: Commands,
  task: TaskCall,
  had?: TaskCall | null,
): Promise<void> {
  refuseOutside(context, task);
  const { command: name, input } = callOf(task);
  const command = commands.find(name);
  if (command === undefined || !offers(context.surface, command)) {
    const { message } = unknownCommand(name, context.surface).error;
    throw new CommandError("not_found", message);
  }
  if (!runsAlone(command)) {
    throw new CommandError("forbidden", `A routine can't run ${name} by itself.`);
  }
  const refused = await checkedCall(command, { input, context }, async () =>
    Promise.resolve(undefined),
  );
  if (refused !== undefined) {
    throw new CommandError(refused.error.code, `${name} can't run so. ${refused.error.message}`);
  }
  if (routineAction(task) === undefined && asksFirst(command, input)) {
    throw new CommandError("forbidden", `A routine can't run ${name}, which asks each time.`);
  }
  // Each run checks the code again, so changes the routine already makes need no trial.
  const same = name === APPLY && canonical(task) === canonical(had);
  await (same ? undefined : checkFunctionTask(context, commands, name, input));
}

/** A routine of the workspace's has no sign-in of its own, and a function can't use a lent one. */
async function refuseLent({ person, repoDir }: Context, used: readonly string[]): Promise<void> {
  if (person.routine === undefined || used.length === 0) {
    return;
  }
  const servers = await readMcpServers(repoDir);
  if (servers.some(({ id, signIn }) => signIn === "person" && used.includes(id))) {
    throw new CommandError("forbidden", LENT_TO_FUNCTION);
  }
}

/**
 * Refuses a function the routine couldn't run. A draft can change at any time, so the routine keeps
 * to the code its owner saw. An outside AI app can't run a function that uses MCP servers, so it
 * can't have a routine do it either (concept/mcp-servers.md#in-a-function).
 */
async function checkFunctionRun(context: Context, input: FunctionRunInput): Promise<void> {
  const { name, draft = false, code } = input;
  const bundle = await bundleOf(context, await findFunction(context, name, draft), draft);
  if (context.surface.name === "mcp" && bundle.servers.length > 0) {
    throw new CommandError(
      "forbidden",
      `${name} uses an MCP server, so set this routine up in Dipper's chat.`,
    );
  }
  await refuseLent(context, bundle.servers);
  if (bundle.drafts.length > 0 && code === undefined) {
    throw new CommandError(
      "invalid_input",
      `${name} runs a draft. Run it with function.run and draft: true, then give the code that returns, so the routine runs only that code.`,
    );
  }
  checkCode(name, code, bundle.sources);
}

/** Refuses a function that isn't there, and one that couldn't run or has other code than allowed. */
async function checkFunctionTask(
  context: Context,
  commands: Commands,
  name: string,
  input: Record<string, unknown>,
): Promise<void> {
  if (name === "function.run" && Value.Check(FunctionRunInput, input)) {
    await checkFunctionRun(context, input);
  }
  if (name === APPLY && Value.Check(ApplyInput, input)) {
    await triedOut(commands, context, input, { now: false });
  }
}
