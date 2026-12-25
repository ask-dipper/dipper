// What a routine without a chat runs (concept/routines.md#a-routine-without-ai): the command its
// task names, whether it may, and what that does beyond reading.
import { asksFirst } from "../asks.ts";
import type { Command, Commands, Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { checkedCall } from "../calls/command.ts";
import { offers, unknownCommand } from "../surface.ts";
import { grantTargetOf } from "./grants.ts";
import { callOf, type TaskCall } from "./schema.ts";

/** What the task does beyond reading, such as "Pin app sales", or undefined when it only reads. */
export function routineAction(task: TaskCall): string | undefined {
  const { command, input } = callOf(task);
  return grantTargetOf(command, input)?.label;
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

/** Whether the command does its work somewhere other than a chat, and leaves routines alone. */
const runsAlone = (command: Command): boolean =>
  command.agent !== false &&
  command.chatOnly !== true &&
  command.agentsOnly !== true &&
  command.webSession !== true &&
  command.effects !== "external" &&
  !(command.name.startsWith("routine.") && command.effects !== "read");

/** Refuses a task the person couldn't run themselves from here, and one that must ask each time. */
export async function checkTask(
  context: Context,
  commands: Commands,
  task: TaskCall,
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
  if (name === "function.run") {
    const found = await commands.run("function.get", { name: input["name"] }, context);
    if (!found.ok) {
      throw new CommandError(found.error.code, found.error.message);
    }
  }
}
