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

/** The read commands every profile offers, which the fixed tools run. */
const offered = OFFERED.analyst.read;

/** Who a request acts as, whether their sign-in lets them change anything, and how they connected. */
export interface McpPerson {
  readonly email: string;
  readonly scope: "read" | "write";
  /**
   * An app the person signed in to, a CLI they signed in with `dipper login`, a personal API token, the person picked on this machine, or
   * `dipper mcp` on this machine, which is "local".
   */
  readonly via: "app" | "signin" | "token" | "picker" | "local";
  /**
   * The MCP command profile this connection may reach. Defaults to "analyst". On
   * /mcp an OAuth app needs the `developer` scope alongside `read` and `write` to get "developer",
   * and a CLI's sign-in has it. Either way only a developer or support account keeps it.
   */
  readonly profile?: McpProfile;
}

/** Callers whose client may keep the list of tools it first saw. */
const KEEPS_LIST: ReadonlySet<McpPerson["via"]> = new Set(["app", "picker"]);

/**
 * Whether the person sees the tool that changes things. A personal token that only reads doesn't,
 * since its clients, such as Claude Code, read the list again on each connection, and neither does
 * a read-only `dipper mcp` or `dipper login`. An app that only reads still does, since ChatGPT keeps the list it saw
 * when a workspace admin approved it.
 */
function seesChanges(person: McpPerson | undefined): boolean {
  return person?.scope === "write" || person === undefined || KEEPS_LIST.has(person.via);
}

const ANNOTATIONS = {
  read: { readOnlyHint: true },
  write: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
} as const;

/** A read command with a tool of its own, as COMMAND_TOOLS lists it. */
interface CommandTool {
  readonly tool: string;
  readonly command: string;
  /** A line for the host, after the command's description, where it needs one. */
  readonly hint?: string;
  /** Hosts that support MCP Apps draw the tool's results in the view. */
  readonly view?: true;
  /** What the tool adds to the command's result. */
  readonly adds?: (called: CallToolResult, args: unknown) => CallToolResult;
}

/**
 * The commands with a tool of their own: where a question starts, and the two whose results hosts
 * draw as a view, which belongs to a tool. Every other command runs through the run tools.
 */
const COMMAND_TOOLS: readonly CommandTool[] = [
  {
    tool: "discover",
    command: "discover",
    hint: "Call this first to find the metric, dimension, and app names that query and dataset.run take. If ambiguous lists more than one match, ask the person which they mean. If match is partial or none, say plainly that no exact metric or term exists rather than substituting a similar metric. If a term is untracked, say so rather than substituting a similar metric.",
  },
  {
    tool: "query",
    command: "query.run",
    view: true,
    adds: withQueryContext,
    hint: "Draws the result for the person. To chain queries or calculate across them, use a script with run_read_command.",
  },
  {
    tool: "get_app",
    command: "app.get",
    view: true,
    hint: "Reads published dashboards, documents, spreadsheets, and custom-app manifests (not custom-app source files), and draws the app for the person. For custom-app files or draft files, run app.custom.get; for any app's draft review/version, run app.draft.get.",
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

/** The command that runs each tool's scripts. */
const SCRIPT_COMMAND = { read: "code.read", write: "code.run" } as const;

/** Commands the index leaves out: those with a tool of their own, and the run tools' scripts. */
export const DIRECT_COMMANDS: ReadonlySet<string> = new Set([
  ...TOOLS.map(({ command }) => command),
  ...Object.values(SCRIPT_COMMAND),
]);

/** The view: one HTML document that draws a query's rows or an app (concept/external-mcp.md). */
const VIEW = "ui://dipper/view.html";

const RunInput = Type.Object(
  {
    command: Type.Optional(
      Type.String({
        description: "One command's name, such as calendar.get. Leave out with code.",
      }),
    ),
    input: Type.Optional(Type.Unknown({ description: "The command's input. Defaults to {}." })),
    code: Type.Optional(
      Type.String({
        description: "A Python script that runs several commands, in place of command and input.",
      }),
    ),
  },
  { additionalProperties: false },
);

type Run = (name: string, input: unknown) => Promise<CallToolResult>;

/** The person's command context, or why there is none. */
export type ContextResult = { readonly context: Context } | { readonly error: string };

interface ToolOptions {
  readonly person: McpPerson | undefined;
  readonly profile: McpProfile;
  readonly context: () => Promise<ContextResult>;
  readonly viewHtml: (() => Promise<string>) | undefined;
}

/** Offer the same fixed tools on both profiles. The profile limits what the run tools reach. */
export function registerTools(
  server: McpServer,
  { person, profile, context, viewHtml }: ToolOptions,
): void {
  const run: Run = async (name, input) => runAs(context, name, input);
  registerCommandTools(server, run, viewHtml);
  registerRunTool(server, run, "read", profile);
  if (seesChanges(person)) {
    registerRunTool(server, run, "write", profile);
  }
}

/**
 * Registers the fixed tools, each running one command. With `viewHtml`, the tools with a view draw
 * their results in it; without, they answer with data alone.
 */
function registerCommandTools(
  server: McpServer,
  run: Run,
  viewHtml: (() => Promise<string>) | undefined,
): void {
  for (const { tool, command, hint, view, adds, description, input } of TOOLS) {
    const registration = {
      description: hint === undefined ? description : `${description} ${hint}`,
      inputSchema: standardJsonSchema(() => input),
      annotations: ANNOTATIONS.read,
    };
    const callback = async (args: unknown) => {
      const called = await run(command, args);
      return adds === undefined ? called : adds(called, args);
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

/** What a script may use, for both run tools. code.read's and code.run's descriptions say more. */
const SCRIPTS =
  "`import dipper`: dipper.query(cube_query) returns rows as a list of dicts, dipper.call(command, input) runs any other command and returns its result, print() and dipper.answer(text, table=rows_or_dataframe) return what you need, and pandas, NumPy, SciPy, scikit-learn and DuckDB are installed. Pass show=True to dipper.query for numbers you'll quote: those rows come back unchanged under shown, and stay governed. Anything a script calculates is Analysis, not a governed metric: say how you worked it out. One script has 60 seconds and 100 calls. If it says code runs aren't set up, run the commands one at a time.";

/**
 * What run_read_command and run_write_command tell hosts. They name few commands, so a new command
 * changes neither: hosts find commands with command.list and command.describe instead.
 */
const RUN_DESCRIPTIONS = {
  read: [
    "Runs Dipper read commands: one by name with its input, or a Python script with code that chains many. Nothing here changes anything.",
    "Prefer one script whenever a step uses an earlier step's result, the same read repeats, or you calculate across results.",
    SCRIPTS,
    'For questions about Dipper, use docs.search with {"query": "your task"}, then docs.get with {"name": "article-name"}. Check command.describe for what you can do here.',
    'To find commands, run command.list with this tool: with no input it lists the command groups, and with a group, such as {"group": "app"}, it lists each command with effects and required keys (add "includeInput": true for compact input schemas).',
    'command.describe accepts {"name": "app.get"} for one command or {"names": ["app.get", "dataset.run"]} for batch lookups, returning input schemas and whether each reads or writes.',
    "app.list lists the apps, hub.list the hubs that hold them, and dataset.run runs one of an app's datasets with given inputs. Run write commands with run_write_command.",
  ].join(" "),
  write: [
    "Runs Dipper commands that change data: one write command by name with its input, or a Python script with code that chains reads and draft edits.",
    "A script can't publish, or make any other change that takes effect at once: run that command by name, on its own, after the script.",
    SCRIPTS,
    "Edits a script made to drafts before an error stay.",
    'To find commands, run command.list (use {"group": "...", "includeInput": true} for schemas) and command.describe (supports {"names": [...]}) with run_read_command.',
    "For apps: app.create makes dashboards, sketches, and documents, app.workbook.create spreadsheets, and app.custom.create custom apps. app.edit edits dashboards and documents only: use app.workbook.edit for spreadsheets and app.custom.edit for custom apps. Pass app.edit the draft version that app.get, app.draft.get, or the last edit returned, or 0 when no draft is open. app.publish publishes a draft of any app kind.",
    "Run a single read command, or a script that only reads, with run_read_command.",
  ].join(" "),
} as const;

/**
 * run_read_command and run_write_command: any command with an MCP adapter, by name, or a script
 * that calls several. The read tool runs only read commands and scripts that only read, so hosts
 * run it without asking. The write tool runs one write command, or a script that reads and edits
 * drafts.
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
  server.registerTool(
    `run_${effects}_command`,
    {
      description: RUN_DESCRIPTIONS[effects],
      inputSchema: jsonSchema(RunInput),
      annotations: ANNOTATIONS[effects],
    },
    async (args: unknown) => {
      if (
        !Value.Check(RunInput, args) ||
        (args.command === undefined) === (args.code === undefined)
      ) {
        return toolResult(
          failure("invalid_input", "Pass a command name and its input, or code, not both."),
        );
      }
      const { command, input = {}, code } = args;
      if (command === undefined) {
        return run(SCRIPT_COMMAND[effects], { code });
      }
      if (others.some(({ name }) => name === command)) {
        const wrong = `${command} isn't a ${effects} command. Run it with ${otherTool}.`;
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
