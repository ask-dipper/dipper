// Prints one command's help text from its RemoteCommand details, shared by local and hosted help
// so both show the same access rules, --wait, --out, examples, guidance, and compact schema.
import type { RemoteCommand } from "@dipper/core/browser";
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

/** Formats one command's details for CLI help, whether loaded locally or from a hosted Dipper. */
export function formatCommandHelp(command: RemoteCommand, invocationPrefix = "dipper"): string {
  const { name, summary, description, guidance, effects, role, input, component } = command;
  const detail = component ?? input;
  return [
    `${name}  (${effects}, ${role})`,
    ...(summary === undefined ? [] : [summary, ""]),
    description,
    ...(guidance === undefined ? [] : ["", guidance]),
    "",
    `Effect: ${EFFECT[effects] ?? effects}`,
    `Access: ${permissions(command)}`,
    "",
    ...usageLines(command, invocationPrefix),
    "",
    component === undefined ? "Input schema:" : "Settings:",
    JSON.stringify(detail, null, 2),
  ].join("\n");
}
