// Who may run what: shared role flags and description text for commands that only developers, and for some Dipper's
// support account, may run.
import { makesAnalyses, type Person } from "../access/access.ts";
import { mayRun } from "../calls/command.ts";

/**
 * Who may run these: the people who may change the model and data stack, which is developers and
 * Dipper's support account. An admin manages people and groups, and needs the developer role to
 * build. Claude and ChatGPT never do: only an MCP connection on the developer profile is offered
 * these (concept/external-mcp.md#profiles).
 */
export const FOR_AUTHORS = {
  role: "developer",
  orSupport: true,
  mcp: "developer",
} as const;

/** Who may run these: developers, not Dipper's support account, and MCP as FOR_AUTHORS has it. */
export const FOR_DEVELOPERS = { role: "developer", mcp: "developer" } as const;

/** Who may run these: FOR_AUTHORS, and anyone with the warehouse scope, since they change nothing. */
export const FOR_WAREHOUSE_READERS = { ...FOR_AUTHORS, orWarehouse: true } as const;

/**
 * Whether the person may draft a metric, which only FOR_AUTHORS publish: they may, and so may an
 * editor with the warehouse scope (concept/access.md#warehouse-access).
 */
export const draftsMetrics = (person: Person): boolean =>
  mayRun(person, FOR_AUTHORS) || makesAnalyses(person);

/** Who may run FOR_AUTHORS commands, as each one's description ends. */
export const ONLY = "Developers and Dipper's support account only.";

/** Who may run FOR_WAREHOUSE_READERS commands, the same way. */
export const READERS_ONLY =
  "Developers, people with the warehouse scope and Dipper's support account only.";
