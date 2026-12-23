// Which tools may run, and which ask first (concept/mcp-servers.md#what-may-run). The workspace
// sets the limits, and each person can tighten them for themselves. Browser-safe.
import type { McpChoiceChange, McpToolKind, McpUse, McpUses } from "./schema.ts";

const STRICTNESS: Readonly<Record<McpUse, number>> = { allow: 0, ask: 1, never: 2 };

/** Whether `use` is freer than `limit`, so choosing it would change nothing. */
export const looserThan = (use: McpUse, limit: McpUse): boolean =>
  STRICTNESS[use] < STRICTNESS[limit];

export const stricterOf = (a: McpUse, b: McpUse): McpUse => (looserThan(a, b) ? b : a);

/** A new server's limits: reading runs, and anything else asks. */
export const NEW_LIMITS: McpUses = { reads: "allow", changes: "ask", tools: {} };

/** A person who has chosen nothing follows the workspace. */
export const NO_CHOICES: McpUses = { reads: "allow", changes: "allow", tools: {} };

interface Tool {
  readonly name: string;
  readonly kind: McpToolKind;
}

/** The tool's own setting, or its group's. */
export function useIn(uses: McpUses, { name, kind }: Tool): McpUse {
  return (Object.hasOwn(uses.tools, name) ? uses.tools[name] : undefined) ?? uses[kind];
}

/** What applies to the person: the stricter of the workspace's limit and their own setting. */
export function useFor(limits: McpUses, mine: McpUses, tool: Tool): McpUse {
  return stricterOf(useIn(limits, tool), useIn(mine, tool));
}

/** A group's setting after a change to it. Null, for a person's own, chooses nothing. */
const groupUse = (before: McpUse, change: McpUse | null | undefined): McpUse =>
  change === null ? "allow" : (change ?? before);

/** The uses with the change made. */
export function changedUses(uses: McpUses, change: McpChoiceChange): McpUses {
  const tools = new Map(Object.entries(uses.tools));
  for (const [name, use] of Object.entries(change.tools ?? {})) {
    if (use === null) {
      tools.delete(name);
    } else {
      tools.set(name, use);
    }
  }
  return {
    reads: groupUse(uses.reads, change.reads),
    changes: groupUse(uses.changes, change.changes),
    tools: Object.fromEntries(tools),
  };
}
