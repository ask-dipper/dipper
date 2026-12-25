// What is wrong with a call to a saved function, read from its signature before any query runs
// (concept/functions.md#a-run). Only names are checked. Python checks every value.
import { listed } from "../listed.ts";
import { codeOf, describeSource, PIECE } from "./source.ts";

/** Signatures whose names or defaults the text alone doesn't settle, so Python decides. */
const UNUSUAL = /\blambda\b|\bField\b|\/\s*(?:,|$)/;

/** A run that something else wraps or replaces. */
const REPLACED = [
  /^@/m,
  /^[ \t]*run\s*[:=]/m,
  /^[ \t]*async def run\b|^[ \t]+def run\b/m,
  /^def run\b[^]*^def run\b/m,
  /^[ \t]*(?:from|import)\b.*(?:\brun\b|\*)/m,
];

const TABLE = /^(?:pd\.|pandas\.)?DataFrame$/;

interface Argument {
  readonly name: string;
  readonly table: boolean;
  readonly required: boolean;
}

/** The arguments' text, split at the commas between them. */
function split(inside: string): string[] {
  const parts = [""];
  let depth = 0;
  for (const [piece] of inside.matchAll(PIECE)) {
    depth += Number("([{".includes(piece)) - Number(")]}".includes(piece));
    if (piece === "," && depth === 0) {
      parts.push("");
    } else {
      parts.push(`${parts.pop() ?? ""}${piece}`);
    }
  }
  return parts.map((part) => part.trim()).filter((part) => part !== "");
}

/** One argument, such as value: str, or no name when it can't be read. */
function argumentOf(part: string): Argument {
  const [, name = "", type = "", rest = ""] =
    /^(\w+)\s*(?::\s*([^=]*[^=\s]))?\s*(=[^]*)?$/.exec(part) ?? [];
  return { name, table: TABLE.test(type), required: rest === "" };
}

/** The signature and its arguments, or undefined when only Python can say what run takes. */
function readable(source: string) {
  const found = describeSource(source);
  if ("problems" in found) {
    return undefined;
  }
  const inside = found.signature.slice("run(".length, -1);
  const code = codeOf(source);
  if (UNUSUAL.test(inside) || REPLACED.some((pattern) => pattern.test(code))) {
    return undefined;
  }
  const parts = split(inside);
  const named = parts.filter((part) => !part.startsWith("*")).map(argumentOf);
  return named.some(({ name }) => name === "")
    ? undefined
    : {
        signature: found.signature,
        named,
        anyName: parts.some((part) => part.startsWith("**")),
      };
}

/** What the call got wrong, or undefined when nothing is or only Python can say. */
export function wrongCall(source: string, tables: object, params: object): string | undefined {
  const run = readable(source);
  if (run === undefined) {
    return undefined;
  }
  const names = new Set(run.named.map(({ name }) => name));
  const given = [...Object.keys(tables), ...Object.keys(params)];
  const missing = run.named.filter(({ name, required }) => required && !given.includes(name));
  const unknown = run.anyName ? [] : given.filter((name) => !names.has(name));
  const typed = run.named.filter(({ name, table }) => table && Object.hasOwn(params, name));
  const wrong = [
    ...(missing.length === 0 ? [] : [`It needs ${listed(missing.map(({ name }) => name))}.`]),
    ...(unknown.length === 0 ? [] : [`It takes no ${listed(unknown)}.`]),
    ...typed.map(({ name }) => `${name} is a table, so give its query in tables.`),
  ];
  return wrong.length === 0 ? undefined : `${wrong.join(" ")} It is ${run.signature}.`;
}
