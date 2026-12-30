// Both /mcp and dipper mcp serve the same tools, prompts and instructions. The transports
// differ in how long they can reuse a person's access (concept/external-mcp.md#local-mcp).
import {
  alwaysContextForModel,
  CommandError,
  commandsFor,
  compactCommandIndex,
  contextFor,
  fluencyOf,
  version,
  type Config,
  type ContextOptions,
  type Surface,
} from "@dipper/core";
import { McpServer } from "@modelcontextprotocol/server";
import { INDEX_LIMIT, serverInstructions } from "./instructions.ts";
import { addSkillPrompts } from "./prompts.ts";
import { DIRECT_COMMANDS, registerTools, type McpPerson, type ContextResult } from "./tools.ts";

interface ServerSetup {
  readonly config: Config;
  readonly person: McpPerson | undefined;
  /** What each command's context is built with, such as the web server's services. */
  readonly options?: (() => Promise<ContextOptions>) | undefined;
  /** Reads the view's HTML. Left out, tools answer with no view. */
  readonly viewHtml?: () => Promise<string>;
  /** Hears of a command that broke instead of refusing. */
  readonly logError?: ((error: Error) => void) | undefined;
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
  { person, viewHtml, logError }: ServerSetup,
  context: () => Promise<ContextResult>,
): Promise<McpServer> {
  const opened = await context();
  const ready = "error" in opened ? undefined : opened.context;
  // Local stdio keeps these instructions even if access changes. Only a command can
  // check the person's current access on that connection.
  const [company, fluency] = await Promise.all([
    ready && alwaysContextForModel(ready, { maskContacts: person?.via === "local" }),
    ready && fluencyOf(ready),
  ]);
  const commandIndex =
    ready && compactCommandIndex(commandsFor(ready), DIRECT_COMMANDS, INDEX_LIMIT);
  const scripts = ready?.sandbox !== undefined;
  const instructions = serverInstructions(company, person?.scope, {
    commandIndex,
    fluency,
    scripts,
  });
  const server = new McpServer({ name: "dipper", version }, { instructions });
  registerTools(server, { person, context, viewHtml, logError });
  await addSkillPrompts(server, context);
  return server;
}

const NO_PERSON =
  "Add ?as= and your email to the MCP server's URL, such as /mcp?as=you@example.com.";

/** Missing or unlisted people get a refusal. Let setup errors reach the server's error handler. */
async function personContext({ config, person, options }: ServerSetup): Promise<ContextResult> {
  if (person === undefined) {
    return { error: NO_PERSON };
  }
  const { email, scope, profile = "analyst" } = person;
  try {
    const surface: Surface = { name: "mcp", scope, profile };
    const opened = await contextFor(config, email, surface, await options?.());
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
