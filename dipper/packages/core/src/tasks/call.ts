// A command, a saved function, or a workflow by one name, for whatever keeps a call to run later:
// a routine without a chat, and a workflow's step. The browser reads this too.
import Type, { type Static } from "typebox";
import type { Command } from "../calls/command.ts";

export const TaskCall = Type.Object(
  {
    name: Type.String({
      pattern: "^(?:command|function|workflow):\\S+$",
      description:
        "function: and a saved function's name, such as function:workspace.weekly_report, workflow: and a workflow's, such as workflow:weekly_groups, or command: and a command's, such as command:load.start.",
    }),
    input: Type.Record(Type.String(), Type.Unknown(), {
      description:
        "What it is given: for a function, its tables and params as function.run takes them, for a workflow, its inputs by name, and for a command, its input.",
    }),
  },
  { additionalProperties: false },
);
export type TaskCall = Static<typeof TaskCall>;

const FUNCTION = "function:";
const WORKFLOW = "workflow:";

/** The workflow a task names, or undefined when it names something else. */
export const workflowIn = (task: string): string | undefined =>
  task.startsWith(WORKFLOW) ? task.slice(WORKFLOW.length) : undefined;

/** The command that does the task. A function is run by function.run, and a workflow by workflow.run. */
export function callOf({ name, input }: TaskCall): {
  readonly command: string;
  readonly input: Record<string, unknown>;
} {
  const workflow = workflowIn(name);
  if (workflow !== undefined) {
    return { command: "workflow.run", input: { name: workflow, input } };
  }
  return name.startsWith(FUNCTION)
    ? { command: "function.run", input: { ...input, name: name.slice(FUNCTION.length) } }
    : { command: name.slice("command:".length), input };
}

type Alone = Pick<Command, "name" | "agent" | "chatOnly" | "agentsOnly" | "webSession" | "effects">;

/** Whether the command does its work somewhere other than a chat, and leaves routines alone. */
export const runsAlone = (command: Alone): boolean =>
  command.agent !== false &&
  command.chatOnly !== true &&
  command.agentsOnly !== true &&
  command.webSession !== true &&
  command.effects !== "external" &&
  !(command.name.startsWith("routine.") && command.effects !== "read");
