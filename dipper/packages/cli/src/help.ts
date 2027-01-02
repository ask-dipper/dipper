import {
  COMMAND_GROUPS,
  CommandError,
  commandGroup,
  commandSummary,
  commandsOn,
  describeForHelp,
  type HelpTopic,
  type Command,
} from "@dipper/core";
import { formatCommandHelp, helpSelectors } from "./format-help.ts";
import { ASK, USAGE } from "./usage.ts";
import { HOST_HELP } from "./host.ts";

export interface HelpOptions {
  readonly op?: string | undefined;
  readonly component?: string | undefined;
  readonly field?: string | undefined;
}

const VALIDATE = "validate: Check a workspace repo's files.";

const MCP =
  "mcp: Serve Dipper's MCP tools over stdio to an agent on this machine, such as Claude Code or Cursor, as one person. The developer profile adds the data stack, modeling, automation, and access commands; --profile analyst offers what Claude and ChatGPT get, and --read-only changes nothing. Without --as it connects the agent to the Dipper you signed in to with dipper login.";

const REVIEW =
  "feedback-review: Print chat ratings and comments from the stack's database. Covers 30 days unless --days is given.";

const HOST =
  "host: Run this machine's operator scripts, such as restarting a client or backing up its stack. dipper host lists them.";

/** The operator commands, which aren't in the registry. */
const LOCAL = new Map<string | undefined, string>([
  ["ask", ASK],
  ["feedback-review", REVIEW],
  ["validate", VALIDATE],
  ["host", HOST_HELP],
]);

const TOPICS = [
  [
    "query",
    "Query and analyze data",
    'Find a revenue measure with discover \'{"text":"revenue"}\', then run query.run.',
  ],
  [
    "apps",
    "Build and publish apps",
    "Edit with app.edit, review with draft.get, then publish with draft.publish. Slide decks save at once.",
  ],
  ["model", "Manage metrics and skills", "Find definitions with metric.list."],
  ["connect", "Connect and load data", "Start with source.list or load.list."],
  ["monitor", "Monitor runs and freshness", "See why a load is waiting with run.list or run.get."],
  ["access", "Manage access and usage", "Start with access.list or usage.status."],
  ["guide", "Find instructions", "Find a task with docs.search and read its steps with docs.get."],
] satisfies [HelpTopic, string, string][];

function namespacesOf(topic: HelpTopic): string[] {
  return COMMAND_GROUPS.filter(({ helpTopic }) => helpTopic === topic).map(({ group }) => group);
}

function index(): string {
  const groups = TOPICS.map(
    ([id, title, start]) => `  ${title}: ${start}\n    ${namespacesOf(id).join(", ")}`,
  );
  return `${USAGE}\n\nTopics (use dipper help <namespace> to browse):\n${groups.join("\n")}\n\n${ASK}\n\n${VALIDATE}\n\n${MCP}\n\n${REVIEW}\n\n${HOST}`;
}

function heading({ name, effects, role }: Command): string {
  return `${name}  (${effects}, ${role})`;
}

function commandHelp(
  all: readonly Command[],
  command: Command,
  options: HelpOptions = {},
  whole = false,
): { text: string } | { error: string } {
  try {
    const selected = helpSelectors(options);
    const details = describeForHelp(all, command, selected);
    const asked = { prefix: "dipper --as <email>", selected, all: whole };
    return { text: formatCommandHelp(details, asked) };
  } catch (error) {
    if (error instanceof CommandError) {
      return { error: error.message };
    }
    throw error;
  }
}

/** A prefix, one missing/extra/wrong character, or an adjacent swap. */
function similar(name: string, target: string): boolean {
  if (name.startsWith(target)) {
    return true;
  }
  let at = 0;
  while (target[at] === name[at]) {
    at += 1;
  }
  const tail = target.slice(at);
  const other = name.slice(at);
  return (
    tail.slice(1) === other ||
    tail === other.slice(1) ||
    tail.slice(1) === other.slice(1) ||
    (other.length >= 2 && tail === other.charAt(1) + other.charAt(0) + other.slice(2))
  );
}

function scopedIndex(catalog: readonly Command[]): string {
  const allowed = new Set(catalog.map(({ name }) => commandGroup(name)));
  const topics = TOPICS.flatMap(([id, title]) => {
    const groups = namespacesOf(id).filter((group) => allowed.has(group));
    return groups.length === 0 ? [] : [`  ${title}: ${groups.join(", ")}`];
  });
  return `Topics for this person (use dipper help --as <email> <namespace>):\n${topics.join("\n")}`;
}

function hasSelector(options: HelpOptions = {}): boolean {
  return (options.op ?? options.component ?? options.field) !== undefined;
}

function localHelp(
  target: string | undefined,
  text: string,
  scoped: readonly Command[] | undefined,
  options: HelpOptions | undefined,
): { text: string } | { error: string } {
  if (hasSelector(options)) {
    return { error: `${target ?? ""} takes no --op, --component, or --field.` };
  }
  return scoped === undefined
    ? { text }
    : { error: "Help for ask, validate, host, and feedback-review does not take --as." };
}

export function help(
  target?: string,
  all = false,
  scoped?: readonly Command[],
  options?: HelpOptions,
): { text: string } | { error: string } {
  if (target === undefined && hasSelector(options)) {
    return { error: "Name a command with --op, --component, or --field." };
  }
  if (target === undefined && !all) {
    return { text: scoped === undefined ? index() : scopedIndex(scoped) };
  }
  const local = LOCAL.get(target);
  if (local !== undefined) {
    return localHelp(target, local, scoped, options);
  }
  return workspaceHelp(
    target,
    all,
    scoped ?? commandsOn({ name: "cli", via: "process", scope: "write" }),
    options,
  );
}

function workspaceHelp(
  target: string | undefined,
  all: boolean,
  catalog: readonly Command[],
  options?: HelpOptions,
): { text: string } | { error: string } {
  const command = catalog.find(({ name }) => name === target);
  if (command !== undefined) {
    return commandHelp(catalog, command, options, all);
  }
  if (hasSelector(options)) {
    return { error: "Name a command with --op, --component, or --field." };
  }
  const matching = catalog.filter(({ name }) => all || commandGroup(name) === target);
  if (matching.length > 0) {
    return {
      text: matching.map((each) => `  ${heading(each)}\n    ${commandSummary(each)}`).join("\n"),
    };
  }
  const found = catalog.filter(({ name }) => similar(name, target ?? "")).slice(0, 3);
  const suggestions =
    found.length > 0
      ? ` Did you mean ${found.map(({ name }) => name).join(", ")}?`
      : " Run dipper --help to browse.";
  return { error: `There is no CLI command or namespace named ${target ?? ""}.${suggestions}` };
}
