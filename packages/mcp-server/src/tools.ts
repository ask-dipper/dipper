// The external MCP's tools (concept/external-mcp.md). Each runs its command as the person, so
// the role and group checks apply here as on every surface.
import {
  commandsOn,
  draft2020,
  failure,
  runCommand,
  Screenshot,
  shortInput,
  type Context,
  type McpProfile,
} from "@dipper/core";
import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from "@modelcontextprotocol/ext-apps/server";
import type {
  CallToolResult,
  McpServer,
  StandardSchemaWithJSON,
} from "@modelcontextprotocol/server";
import Type, { type TSchema } from "typebox";
import { withHubs, type Follow } from "./hubs.ts";
import { appendDraftPicture, toolResult, withQueryContext } from "./result.ts";
import { Value } from "typebox/value";

/** The commands the external MCP reaches on a profile, which the command layer decides. */
function offeredOn(profile: McpProfile) {
  const offered = commandsOn({ name: "mcp", profile });
  return {
    read: offered.filter(({ effects }) => effects === "read"),
    write: offered.filter(({ effects }) => effects === "write"),
  };
}

const OFFERED = { analyst: offeredOn("analyst"), developer: offeredOn("developer") } as const;

/** The commands the fixed tools run, which every profile offers. */
const offered = [...OFFERED.analyst.read, ...OFFERED.analyst.write];

/** Who a request acts as, whether their sign-in lets them change anything, and how they connected. */
export interface McpPerson {
  readonly email: string;
  readonly scope: "read" | "write";
  /**
   * An app the person signed in to, a personal API token, the person picked on this machine, or
   * `dipper mcp` on this machine, which is "local".
   */
  readonly via: "app" | "token" | "picker" | "local";
  /**
   * The MCP command profile this connection may reach. Defaults to "analyst". Only an OAuth app
   * granted the `developer` scope alongside `read` and `write` gets "developer" on /mcp.
   */
  readonly profile?: McpProfile;
}

/**
 * Whether the person sees the tools that change things. A personal token that only reads doesn't,
 * since its clients, such as Claude Code, read the list again on each connection, and neither does
 * a read-only `dipper mcp`. An app that only reads still does, since ChatGPT keeps the list it saw
 * when a workspace admin approved it.
 */
function seesChanges(person: McpPerson | undefined): boolean {
  return person?.scope === "write" || (person?.via !== "token" && person?.via !== "local");
}

/** What a tool does to Dipper, as hosts read it before they run it. */
type Hint = "read" | "draft" | "publish";

const ANNOTATIONS = {
  read: { readOnlyHint: true },
  // Drafts change nothing anyone else sees until someone publishes.
  draft: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  publish: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
} as const;

/** A tool that runs one command, as COMMAND_TOOLS lists it. */
interface CommandTool {
  readonly tool: string;
  readonly command: string;
  readonly does?: Hint;
  /** A line for the host, after the command's description, where it needs one. */
  readonly hint?: string;
  /** Hosts that support MCP Apps draw the tool's results in the view. */
  readonly view?: true;
  /** A step after the command, for a tool whose answer holds more than the command's result. */
  readonly adds?: (
    called: CallToolResult,
    args: unknown,
    follow: Follow,
  ) => CallToolResult | Promise<CallToolResult>;
}

const COMMAND_TOOLS: readonly CommandTool[] = [
  {
    tool: "discover",
    command: "discover",
    hint: "Call this first to find the metric, dimension, and app names that query and run_dataset take. If ambiguous lists more than one match, ask the person which they mean. If match is partial or none, say plainly that no exact metric or term exists rather than substituting a similar metric. If a term is untracked, say so rather than substituting a similar metric.",
  },
  { tool: "query", command: "query.run", view: true, adds: withQueryContext },
  { tool: "run_dataset", command: "dataset.run" },
  {
    tool: "list_apps",
    command: "app.list",
    hint: "The answer's hubs lists the hubs the person can see, each with its apps in tab order, or hubsError says why they couldn't be listed.",
    adds: withHubs,
  },
  {
    tool: "get_app",
    command: "app.get",
    view: true,
    hint: "Reads published dashboards, documents, spreadsheets, and custom-app manifests (not custom-app source files). For custom-app files or draft files, run app.custom.get; for any app's draft review/version, run app.draft.get.",
  },
  {
    tool: "create_app",
    command: "app.create",
    does: "draft",
    hint: "Creates dashboard, sketch, or document apps. Use app.workbook.create for spreadsheets and app.custom.create for custom apps.",
  },
  {
    tool: "edit_app",
    command: "app.edit",
    does: "draft",
    hint: "Edits dashboard and document apps only (use app.workbook.edit for spreadsheets and app.custom.edit for custom apps). Pass the draft version get_app, app.draft.get, or a previous edit returned, or 0 / omit when no draft is open.",
  },
  {
    tool: "publish_app",
    command: "app.publish",
    does: "publish",
    hint: "Publishes drafts for any app kind (dashboard, document, spreadsheet, or custom app).",
  },
];

/** A tool from COMMAND_TOOLS with its command's description and compact input schema. */
interface ResolvedTool extends CommandTool {
  readonly description: string;
  readonly input: Record<string, unknown>;
}

/**
 * The tools with their commands, which throws on a command the MCP server doesn't offer. It runs
 * when the module loads, so a wrong name fails every test that imports it, not each request.
 */
function commandTools(table: readonly CommandTool[] = COMMAND_TOOLS): ResolvedTool[] {
  return table.map((entry) => {
    const command = offered.find(({ name }) => name === entry.command);
    if (command === undefined) {
      throw new Error(
        `The MCP tool ${entry.tool} names ${entry.command}, which the MCP server doesn't offer.`,
      );
    }
    return { ...entry, description: command.description, input: shortInput(offered, command) };
  });
}

const TOOLS = commandTools();

/** Command names already exposed directly as dedicated top-level MCP tools. */
export const DIRECT_COMMANDS: ReadonlySet<string> = new Set(TOOLS.map(({ command }) => command));

/** The view: one HTML document that draws a query's rows or an app (concept/external-mcp.md). */
const VIEW = "ui://dipper/view.html";

const RunCommand = Type.Object(
  {
    command: Type.String({ description: "The command's name, such as calendar.get." }),
    input: Type.Optional(Type.Unknown({ description: "The command's input. Defaults to {}." })),
  },
  { additionalProperties: false },
);

type Run = Follow["run"];

/** The person's command context, or why there is none. */
export type ContextResult = { readonly context: Context } | { readonly error: string };

interface ToolOptions {
  readonly person: McpPerson | undefined;
  readonly profile: McpProfile;
  readonly context: () => Promise<ContextResult>;
  readonly logError: ((error: Error) => void) | undefined;
  readonly viewHtml: (() => Promise<string>) | undefined;
}

/** Offer the same fixed tools on both profiles. The profile limits what the run tools reach. */
export function registerTools(
  server: McpServer,
  { person, profile, context, logError, viewHtml }: ToolOptions,
): void {
  const run: Run = async (name, input) => runAs(context, name, input);
  const changes = seesChanges(person);
  registerCommandTools(server, { run, logError }, { changes, viewHtml });
  registerRunTool(server, run, "read", profile);
  if (changes) {
    registerRunTool(server, run, "write", profile);
  }
}

/**
 * Registers the fixed tools, each running one command. With `viewHtml`, the tools with a view draw
 * their results in it; without, they answer with data alone.
 */
function registerCommandTools(
  server: McpServer,
  follow: Follow,
  { changes, viewHtml }: { changes: boolean; viewHtml: (() => Promise<string>) | undefined },
): void {
  const tools = changes ? TOOLS : TOOLS.filter(({ does = "read" }) => does === "read");
  for (const { tool, command, hint, view, does = "read", adds, description, input } of tools) {
    const registration = {
      description: hint === undefined ? description : `${description} ${hint}`,
      inputSchema: standardJsonSchema(() => input),
      annotations: ANNOTATIONS[does],
    };
    const callback = async (args: unknown) => {
      const called = await follow.run(command, args);
      return adds === undefined ? called : adds(called, args, follow);
    };
    if (view === true && viewHtml !== undefined) {
      registerAppTool(
        server,
        tool,
        { ...registration, _meta: { ui: { resourceUri: VIEW } } },
        callback,
      );
    } else {
      server.registerTool(tool, registration, callback);
    }
  }
  if (viewHtml !== undefined) {
    registerAppResource(server, "Dipper", VIEW, {}, async () => ({
      contents: [{ uri: VIEW, mimeType: RESOURCE_MIME_TYPE, text: await viewHtml() }],
    }));
  }
}

/**
 * What run_read_command and run_write_command tell hosts. They name no command, so a new command
 * changes neither: hosts find commands with command.list and command.describe instead.
 */
const RUN_DESCRIPTIONS = {
  read: [
    "Runs one Dipper read command by name with its input. Read commands change nothing.",
    'For questions about Dipper, use docs.search with {"query": "your task"}, then docs.get with {"name": "article-name"}. Check command.describe for what you can do here.',
    'To find commands, run command.list with this tool: with no input it lists the command groups, and with a group, such as {"group": "app"}, it lists each command with effects and required keys (add "includeInput": true for compact input schemas).',
    'command.describe accepts {"name": "app.get"} for one command or {"names": ["app.get", "dataset.run"]} for batch lookups, returning input schemas and whether each reads or writes.',
    "Run write commands with run_write_command.",
  ].join(" "),
  write: [
    "Runs one Dipper write command by name with its input. Write commands change data in Dipper.",
    'To find them, run command.list (use {"group": "...", "includeInput": true} for schemas) and command.describe (supports {"names": [...]}) with run_read_command.',
    "Run read commands with run_read_command.",
  ].join(" "),
} as const;

/**
 * run_read_command and run_write_command: any command with an MCP adapter, by name. The read tool
 * runs only read commands, so hosts run it without asking; the write tool only write commands.
 */
function registerRunTool(
  server: McpServer,
  run: Run,
  effects: "read" | "write",
  profile: McpProfile,
): void {
  const { read, write } = OFFERED[profile];
  const [others, otherTool] =
    effects === "read" ? [write, "run_write_command"] : [read, "run_read_command"];
  const doing = effects === "read" ? "read" : "write";
  server.registerTool(
    `run_${effects}_command`,
    {
      description: RUN_DESCRIPTIONS[effects],
      inputSchema: jsonSchema(RunCommand),
      annotations: effects === "read" ? ANNOTATIONS.read : ANNOTATIONS.publish,
    },
    async (args: unknown) => {
      if (!Value.Check(RunCommand, args)) {
        return toolResult(failure("invalid_input", "Pass a command name and its input."));
      }
      const { command, input = {} } = args;
      if (others.some(({ name }) => name === command)) {
        const wrong = `${command} isn't a ${doing} command. Run it with ${otherTool}.`;
        return toolResult(failure("invalid_input", wrong));
      }
      return run(command, input);
    },
  );
}

/**
 * Wraps a JSON Schema 2020-12 object for the MCP SDK. The command checks its input when it runs,
 * with clearer messages than the SDK's, so the SDK passes the arguments through unchanged.
 */
function standardJsonSchema(
  json: () => Record<string, unknown>,
): StandardSchemaWithJSON<unknown, unknown> {
  return {
    "~standard": {
      version: 1,
      vendor: "dipper",
      validate: (value) => ({ value }),
      jsonSchema: { input: json, output: json },
    },
  };
}

/**
 * Hands the host the command's own schema. The command checks its input when it runs, with
 * clearer messages than the SDK's, so the SDK passes the arguments through unchanged.
 */
export function jsonSchema(schema: TSchema): StandardSchemaWithJSON<unknown, unknown> {
  return standardJsonSchema(() => draft2020(schema));
}

const CustomWrite = Type.Object({ id: Type.String() });

/** Attach a draft screenshot after custom app writes without ever failing the write itself. */
async function withMcpDraftPicture(
  id: string,
  context: Context,
  called: CallToolResult,
): Promise<CallToolResult> {
  if (context.webUrl === undefined) {
    return appendDraftPicture(
      called,
      "Draft screenshot unavailable: Dipper's web server (DIPPER_WEB_URL) isn't configured on this connection.",
    );
  }
  const shot = await runCommand("view.screenshot", { app: id, draft: true }, context).catch(
    (error: unknown) => {
      if (context.signal?.aborted === true) {
        throw error;
      }
      return failure("upstream", "The browser couldn't capture the draft.");
    },
  );
  if (shot.ok && Value.Check(Screenshot, shot.result)) {
    return appendDraftPicture(called, shot.result);
  }
  const reason = shot.ok ? "Invalid image result." : shot.error.message;
  return appendDraftPicture(called, `Draft screenshot unavailable: ${reason}`);
}

/**
 * Runs a command as the person. The command layer masks contact details for anyone without the
 * pii scope, since the result goes to a model, and refuses a change to a person whose sign-in only reads.
 */
async function runAs(
  context: () => Promise<ContextResult>,
  name: string,
  input: unknown,
): Promise<CallToolResult> {
  const opened = await context();
  if ("error" in opened) {
    return toolResult(failure("forbidden", opened.error));
  }
  const envelope = await runCommand(name, input, opened.context);
  const called = toolResult(envelope);
  if (
    (name === "app.custom.create" || name === "app.custom.edit") &&
    envelope.ok &&
    Value.Check(CustomWrite, envelope.result)
  ) {
    return withMcpDraftPicture(envelope.result.id, opened.context, called);
  }
  return called;
}
