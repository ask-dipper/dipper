import {
  appEditHelp,
  COMMAND_GROUPS,
  commandGroup,
  commandSummary,
  commandsOn,
  describeCommand,
  type AppEditHelpQuery,
  type HelpTopic,
  type Command,
} from "@dipper/core";
import { ASK, commandLine, USAGE } from "./usage.ts";
import { HOST_HELP } from "./host.ts";

const VALIDATE = "validate: Check a workspace repo's files.";

const MCP =
  "mcp: Serve Dipper's MCP tools over stdio to an agent on this machine, such as Claude Code or Cursor, as one person. The developer profile adds the data stack, modeling, automation, and access commands; --profile analyst offers what Claude and ChatGPT get, and --read-only changes nothing. Without --as it connects the agent to the Dipper you signed in to with dipper login.";

const REVIEW =
  "feedback-review: Print chat ratings and questions left unanswered from the stack's database. Covers 30 days unless --days is given.";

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
    "Edit with app.edit, review with app.draft.get, then publish with app.publish.",
  ],
  ["model", "Manage metrics and workspace context", "Find definitions with metric.list."],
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

function permissions({ role, admin, support, orAdmin, orSupport, orWarehouse }: Command): string {
  return [
    `Minimum role: ${role}.`,
    admin === true ? "Admin account required." : undefined,
    support === true ? "Support account required." : undefined,
    orAdmin === true ? "Admins can also run it regardless of role." : undefined,
    orSupport === true ? "Support accounts can also run it regardless of role." : undefined,
    orWarehouse === true
      ? "People with the warehouse scope can also run it regardless of role."
      : undefined,
  ]
    .filter((line) => line !== undefined)
    .join(" ");
}

function effect({ effects }: Command): string {
  if (effects === "external") {
    return "Acts outside the workspace.";
  }
  if (effects === "read") {
    return "Reads without changing workspace data.";
  }
  return "Writes when run from the CLI. See what it changes above.";
}

const WAIT =
  "It starts a run: with --wait, the CLI waits until the run ends, prints how it ended, and exits with an error unless it succeeded.";

const OUT =
  "With --out <path>, a file in the result, such as a CSV, PNG, PDF or screenshot, is written to that path, and its path, type and size are printed in its place. --out - writes the file itself to stdout.";

/** The commands whose help mentions --out, which works on any command whose result holds a file. */
const HOLDS_FILE = new Set(["export.app", "export.dataset", "view.screenshot"]);

const EXPORT_OUT_EXAMPLE =
  'dipper --as <email> export.app \'{"app":"weekly-sales","format":"png"}\' --out weekly-sales.png';

function usageLines({ name, starts, example }: Command): string[] {
  const invocation = `dipper --as <email> ${name}`;
  const usage = [invocation, "[<JSON> | --input-file <path|->]", "[--json]"];
  const notes: string[] = [];
  if (starts === "run") {
    usage.push("[--wait]");
    notes.push(WAIT);
  }
  if (HOLDS_FILE.has(name)) {
    usage.push("[--out <path|->]");
    notes.push(OUT);
  }
  if (name === "export.app") {
    notes.push(`Example: ${EXPORT_OUT_EXAMPLE}`);
  } else if (example !== undefined) {
    notes.push(`Example: ${commandLine(invocation, example)}`);
  }
  return [`Usage: ${usage.join(" ")}`, ...notes];
}

function commandHelp(
  command: Command,
  editHelp?: AppEditHelpQuery,
): { text: string } | { error: string } {
  const { name, description, input } = describeCommand(command);
  const header = [
    heading(command),
    ...(command.summary === undefined ? [] : [command.summary, ""]),
    description,
    "",
    `Effect: ${effect(command)}`,
    `Access: ${permissions(command)}`,
    "",
    ...usageLines(command),
  ].join("\n");
  if (name === "app.edit") {
    return appEditHelp(header, input, editHelp);
  }
  return { text: [header, "", "Input schema:", JSON.stringify(input, null, 2)].join("\n") };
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

function hasEditSelector(query: AppEditHelpQuery = {}): boolean {
  return Object.values(query).some((value) => value !== undefined && value !== false);
}

export function help(
  target?: string,
  all = false,
  scoped?: readonly Command[],
  editHelp?: AppEditHelpQuery,
): { text: string } | { error: string } {
  if (hasEditSelector(editHelp) && target !== "app.edit") {
    return {
      error: "--op, --component, --dataset, --input, and --schema are only for app.edit help.",
    };
  }
  if (target === undefined && !all) {
    return { text: scoped === undefined ? index() : scopedIndex(scoped) };
  }
  const local = LOCAL.get(target);
  if (local !== undefined) {
    return scoped === undefined
      ? { text: local }
      : { error: "Help for ask, validate, host, and feedback-review does not take --as." };
  }
  return workspaceHelp(
    target,
    all,
    scoped ?? commandsOn({ name: "cli", via: "process", scope: "write" }),
    editHelp,
  );
}

function workspaceHelp(
  target: string | undefined,
  all: boolean,
  catalog: readonly Command[],
  editHelp?: AppEditHelpQuery,
): { text: string } | { error: string } {
  const command = catalog.find(({ name }) => name === target);
  if (command !== undefined) {
    return commandHelp(command, editHelp);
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
