// Tool names shared by the command runner and readers of saved tool calls.

/** The commands loaded up front, each as its own typed tool. Evals decide what joins. */
export const TYPED_COMMANDS = ["discover", "query.run"];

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
