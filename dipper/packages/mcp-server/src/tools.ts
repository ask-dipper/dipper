// The external MCP's tools (concept/external-mcp.md). Each runs its command as the person, so
// the role and group checks apply here as on every surface.
import {
  brokeReply,
  commandsOn,
  draft2020,
  draftPictures,
  failure,
  replyForModel,
  runCommand,
  shortInput,
  type Context,
  type Envelope,
  type McpProfile,
  type ScriptCall,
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
import Type from "typebox";
import { appendPicture, toolResult, withQueryContext } from "./result.ts";
import { Value } from "typebox/value";

/** The read commands every profile offers, which the fixed tools run. */
const offered = commandsOn({ name: "mcp", profile: "analyst" }).filter(
  ({ effects }) => effects === "read",
);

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
   * The MCP command profile this connection may reach. Defaults to "analyst". On /mcp only an OAuth
   * app granted the `developer` scope alongside `read` and `write`, or a CLI's sign-in, gets
   * "developer", and `dipper mcp` names its own. Only a developer or support account keeps it.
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
    hint: "Call this first to find the metric, dimension, and app names that query and dataset.run take. If ambiguous lists more than one match, ask the person which they mean. If match is partial or none, say plainly that no exact metric exists rather than substituting a similar one.",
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
    hint: "Reads published dashboards, spreadsheets, and custom-app manifests (not custom-app source files), and draws the app for the person. For custom-app files or draft files, run app.custom.get; for any app's draft review/version, run draft.get.",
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
const TOOLS: readonly ResolvedTool[] = COMMAND_TOOLS.map((entry) => {
  const command = offered.find(({ name }) => name === entry.command);
  if (command === undefined) {
    throw new Error(
      `The MCP tool ${entry.tool} names ${entry.command}, which the MCP server doesn't offer.`,
    );
  }
  return { ...entry, description: command.description, input: shortInput(offered, command) };
});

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

const RUN_INPUT = jsonSchema(draft2020(RunInput));

type Run = (name: string, input: unknown) => Promise<CallToolResult>;

/** The person's command context, or why there is none. */
export type ContextResult = { readonly context: Context } | { readonly error: string };

interface ToolOptions {
  readonly person: McpPerson | undefined;
  readonly context: () => Promise<ContextResult>;
  readonly viewHtml: (() => Promise<string>) | undefined;
  /** Hears of a command that broke instead of refusing. */
  readonly logError: ((error: Error) => void) | undefined;
}

/** What each call runs with. */
type Calls = Pick<ToolOptions, "context" | "logError">;

/**
 * Offer the same fixed tools on both profiles. Each call's context holds the profile, which limits
 * what the run tools reach.
 */
export function registerTools(
  server: McpServer,
  { person, viewHtml, ...calls }: ToolOptions,
): void {
  const run: Run = async (name, input) => runAs(calls, name, input);
  registerCommandTools(server, run, viewHtml);
  registerRunTool(server, calls, "read");
  if (seesChanges(person)) {
    registerRunTool(server, calls, "write");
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
      inputSchema: jsonSchema(input),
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
  "`import dipper`: dipper.query(cube_query) returns every row as a list of dicts, and fails past 200,000 rows, or 10,000 from its sql, unless you set a limit, dipper.call(command, input) runs any other command and returns its result, print() and dipper.answer(text, table=rows_or_dataframe) return what you need, and pandas, NumPy, SciPy, scikit-learn and DuckDB are installed. Pass show=True to dipper.query for numbers you'll quote: those rows come back unchanged under shown, and stay governed. Anything a script calculates isn't a governed metric: say how you worked it out. One script has 100 calls and 60 seconds, not counting up to 60 more while commands it calls wait their turn. If it says code runs aren't set up, run the commands one at a time.";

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
    "For apps: app.create makes one of any kind: dashboard, slides, notebook, spreadsheet or custom. app.edit edits dashboards and slide decks: use app.workbook.edit for spreadsheets and app.custom.edit for custom apps. Pass app.edit the draft version that app.get, draft.get, or the last edit returned, or 0 when no draft is open. draft.publish publishes a draft of any app kind. A slide deck has no draft: app.create and app.edit save it at once for everyone who can open it, with no version and nothing to publish.",
    "Run a single read command, or a script that only reads, with run_read_command.",
  ].join(" "),
} as const;

/**
 * run_read_command and run_write_command: any command with an MCP adapter, by name, or a script
 * that calls several. The read tool runs only read commands and scripts that only read, so hosts
 * run it without asking. The write tool runs one write command, or a script that reads and edits
 * drafts. Which is which is decided at each call, since a local connection outlives a change of role.
 */
function registerRunTool(server: McpServer, calls: Calls, effects: "read" | "write"): void {
  server.registerTool(
    `run_${effects}_command`,
    {
      description: RUN_DESCRIPTIONS[effects],
      inputSchema: RUN_INPUT,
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
        return runAs(calls, SCRIPT_COMMAND[effects], { code });
      }
      return runAs(calls, command, input, effects);
    },
  );
}

/**
 * Wraps a JSON Schema 2020-12 object for the MCP SDK. The command checks its input when it runs,
 * with clearer messages than the SDK's, so the SDK passes the arguments through unchanged.
 */
export function jsonSchema(
  schema: Record<string, unknown>,
): StandardSchemaWithJSON<unknown, unknown> {
  return {
    "~standard": {
      version: 1,
      vendor: "dipper",
      validate: (value) => ({ value }),
      jsonSchema: { input: () => schema, output: () => schema },
    },
  };
}

/** Why a run tool won't run a command the connection offers through the other one. */
function wrongTool(
  name: string,
  { surface }: Context,
  expected: "read" | "write",
): string | undefined {
  const command = commandsOn(surface).find((each) => each.name === name);
  if (command === undefined || command.effects === expected) {
    return undefined;
  }
  return `${name} isn't a ${expected} command. Run it with run_${command.effects}_command.`;
}

/**
 * Runs the command, and logs and answers for one that broke instead of refusing. Thrown instead,
 * the SDK would answer with the bare message and nothing would log it.
 */
async function ranOrBroke(
  name: string,
  input: unknown,
  context: Context,
  logError: Calls["logError"],
): Promise<Envelope> {
  try {
    return await runCommand(name, input, context);
  } catch (error) {
    if (context.signal?.aborted === true) {
      throw error;
    }
    logError?.(error instanceof Error ? error : new Error("A command broke.", { cause: error }));
    return brokeReply(name, error, context.person);
  }
}

/**
 * Runs a command as the person. The command layer masks contact details for anyone without the
 * pii scope, since the result goes to a model, and refuses a change to a person whose sign-in only reads.
 * With `expected`, a command that does anything else is refused.
 */
async function runAs(
  { context, logError }: Calls,
  name: string,
  input: unknown,
  expected?: "read" | "write",
): Promise<CallToolResult> {
  const opened = await context();
  if ("error" in opened) {
    return toolResult(failure("forbidden", opened.error));
  }
  const wrong = expected === undefined ? undefined : wrongTool(name, opened.context, expected);
  if (wrong !== undefined) {
    return toolResult(failure("invalid_input", wrong));
  }
  const scripted: ScriptCall[] = [];
  const envelope = await ranOrBroke(
    name,
    input,
    {
      ...opened.context,
      onScriptCall: async (call) => {
        scripted.push(call);
        return Promise.resolve();
      },
    },
    logError,
  );
  const called = toolResult(replyForModel(name, envelope));
  const { webUrl, signal } = opened.context;
  const shoot = async (shot: object): Promise<Envelope> =>
    webUrl === undefined
      ? failure(
          "not_set_up",
          "Dipper's web server (DIPPER_WEB_URL) isn't configured on this connection.",
        )
      : runCommand("view.screenshot", shot, opened.context);
  const written = envelope.ok
    ? [...scripted, { command: name, input, result: envelope.result }]
    : [];
  const pictures = await draftPictures(written, shoot, signal);
  return pictures.reduce<CallToolResult>(appendPicture, called);
}
