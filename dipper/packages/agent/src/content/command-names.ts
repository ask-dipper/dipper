// How a command and its input travel through a typed tool or the generic runner.
import { fieldsOf } from "@dipper/core";
import type { ToolHookCall } from "@earendil-works/pi-durable";

/** The command whose rows a number tag can point into. */
export const QUERY = "query.run";

/** The command whose script and result the chat keeps beside its step. */
export const CODE_RUN = "code.run";

/** The `plan` tool, whose result is the plan the chat draws (concept/chat.md#plans). */
export const PLAN = "plan";

/** The commands loaded up front, each as its own typed tool. Evals decide what joins. */
export const TYPED_COMMANDS = ["discover", QUERY];

/** The generic runner's name. */
export const RUN_COMMAND = "run_command";

/** The tool that asks the person once about several changes. */
export const ASK_TOGETHER = "ask_together";

/** A tool name providers accept, which can't hold dots: query.run is query_run. */
export function toolName(command: string): string {
  return command.replaceAll(".", "_");
}

/** The deferred tool that publishes several cube drafts under one question. */
export const PUBLISH_CUBE_DRAFTS = "publish_cube_drafts";

/** Whether one call can run several commands, whose result then says what changed. */
export const runsSeveral = (source: string): boolean =>
  [CODE_RUN, ASK_TOGETHER, PUBLISH_CUBE_DRAFTS].includes(source);

/** The commands that change what an app shows, by hand or in a script. */
const APP_EDITS = new Set(["app.edit", "app.custom.edit", "app.workbook.edit"]);
/** The commands that make a new one. */
const APP_CREATES = new Set(["app.create", "app.copy", "app.custom.create", "app.workbook.create"]);

export const changesApp = (command: string): boolean =>
  APP_EDITS.has(command) || APP_CREATES.has(command);

/** The app a call changes, or undefined for a call that changes none or makes a new one. */
export function editedApp(command: string, input: unknown): string | undefined {
  const app = APP_EDITS.has(command) ? fieldsOf(input).get("app") : undefined;
  return typeof app === "string" ? app : undefined;
}

/** The part shared by a live tool call and one read back from a conversation. */
export type Call = Pick<ToolHookCall, "name" | "arguments">;

const COMMAND_OF = new Map(TYPED_COMMANDS.map((name) => [toolName(name), name]));

/** Where a call's result came from: the command it ran, or the tool's own name. */
export function sourceOf(call: Call): string {
  if (call.name === RUN_COMMAND) {
    const { command } = call.arguments;
    return typeof command === "string" ? command : RUN_COMMAND;
  }
  return COMMAND_OF.get(call.name) ?? call.name;
}

/** The input as the model gave it. A missing input stays missing until the caller applies a default. */
export function inputOf(call: Call): unknown {
  return call.name === RUN_COMMAND ? call.arguments["input"] : call.arguments;
}
