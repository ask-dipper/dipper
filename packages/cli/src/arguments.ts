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
    conversation: { type: "string" },
    dataset: { type: "string" },
    days: { type: "string" },
    help: { type: "boolean", short: "h" },
    input: { type: "string" },
    "input-file": { type: "string" },
    json: { type: "boolean" },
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

export interface Arguments extends Parsed {
  readonly action: "version" | "help" | "mcp" | "ask" | "workspace" | "validate" | typeof REVIEW;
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
  return "workspace";
}

export function parse(args: string[]): Arguments {
  const parsed = parseArgs({ ...flags, args });
  const action = args.length === 0 ? "help" : actionOf(parsed);
  // MCP rejects --json itself on stderr. A CLI error envelope would corrupt its JSON-RPC stream.
  const takesJson = action === "workspace" || action === "ask" || action === "mcp";
  const unsupportedJsonFlag = parsed.values.json === true && !takesJson;
  return { ...parsed, action, unsupportedJsonFlag };
}

/** Report parse errors and anonymous help before the local stack launcher reads its settings. */
export function needsStack(args: string[]): boolean {
  try {
    const { action, unsupportedJsonFlag, values, positionals } = parse(args);
    if (action === "version" || unsupportedJsonFlag) {
      return false;
    }
    if (action === "help") {
      return values.as !== undefined;
    }
    return positionals.length > 0;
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
