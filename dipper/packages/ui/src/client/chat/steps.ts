// What the agent's steps read as in the chat: words for each command it ran (wording/steps.ts), since a
// command's name means nothing to most people. A command with no words here shows by its name,
// so nothing the agent did is hidden.
import type { McpToolUsed } from "@dipper/agent/browser";
import type { Level } from "@dipper/wording";
import { DRAFT, stepWords, type Words } from "../wording/steps.ts";

/** What a line needs of a step: the command it ran, and whether it worked. */
interface Ran {
  readonly tool: string;
  /** The MCP server's tool it called, by the server's ID and the tool's own name. */
  readonly mcp?: McpToolUsed | undefined;
  readonly ok: boolean | undefined;
}

/**
 * Commands that change a draft. The single-op names, such as app.component.add, are gone, but
 * conversations saved before then still show them.
 */
const DRAFT_PARTS = /^app\.(component|layout|dataset|input|callout|draft)\./;

function wordsFor({ tool, mcp }: Pick<Ran, "tool" | "mcp">, level: Level): Words {
  if (mcp !== undefined) {
    const named = `${mcp.tool} from ${mcp.server}`;
    return [`Used ${named}`, `Using ${named}`];
  }
  return (
    stepWords(tool, level) ?? (DRAFT_PARTS.test(tool) ? DRAFT : [`Ran ${tool}`, `Running ${tool}`])
  );
}

/** What a command did, such as "Published an app", for a list of what people did. */
export const doneText = (tool: string, level: Level): string => wordsFor({ tool }, level)[0];

/** The progress line while a command runs, such as "Querying the data…". */
export function workingText(
  step: Pick<Ran, "tool" | "mcp"> & { readonly tries?: true | undefined },
  level: Level,
): string {
  if (step.tries === true) {
    return "Checking what the function would do, which can take a few minutes…";
  }
  return `${wordsFor(step, level)[1]}…`;
}

const times = (count: number): string => (count === 2 ? "twice" : `${String(count)} times`);

/** "Queried the data · twice, 1 didn't work", from how often a step ran and how often it failed. */
function line(done: string, count: number, failed: number): string {
  if (count === 1) {
    return failed === 0 ? done : `${done} · didn't work`;
  }
  return `${done} · ${times(count)}${failed === 0 ? "" : `, ${String(failed)} didn't work`}`;
}

/** One line for each thing the steps did, in the order each first ran, with repeats counted. */
export function activityLines(steps: readonly Ran[], level: Level): string[] {
  const seen = new Map<string, { count: number; failed: number }>();
  for (const step of steps) {
    const [done] = wordsFor(step, level);
    const before = seen.get(done) ?? { count: 0, failed: 0 };
    seen.set(done, {
      count: before.count + 1,
      failed: before.failed + (step.ok === false ? 1 : 0),
    });
  }
  return Array.from(seen, ([done, { count, failed }]) => line(done, count, failed));
}
