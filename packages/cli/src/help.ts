import {
  COMMAND_GROUPS,
  commandGroup,
  commandSummary,
  commandsOn,
  describeCommand,
  type CliTaskId,
  type Command,
} from "@dipper/core";

export const USAGE = `Usage:
  dipper --as <email> <command> [<JSON> | --input-file <path|->] [--json] [--wait]
  dipper help [--as <email>] [<namespace> | <command> | --all]
  dipper <command> --help
  dipper validate
  dipper feedback-review [--days <days>]
  dipper --version`;

const VALIDATE = "validate: Check a workspace repo's files.";

const REVIEW =
  "feedback-review: Print chat ratings and questions left unanswered from the stack's database. Covers 30 days unless --days is given.";

const TASKS = [
  ["query", "Query and analyze data", "Find a revenue measure with discover, then run query.run."],
  [
    "apps",
    "Build and publish apps",
    "Edit with app.edit, review with app.draft.get, then publish with app.publish.",
  ],
  ["model", "Manage metrics and workspace context", "Find definitions with metric.list."],
  ["connect", "Connect and load data", "Start with source.list or load.list."],
  ["monitor", "Monitor runs and freshness", "See why a load is waiting with run.list or run.get."],
  ["access", "Manage access and usage", "Start with access.list or usage.status."],
  ["guide", "Find instructions", "Read a walkthrough with guide.get."],
] satisfies [CliTaskId, string, string][];

function namespacesOf(task: CliTaskId): string[] {
  return COMMAND_GROUPS.filter(({ cliTask }) => cliTask === task).map(({ group }) => group);
}

function index(): string {
  const groups = TASKS.map(
    ([id, title, start]) => `  ${title}: ${start}\n    ${namespacesOf(id).join(", ")}`,
  );
  return `${USAGE}\n\nTasks (use dipper help <namespace> to browse):\n${groups.join("\n")}\n\n${VALIDATE}\n\n${REVIEW}`;
}

function heading({ name, effects, role }: Command): string {
  return `${name}  (${effects}, ${role})`;
}

function permissions({ role, admin, support, orAdmin, orSupport }: Command): string {
  return [
    `Minimum role: ${role}.`,
    admin === true ? "Admin account required." : undefined,
    support === true ? "Support account required." : undefined,
    orAdmin === true ? "Admins can also run it regardless of role." : undefined,
    orSupport === true ? "Support accounts can also run it regardless of role." : undefined,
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

const waits = ({ starts }: Command): string => (starts === "run" ? " [--wait]" : "");

function details(command: Command): string {
  const { name, description, input } = describeCommand(command);
  const invocation = `dipper --as <email> ${name}`;
  const json =
    command.example === undefined
      ? undefined
      : JSON.stringify(command.example).replaceAll("'", "'\\''");
  return [
    heading(command),
    ...(command.summary === undefined ? [] : [command.summary, ""]),
    description,
    "",
    `Effect: ${effect(command)}`,
    `Access: ${permissions(command)}`,
    "",
    `Usage: ${invocation} [<JSON> | --input-file <path|->] [--json]${waits(command)}`,
    ...(command.starts === "run" ? [WAIT] : []),
    ...(json === undefined ? [] : [`Example: ${invocation} '${json}'`]),
    "",
    "Input schema:",
    JSON.stringify(input, null, 2),
  ].join("\n");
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
  const tasks = TASKS.flatMap(([id, title]) => {
    const groups = namespacesOf(id).filter((group) => allowed.has(group));
    return groups.length === 0 ? [] : [`  ${title}: ${groups.join(", ")}`];
  });
  return `Tasks for this person (use dipper help --as <email> <namespace>):\n${tasks.join("\n")}`;
}

export function help(
  target?: string,
  all = false,
  scoped?: readonly Command[],
): { text: string } | { error: string } {
  if (target === undefined && !all) {
    return { text: scoped === undefined ? index() : scopedIndex(scoped) };
  }
  const local = localHelp(target);
  if (local !== undefined) {
    return scoped === undefined
      ? { text: local }
      : { error: "validate and feedback-review do not take --as." };
  }
  return workspaceHelp(target, all, scoped ?? commandsOn({ name: "cli" }));
}

function localHelp(target: string | undefined): string | undefined {
  switch (target) {
    case "feedback-review":
      return REVIEW;
    case "validate":
      return VALIDATE;
    case undefined:
    default:
      return undefined;
  }
}

function workspaceHelp(
  target: string | undefined,
  all: boolean,
  catalog: readonly Command[],
): { text: string } | { error: string } {
  const command = catalog.find(({ name }) => name === target);
  if (command !== undefined) {
    return { text: details(command) };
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
