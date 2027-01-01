// What a turn Dipper starts by itself may do (concept/routines.md#an-ai-routine-only-reads):
// read, and nothing else. Nobody is there to say yes, so nothing waits for one. The command layer
// checks every call, whether the AI model makes it or a script of its.
import { CommandError } from "../errors.ts";

/**
 * Commands that check what they are about to do themselves: code.run's script calls are each
 * checked as it makes them, and mcp.call knows the tool it calls (refuseUnattended).
 */
const CHECKS_ITSELF: ReadonlySet<string> = new Set(["code.run", "mcp.call"]);

const ONLY_READS = "Dipper started this turn itself, so it only reads and changes nothing.";

const WHAT_NOW =
  "Don't try another way. Say in your report what you couldn't do. A person can reply in this chat to ask for it.";

/** Why a turn Dipper started itself can't run the command, if it can't. */
export function unattendedProblem(command: {
  readonly name: string;
  readonly effects: "read" | "write" | "external";
}): string | undefined {
  // web.read reads, but a new website needs a person's yes.
  if (command.name === "web.read") {
    return `Reading a web page needs a yes, and nobody is there to give it. ${ONLY_READS} ${WHAT_NOW}`;
  }
  return command.effects === "read" || CHECKS_ITSELF.has(command.name)
    ? undefined
    : `${command.name} makes a change. ${ONLY_READS} ${WHAT_NOW}`;
}

/**
 * Refuses a tool of an outside MCP server in a turn Dipper started, unless Dipper treats it as one
 * that reads and it is set to run unasked.
 */
export function refuseUnattended(
  { origin }: { readonly origin?: { readonly unattended?: true } | undefined },
  {
    server,
    tool,
    use,
  }: {
    readonly server: { readonly title: string };
    readonly tool: { readonly name: string; readonly kind: "reads" | "changes" };
    readonly use: "allow" | "ask" | "never";
  },
): void {
  if (origin?.unattended !== true || (tool.kind === "reads" && use === "allow")) {
    return;
  }
  const why =
    tool.kind === "changes"
      ? `${tool.name} on ${server.title} can make changes.`
      : `${tool.name} on ${server.title} isn't set to Always allow.`;
  throw new CommandError("forbidden", `${why} ${ONLY_READS} ${WHAT_NOW}`);
}
