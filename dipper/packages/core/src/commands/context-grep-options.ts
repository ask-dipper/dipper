// The caller gets grep's argument list, not a shell or a file browser. Parse even bundled
// switches here, then construct a fresh list containing only match options and -e patterns.
import { parseArgs } from "node:util";
import { invalidInput } from "../errors.ts";

const OPTIONS = {
  "basic-regexp": { type: "boolean", short: "G" },
  "extended-regexp": { type: "boolean", short: "E" },
  "fixed-strings": { type: "boolean", short: "F" },
  "ignore-case": { type: "boolean", short: "i" },
  "word-regexp": { type: "boolean", short: "w" },
  "line-regexp": { type: "boolean", short: "x" },
  "invert-match": { type: "boolean", short: "v" },
  "only-matching": { type: "boolean", short: "o" },
  "line-number": { type: "boolean", short: "n" },
  "with-filename": { type: "boolean", short: "H" },
  "no-filename": { type: "boolean", short: "h" },
  "files-with-matches": { type: "boolean", short: "l" },
  "files-without-match": { type: "boolean", short: "L" },
  count: { type: "boolean", short: "c" },
  recursive: { type: "boolean", short: "r" },
  "dereference-recursive": { type: "boolean", short: "R" },
  regexp: { type: "string", short: "e", multiple: true },
  "max-count": { type: "string", short: "m" },
  "before-context": { type: "string", short: "B" },
  "after-context": { type: "string", short: "A" },
  context: { type: "string", short: "C" },
} as const;

export interface Grep {
  readonly args: string[];
  readonly numbers: boolean;
  readonly names: boolean;
  readonly output: "lines" | "matches" | "count" | "files" | "missing";
  readonly max: number;
  readonly before: number;
  readonly after: number;
}

function numberOf(text: string | boolean | undefined, fallback: number): number {
  if (text === undefined) {
    return fallback;
  }
  if (typeof text !== "string" || !/^\d+$/u.test(text) || !Number.isSafeInteger(Number(text))) {
    throw invalidInput("Use a non-negative integer with grep -A, -B, -C or -m.");
  }
  return Number(text);
}

function optionsOf(args: string[]) {
  const parsed = parseArgs({
    args,
    options: OPTIONS,
    strict: false,
    allowPositionals: true,
    tokens: true,
  });
  for (const token of parsed.tokens) {
    if (token.kind !== "option") {
      continue;
    }
    const spec = Object.entries(OPTIONS).find(([name]) => name === token.name)?.[1];
    if (!spec || (spec.type === "boolean") !== (token.value === undefined)) {
      throw invalidInput(
        "Unknown grep option or missing value. Use matching and output flags only. No files, -f or shell commands.",
      );
    }
  }
  return parsed;
}

function outputOf({ values }: ReturnType<typeof optionsOf>): Grep["output"] {
  if (values["files-with-matches"] === true) {
    return "files";
  }
  if (values["files-without-match"] === true) {
    return "missing";
  }
  if (values.count === true) {
    return "count";
  }
  return values["only-matching"] === true ? "matches" : "lines";
}

function patternsOf({ values, positionals }: ReturnType<typeof optionsOf>): string[] {
  const [first, ...others] = positionals;
  const patterns = values.regexp ?? (first === undefined ? [] : [first]);
  if (!patterns.every((p) => typeof p === "string") || patterns.length === 0) {
    throw invalidInput('Give grep a pattern, e.g. {"grep":["-inE","launch|drop"]}.');
  }
  const paths = values.regexp ? positionals : others;
  if (paths.length > 1 || paths.some((path) => path !== "." && path !== "-")) {
    throw invalidInput(
      "Searches cover the company documents you can read. Omit file paths. For several patterns use -e before each.",
    );
  }
  return patterns;
}

export function grepOptions(argv: string[]): Grep {
  const text = argv.join("");
  if (text.includes("\0") || text.length > 4096) {
    throw invalidInput("Keep grep arguments within 4096 characters, without NUL.");
  }
  const parsed = optionsOf(argv);
  const { values } = parsed;
  const modes = [values["fixed-strings"], values["extended-regexp"], values["basic-regexp"]];
  if (modes.filter(Boolean).length > 1) {
    throw invalidInput("Choose one grep mode: -G, -E or -F.");
  }
  const output = outputOf(parsed);
  const args = matchArgs(values, output);
  for (const pattern of patternsOf(parsed)) {
    args.push("-e", pattern);
  }
  const around = numberOf(values.context, 0);
  return {
    args,
    output,
    numbers: values["line-number"] === true,
    names: values["with-filename"] === true && values["no-filename"] !== true,
    max: numberOf(values["max-count"], Infinity),
    before: numberOf(values["before-context"], around),
    after: numberOf(values["after-context"], around),
  };
}

function matchArgs(values: ReturnType<typeof optionsOf>["values"], output: Grep["output"]) {
  const args = ["-an"];
  for (const name of [
    "fixed-strings",
    "extended-regexp",
    "ignore-case",
    "word-regexp",
    "line-regexp",
    "invert-match",
  ] as const) {
    if (values[name] === true) {
      args.push(`-${OPTIONS[name].short}`);
    }
  }
  if (output === "matches") {
    args.push("-o");
  }
  return args;
}
