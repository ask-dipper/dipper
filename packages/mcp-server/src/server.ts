// Both /mcp and dipper mcp serve the same tools, prompts and instructions. The transports
// differ in how long they can reuse a person's access (concept/external-mcp.md#local-mcp).
import {
  CommandError,
  commandsFor,
  compactCommandIndex,
  contextFor,
  readBrandContext,
  version,
  type Config,
  type Context,
  type McpProfile,
  type Stores,
  type Surface,
} from "@dipper/core";
import { McpServer } from "@modelcontextprotocol/server";
import { serverInstructions } from "./instructions.ts";
import { addSkillPrompts } from "./prompts.ts";
import { DIRECT_COMMANDS, registerTools, type McpPerson, type ContextResult } from "./tools.ts";

/** The ports of the commands that run the stack itself. */
export type Operations = Pick<Context, "schedule" | "migrateStores">;

interface ServerSetup {
  readonly config: Config;
  readonly person: McpPerson | undefined;
  readonly profile: McpProfile;
  readonly stores: Stores | undefined;
  readonly report: ((error: unknown) => void) | undefined;
  readonly viewHtml: (() => Promise<string>) | undefined;
  readonly capture?: Context["capture"] | undefined;
  /** What schedule.*, alert.run, and stack.migrate reach, which the process serving this opened. */
  readonly operations?: Operations | undefined;
}

/** Share one read of access.yaml across the prompts and tool calls in this HTTP request. */
export function serverForRequest(setup: ServerSetup): () => Promise<McpServer> {
  let opened: Promise<ContextResult> | undefined;
  const context = async () => (opened ??= personContext(setup));
  return async () => buildServer(setup, context);
}

/** A stdio connection outlives a single call, so each command must read access.yaml again. */
export function serverForStdio(setup: ServerSetup): () => Promise<McpServer> {
  const context = async () => personContext(setup);
  return async () => buildServer(setup, context);
}

async function buildServer(
  { config, person, profile, viewHtml }: ServerSetup,
  context: () => Promise<ContextResult>,
): Promise<McpServer> {
  const [brandContext, opened] = await Promise.all([readBrandContext(config.repoDir), context()]);
  const effectiveProfile =
    profile === "developer" &&
    !("error" in opened) &&
    opened.context.surface.name === "mcp" &&
    opened.context.surface.profile === "developer"
      ? "developer"
      : "analyst";
  const commandIndex =
    "error" in opened
      ? undefined
      : compactCommandIndex(commandsFor(opened.context), DIRECT_COMMANDS);
  const scripts = !("error" in opened) && opened.context.sandbox !== undefined;
  const instructions = serverInstructions(brandContext, person?.scope, { commandIndex, scripts });
  const server = new McpServer({ name: "dipper", version }, { instructions });
  registerTools(server, { person, profile: effectiveProfile, context, viewHtml });
  await addSkillPrompts(server, context);
  return server;
}

const NO_PERSON =
  "Add ?as= and your email to the MCP server's URL, such as /mcp?as=you@example.com.";

/** Missing or unlisted people get a refusal. Let setup errors reach the server's error handler. */
async function personContext({
  config,
  person,
  stores,
  report,
  profile,
  capture,
  operations,
}: ServerSetup): Promise<ContextResult> {
  if (person === undefined) {
    return { error: NO_PERSON };
  }
  try {
    const surface: Surface = { name: "mcp", scope: person.scope, profile };
    const opened = await contextFor(config, person.email, surface, {
      report,
      stores,
      capture,
      ...operations,
    });
    const allowed =
      profile === "developer" && opened.person.role !== "developer" && !opened.person.support
        ? { ...opened, surface: { ...surface, profile: "analyst" as const } }
        : opened;
    return { context: allowed };
  } catch (error) {
    if (error instanceof CommandError && error.code === "forbidden") {
      return { error: error.message };
    }
    throw error;
  }
}
