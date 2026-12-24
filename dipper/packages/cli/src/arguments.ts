// Shared with the stack launcher so it can hand off without loading the command registry.
import { parseArgs, type ParseArgsConfig } from "node:util";

export const REVIEW = "feedback-review";

const flags = {
  allowPositionals: true,
  options: {
    all: { type: "boolean" },
    as: { type: "string" },
    attach: { type: "string", multiple: true },
    component: { type: "string" },
    confirm: { type: "boolean" },
    conversation: { type: "string" },
    dataset: { type: "string" },
    days: { type: "string" },
    help: { type: "boolean", short: "h" },
    host: { type: "string" },
    input: { type: "string" },
    "input-file": { type: "string" },
    json: { type: "boolean" },
    local: { type: "boolean" },
    name: { type: "string" },
    op: { type: "string" },
    out: { type: "string" },
    profile: { type: "string" },
    "read-only": { type: "boolean" },
    schema: { type: "boolean" },
    version: { type: "boolean" },
    wait: { type: "boolean" },
  },
} satisfies ParseArgsConfig;

type Parsed = ReturnType<typeof parseArgs<typeof flags>>;

/** The subcommands about the hosted Dippers the CLI is signed in to. */
const HOST_ACTIONS = ["login", "logout", "hosts", "status"] as const;
export type HostAction = (typeof HOST_ACTIONS)[number];

export const isHostAction = (name: string | undefined): name is HostAction =>
  HOST_ACTIONS.some((action) => action === name);

export interface Arguments extends Parsed {
  readonly action:
    "version" | "help" | "mcp" | "ask" | "workspace" | "validate" | typeof REVIEW | HostAction;
  readonly unsupportedJsonFlag: boolean;
}

/** Both the stack launcher and the CLI must give version and help precedence over a command. */
function actionOf({ values, positionals: [name] }: Parsed): Arguments["action"] {
  if (values.version === true) {
    return "version";
  }
  if (values.help === true || name === "help") {
    return "help";
  }
  if (name === REVIEW || name === "validate" || name === "mcp" || name === "ask") {
    return name;
  }
  return isHostAction(name) ? name : "workspace";
}

/** The actions that print text. */
const WITHOUT_JSON = new Set<Arguments["action"]>(["version", "help", "validate", REVIEW]);

const LOCAL_ACTIONS = new Set<Arguments["action"]>(["validate", REVIEW]);

export function parse(args: string[]): Arguments {
  const parsed = parseArgs({ ...flags, args });
  const action = args.length === 0 ? "help" : actionOf(parsed);
  // MCP rejects --json itself on stderr. A CLI error envelope would corrupt its JSON-RPC stream.
  const unsupportedJsonFlag = parsed.values.json === true && WITHOUT_JSON.has(action);
  return { ...parsed, action, unsupportedJsonFlag };
}

/** Report parse errors and anonymous help before the local stack launcher reads its settings. */
export function needsStack(args: string[]): boolean {
  // Each host script reads the settings it needs itself.
  if (args[0] === "host") {
    return false;
  }
  try {
    const { action, unsupportedJsonFlag, values, positionals } = parse(args);
    if (action === "version" || unsupportedJsonFlag) {
      return false;
    }
    if (action === "help") {
      return values.as !== undefined;
    }
    // Without --as, the command goes to a Dipper the CLI is signed in to, whatever stack this
    // machine has.
    return (
      LOCAL_ACTIONS.has(action) ||
      (positionals.length > 0 && values.as !== undefined && values.host === undefined)
    );
  } catch (error) {
    if (error instanceof TypeError) {
      return false;
    }
    throw error;
  }
}

/** Whether --json is present, even if the arguments otherwise don't parse. */
export function wantsJson(args: string[]): boolean {
  const end = args.indexOf("--");
  return args.slice(0, end === -1 ? args.length : end).includes("--json");
}
