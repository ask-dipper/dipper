// Splits a dbt SQL file into pieces the SQL tab colors: keywords, functions, strings, numbers,
// comments, and dbt's Jinja. It only colors text, so anything it doesn't know stays plain.

export type SqlTokenKind =
  "plain" | "keyword" | "function" | "string" | "number" | "comment" | "jinja";

export interface SqlToken {
  readonly kind: SqlTokenKind;
  readonly text: string;
}

const KEYWORDS = new Set(
  `all and any as asc between by case cast create cross current delete desc distinct else end
  except exists false filter first following from full group having if ilike in inner insert
  intersect interval into is join last lateral left like limit natural not null nulls offset on
  or order outer over partition preceding qualify range recursive replace right row rows select
  set table then true unbounded union update using values view when where window with`.split(/\s+/),
);

// Each piece in the order it is tried. An unclosed comment, string, or Jinja tag runs to the end.
const PIECES: readonly (readonly [SqlTokenKind | "word", string])[] = [
  ["comment", String.raw`--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|\{#[\s\S]*?(?:#\}|$)`],
  ["jinja", String.raw`\{\{[\s\S]*?(?:\}\}|$)|\{%[\s\S]*?(?:%\}|$)`],
  ["string", String.raw`'(?:[^']|'')*'?`],
  ["plain", String.raw`"(?:[^"]|"")*"?`],
  ["number", String.raw`\b\d+(?:\.\d+)?\b`],
  ["word", String.raw`[A-Za-z_][A-Za-z0-9_$]*(?=(\s*\()?)`],
];

const PATTERN = new RegExp(PIECES.map(([, source]) => `(${source})`).join("|"), "g");

function kindOf(match: RegExpExecArray): SqlTokenKind {
  const index = PIECES.findIndex((_piece, at) => match[at + 1] !== undefined);
  const kind = PIECES[index]?.[0] ?? "plain";
  if (kind !== "word") {
    return kind;
  }
  if (KEYWORDS.has(match[0].toLowerCase())) {
    return "keyword";
  }
  // The word piece's last group is set when an opening parenthesis follows the word.
  return (match[PIECES.length + 1] ?? "") === "" ? "plain" : "function";
}

/** The file's pieces in order. Joined, their text is exactly the file. */
export function sqlTokens(sql: string): SqlToken[] {
  const tokens: SqlToken[] = [];
  const push = (kind: SqlTokenKind, text: string) => {
    const last = tokens.at(-1);
    if (kind === "plain" && last?.kind === "plain") {
      tokens[tokens.length - 1] = { kind, text: last.text + text };
    } else if (text !== "") {
      tokens.push({ kind, text });
    }
  };
  let at = 0;
  for (const match of sql.matchAll(PATTERN)) {
    push("plain", sql.slice(at, match.index));
    push(kindOf(match), match[0]);
    at = match.index + match[0].length;
  }
  push("plain", sql.slice(at));
  return tokens;
}
