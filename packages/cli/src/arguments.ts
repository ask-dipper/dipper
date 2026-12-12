// Shared with the stack launcher so it can hand off without loading the command registry.
import { parseArgs, type ParseArgsConfig } from "node:util";

export const REVIEW = "feedback-review";

const flags = {
  allowPositionals: true,
  options: {
    all: { type: "boolean" },
    as: { type: "string" },
    component: { type: "string" },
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

export type Arguments = ReturnType<typeof parseArgs<typeof flags>>;

export function parse(args: string[]): Arguments {
  return parseArgs({ ...flags, args });
}

/** Report parse errors and anonymous help before the local stack launcher reads its settings. */
export function needsStack(args: string[]): boolean {
  try {
    const parsed = parse(args);
    const {
      values,
      positionals: [name],
    } = parsed;
    if (values.version === true || (values.json === true && isSpecial(parsed))) {
      return false;
    }
    if (name === "help" || values.help === true) {
      return values.as !== undefined;
    }
    return name !== undefined;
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

export function isSpecial({ values, positionals: [name = ""] }: Arguments): boolean {
  return (
    values.help === true ||
    values.version === true ||
    name === "help" ||
    name === "validate" ||
    name === REVIEW
  );
}
