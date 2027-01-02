// Prints one command's help text from its RemoteCommand details, shared by local and hosted help
// so both show the same access rules, --wait, --out, examples, guidance, and compact schema.
import type { RemoteCommand } from "@dipper/core/browser";
import { kindsShown, opNames } from "./help-shape.ts";
import { commandLine } from "./usage.ts";

const EFFECT: Readonly<Record<string, string>> = {
  read: "Reads without changing workspace data.",
  write: "Writes when run from the CLI. See what it changes above.",
  external: "Acts outside the workspace.",
};

const WAIT =
  "It starts a run: with --wait, the CLI waits until the run ends, prints how it ended, and exits with an error unless it succeeded.";

const OUT =
  "With --out <path>, a file in the result, such as a CSV, PNG, PDF or screenshot, is written to that path, and its path, type and size are printed in its place. --out - writes the file itself to stdout.";

/** The commands whose help mentions --out, which works on any command whose result holds a file. */
const HOLDS_FILE = new Set(["export.app", "export.dataset", "view.screenshot", "warehouse.export"]);

function permissions({
  role,
  admin,
  support,
  orAdmin,
  orSupport,
  orWarehouse,
  orAppEdit,
}: RemoteCommand): string {
  return [
    `Minimum role: ${role}.`,
    admin === true ? "Admin account required." : undefined,
    support === true ? "Support account required." : undefined,
    orAdmin === true ? "Admins can also run it regardless of role." : undefined,
    orSupport === true ? "Support accounts can also run it regardless of role." : undefined,
    orWarehouse === true
      ? "People with the warehouse scope can also run it regardless of role."
      : undefined,
    orAppEdit === true ? "Anyone can also run it on an app shared with them to edit." : undefined,
  ]
    .filter((line) => line !== undefined)
    .join(" ");
}

function usageLines({ name, starts, example }: RemoteCommand, invocationPrefix: string): string[] {
  const invocation = `${invocationPrefix} ${name}`;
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
    notes.push(
      `Example: ${invocation} '{"app":"weekly-sales","format":"png"}' --out weekly-sales.png`,
    );
  } else if (example !== undefined) {
    notes.push(`Example: ${commandLine(invocation, example)}`);
  }
  return [`Usage: ${usage.join(" ")}`, ...notes];
}

export interface SelectedHelp {
  readonly op?: string;
  readonly type?: string;
  readonly field?: string;
}

/** Normalizes CLI --op / --component / --field options for command.describe and describeForHelp. */
export function helpSelectors({
  op,
  component,
  field,
}: {
  readonly op?: string | undefined;
  readonly component?: string | undefined;
  readonly field?: string | undefined;
}): SelectedHelp {
  return {
    ...(op === undefined ? {} : { op }),
    ...(component === undefined ? {} : { type: component, op: op ?? "component.add" }),
    ...(field === undefined ? {} : { field, op: op ?? "component.add" }),
  };
}

/** What was asked of a command's help. */
interface Asked {
  /** How the examples start, such as `dipper --as <email>`. */
  readonly prefix?: string;
  readonly selected?: SelectedHelp;
  /** True with --all: every component kind's whole schema, where help names the kinds. */
  readonly all?: boolean;
}

const ADDS = "component.add";
const UPDATES = "component.update";

/** The line with this text where it applies. */
const when = (applies: boolean, line: string): string[] => (applies ? [line] : []);

/** The lines that say how to read less, or more, of a command that takes a list of ops. */
function furtherHelp(
  { name, input }: RemoteCommand,
  { op, type, field }: SelectedHelp,
  kinds: readonly string[],
): string[] {
  const help = `dipper help ${name}`;
  const component = `${help}${op === UPDATES ? ` --op ${UPDATES}` : ""} --component`;
  if (type !== undefined) {
    return when(
      field === undefined,
      `One field's whole schema: ${component} ${type} --field <field>`,
    );
  }
  const ops = opNames(input);
  return [
    ...when(op === undefined && ops.length > 0, `One op's fields: ${help} --op <op>`),
    ...when(kinds.length > 0, `Component kinds: ${kinds.join(", ")}`),
    ...when(
      ops.includes(ADDS) || op === UPDATES,
      `One component kind's fields: ${component} <kind>`,
    ),
    ...when(kinds.length > 0, `Every kind's whole schema: ${help} --op ${ADDS} --all`),
  ];
}

/** The input or component fields it asked for, with the lines on how to read less or more. */
function schemaLines(command: RemoteCommand, selected: SelectedHelp, all: boolean): string[] {
  const { input, component } = command;
  const short = all ? undefined : kindsShown(input);
  const further = furtherHelp(command, selected, short?.kinds ?? []);
  return [
    ...(further.length === 0 ? [] : [...further, ""]),
    component === undefined ? "Input schema:" : "Settings:",
    JSON.stringify(component ?? short?.input ?? input, null, 2),
  ];
}

/** Formats one command's details for CLI help, whether loaded locally or from a hosted Dipper. */
export function formatCommandHelp(
  command: RemoteCommand,
  { prefix = "dipper", selected = {}, all = false }: Asked = {},
): string {
  const { name, summary, description, guidance, effects, role } = command;
  return [
    `${name}  (${effects}, ${role})`,
    ...(summary === undefined ? [] : [summary, ""]),
    description,
    ...(guidance === undefined ? [] : ["", guidance]),
    "",
    `Effect: ${EFFECT[effects] ?? effects}`,
    `Access: ${permissions(command)}`,
    "",
    ...usageLines(command, prefix),
    "",
    ...schemaLines(command, selected, all),
  ].join("\n");
}

/** What is wrong with --all beside a command, which prints an op whole and nothing else. */
export function allProblem({
  op,
  component,
  field,
}: Parameters<typeof helpSelectors>[0]): string | undefined {
  return op === undefined || component !== undefined || field !== undefined
    ? "Use --all on its own, or with a command and --op to print that op whole."
    : undefined;
}
