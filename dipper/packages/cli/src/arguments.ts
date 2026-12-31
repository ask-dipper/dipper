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
    days: { type: "string" },
    field: { type: "string" },
    help: { type: "boolean", short: "h" },
    host: { type: "string" },
    "input-file": { type: "string" },
    json: { type: "boolean" },
    local: { type: "boolean" },
    name: { type: "string" },
    op: { type: "string" },
    out: { type: "string" },
    profile: { type: "string" },
    "read-only": { type: "boolean" },
    version: { type: "boolean" },
    wait: { type: "boolean" },
  },
} satisfies ParseArgsConfig;

type Parsed = ReturnType<typeof parseArgs<typeof flags>>;
export type OptionName = keyof typeof flags.options;

const OPTION_KEYS: Readonly<Record<OptionName, true>> = {
  all: true,
  as: true,
  attach: true,
  component: true,
  confirm: true,
  conversation: true,
  days: true,
  field: true,
  help: true,
  host: true,
  "input-file": true,
  json: true,
  local: true,
  name: true,
  op: true,
  out: true,
  profile: true,
  "read-only": true,
  version: true,
  wait: true,
};

/** Every option the CLI parses, so tests can verify each one against every kind of call. */
export const ALL_OPTIONS: readonly OptionName[] = [
  "all",
  "as",
  "attach",
  "component",
  "confirm",
  "conversation",
  "days",
  "field",
  "help",
  "host",
  "input-file",
  "json",
  "local",
  "name",
  "op",
  "out",
  "profile",
  "read-only",
  "version",
  "wait",
];

// Keep ALL_OPTIONS exhaustive with flags.options.
const _checkAllOptions: readonly (keyof typeof OPTION_KEYS)[] = ALL_OPTIONS;
void _checkAllOptions;

/** The subcommands about the hosted Dippers the CLI is signed in to. */
const HOST_ACTIONS = ["login", "logout", "hosts", "status"] as const;
export type HostAction = (typeof HOST_ACTIONS)[number];

export type Action =
  "version" | "help" | "mcp" | "ask" | "workspace" | "validate" | typeof REVIEW | HostAction;

export interface Arguments extends Parsed {
  readonly action: Action;
}

/** Which options each kind of call accepts. Any option outside its set is refused before sending. */
export const ACTION_OPTIONS: Readonly<Record<Action, ReadonlySet<OptionName>>> = {
  version: new Set(["version"]),
  help: new Set(["help", "all", "as", "host", "local", "op", "component", "field"]),
  workspace: new Set(["as", "host", "local", "json", "input-file", "wait", "out", "confirm"]),
  ask: new Set(["as", "host", "local", "json", "conversation", "attach"]),
  mcp: new Set(["as", "host", "local", "profile", "read-only"]),
  validate: new Set([]),
  [REVIEW]: new Set(["days"]),
  login: new Set(["json", "name", "read-only"]),
  logout: new Set(["json", "host"]),
  hosts: new Set(["json"]),
  status: new Set(["json", "host"]),
};

/** Both the stack launcher and the CLI must give version and help precedence over a command. */
function actionOf({ values, positionals: [name] }: Parsed): Action {
  if (values.version === true) {
    return "version";
  }
  if (values.help === true || name === "help") {
    return "help";
  }
  if (name === REVIEW || name === "validate" || name === "mcp" || name === "ask") {
    return name;
  }
  return HOST_ACTIONS.find((action) => action === name) ?? "workspace";
}

function callName({ action, positionals }: Arguments): string {
  if (action === "version") {
    return "--version";
  }
  if (action === "workspace") {
    return positionals[0] ?? "a command";
  }
  return action;
}

/** An error message when an option doesn't belong to this kind of call, or undefined. */
export function unsupportedOption(args: Arguments): string | undefined {
  const allowed = ACTION_OPTIONS[args.action];
  for (const option of ALL_OPTIONS) {
    const value = args.values[option];
    if (value === undefined || value === false || allowed.has(option)) {
      continue;
    }
    return `${callName(args)} doesn't take --${option}.`;
  }
  return undefined;
}

const LOCAL_ACTIONS = new Set<Action>(["validate", REVIEW]);

/** context.search also accepts the argv of grep. Once grep starts, even a pattern like
 * --host belongs to it. Keep the normal JSON and --input-file forms for typed filters. */
function withGrep(args: string[]): string[] {
  const { tokens } = parseArgs({ ...flags, args, strict: false, tokens: true });
  const command = tokens.find((token) => token.kind === "positional");
  if (command?.value !== "context.search") {
    return args;
  }
  for (const token of tokens) {
    if (token.index <= command.index) {
      continue;
    }
    if (
      token.kind === "option" &&
      token.rawName.startsWith("--") &&
      Object.hasOwn(flags.options, token.name)
    ) {
      continue;
    }
    if (token.kind === "positional" && token.value.trimStart().startsWith("{")) {
      return args;
    }
    const grep = args.slice(token.index);
    return [...args.slice(0, token.index), JSON.stringify({ grep })];
  }
  return args;
}

export function parse(args: string[]): Arguments {
  const parsed = parseArgs({
    ...flags,
    args: args.includes("context.search") ? withGrep(args) : args,
  });
  const action = args.length === 0 ? "help" : actionOf(parsed);
  return { ...parsed, action };
}

/** Report parse errors and anonymous help before the local stack launcher reads its settings. */
export function needsStack(args: string[]): boolean {
  // Each host script reads the settings it needs itself.
  if (args[0] === "host") {
    return false;
  }
  try {
    const parsed = parse(args);
    const { action, values, positionals } = parsed;
    if (action === "version" || unsupportedOption(parsed) !== undefined) {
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
