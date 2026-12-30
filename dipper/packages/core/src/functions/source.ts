// What Dipper reads from a function's source without running it: what it says it does, how to call
// it, which functions it uses, and whether it reads through commands. Python itself checks the rest
// in the sandbox (dipper_data_core.sandbox.function_run).

/** What function.list says of a function. */
export interface Described {
  /** The docstring's first line. */
  readonly summary: string;
  readonly description: string;
  /** Such as run(data: pd.DataFrame, value: str). */
  readonly signature: string;
}

const DOCSTRING = /^(?:\s|#[^\n]*\n)*[rR]?("""|''')([\s\S]*?)\1/;
const RUN = /^def run\s*\(/gm;

/** An f-string's {field}, which holds code, and may hold a dict or another field. */
const FIELD = String.raw`\{(?!\{)(?:[^{}]|\{[^{}]*\})*\}`;

/** What an f-string holds beside plain characters. */
const IN_FORMATTED = String.raw`\{\{|${FIELD}|\\[^]`;

/** One piece of Python at a time: a whole string, a comment, a word, or a character. */
export const PIECE = new RegExp(
  [
    String.raw`(?:[ft]r?|r[ft])(?:("""|''')(?:${IN_FORMATTED}|[^\\{])*?\1|"(?:${IN_FORMATTED}|[^"\\{\n])*"|'(?:${IN_FORMATTED}|[^'\\{\n])*')`,
    String.raw`(?:br?|rb?|u)?(?:("""|''')(?:\\[^]|[^\\])*?\2|"(?:\\[^]|[^"\\\n])*"|'(?:\\[^]|[^'\\\n])*')`,
    String.raw`#[^\n]*`,
    String.raw`\w+`,
    "[^]",
  ].join("|"),
  "gi",
);

/** An f-string's text and its fields, one at a time. */
const FORMATTED_PART = new RegExp(String.raw`(?:\{\{|[^{])+|${FIELD}|\{`, "g");

/**
 * The source with its strings and comments changed, and its code as it was: in code,
 * `orders.count()` calls a method of a variable, and only text can name the metric orders.count.
 */
export function changeText(source: string, change: (text: string) => string): string {
  return source.replaceAll(PIECE, (piece) => {
    if (/^(?:[ft]r?|r[ft])["']/i.test(piece)) {
      return piece.replaceAll(FORMATTED_PART, (part) =>
        /^\{(?!\{)/.test(part) ? changeText(part, change) : change(part),
      );
    }
    return /^(?:#|[bru]{0,2}["'])/i.test(piece) ? change(piece) : piece;
  });
}

/** Whether any of the source's strings or comments matches. */
export function textMatches(source: string, matches: (text: string) => boolean): boolean {
  let found = false;
  changeText(source, (text) => {
    found ||= matches(text);
    return text;
  });
  return found;
}

/** The source with the characters of its strings and comments blanked, each piece where it was. */
export const codeOf = (source: string): string =>
  changeText(source, (text) => " ".repeat(text.length));

/** What is inside the bracket before `start` on one line, without its comments. */
function toClosing(source: string, start: number): string | undefined {
  let depth = 1;
  let inside = "";
  for (const [piece] of source.slice(start).matchAll(PIECE)) {
    if ("([{".includes(piece)) {
      depth += 1;
    } else if (")]}".includes(piece)) {
      depth -= 1;
    }
    if (depth === 0) {
      return inside;
    }
    if (piece.trim() !== "" && !piece.startsWith("#")) {
      inside += piece;
    } else if (!piece.startsWith("#") && !inside.endsWith(" ")) {
      inside += " ";
    }
  }
  return undefined;
}

/** What the source says of itself, or what it leaves out. */
export function describeSource(source: string): Described | { readonly problems: string[] } {
  const text = DOCSTRING.exec(source)?.[2]?.trim() ?? "";
  // Python keeps the last definition of a name.
  const run = [...codeOf(source).matchAll(RUN)].at(-1);
  const args = run === undefined ? undefined : toClosing(source, run.index + run[0].length);
  const problems = [
    ...(text === "" ? ["Open the file with a docstring that says what the function does."] : []),
    ...(args === undefined ? ["Define the function as def run(...) at the top level."] : []),
  ];
  if (args === undefined || problems.length > 0) {
    return { problems };
  }
  return {
    summary: (text.split(/\n\s*\n/)[0] ?? text).replaceAll(/\s+/g, " "),
    description: text,
    signature: `run(${args.trim().replace(/,$/, "")})`,
  };
}

/** The functions the source uses, whose names it writes out in dipper.function("..."). */
export function usesOf(source: string): string[] {
  const found = source.matchAll(
    /\bfunction\(\s*(["'])((?:builtins|workspace|apps)\.[A-Za-z0-9_.-]+)\1/g,
  );
  return [...new Set([...found].map((match) => match[2] ?? ""))];
}

/** The connections the source reads outside APIs through, whose IDs it writes out in dipper.http("..."). */
export function connectionsIn(source: string): string[] {
  const found = source.matchAll(/\bhttp\(\s*(["'])([a-z][a-z0-9-]{0,39})\1/g);
  return [...new Set([...found].map((match) => match[2] ?? ""))];
}

/** The MCP servers the source uses, whose IDs it writes out in dipper.mcp("..."). */
export function serversIn(source: string): string[] {
  const found = source.matchAll(/\bmcp\(\s*(["'])([a-z][a-z0-9-]{0,39})\1/g);
  return [...new Set([...found].map((match) => match[2] ?? ""))];
}

/**
 * Whether it asks an MCP server's tool for a change, which it writes out as .change("tool", ...).
 * A run needs to know before it starts, since what it would change may be nothing today.
 */
export const changesServers = (source: string): boolean =>
  serversIn(source).length > 0 && /\.\s*change\(\s*["']/.test(source);

/** Whether the source runs commands, so its run needs Dipper to answer them. */
export function readsCommands(source: string): boolean {
  return (
    /\bdipper\s*\.\s*(?:query|call|http|mcp|note)\b/.test(source) ||
    /^\s*from\s+dipper\s+import\b[^\n]*\b(?:query|call|http|mcp|note)\b/m.test(source)
  );
}
