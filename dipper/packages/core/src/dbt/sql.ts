// The SQL a drafted dbt model may hold (concept/data-stack.md#changing-dbt-models): one select,
// or a with that ends in one, with safe dbt Jinja — {{ ref('model') }}, {{ ref('pkg', 'model') }},
// {{ source('source', 'table') }}, {{ this }}, {{ config(...) }} without SQL hooks, dbt/package/
// client macros, {% if is_incremental() %} blocks, and {# comments #}. Unsafe Jinja builtins, a
// second statement, or a semicolon is refused, since dbt runs the model with the warehouse's write
// login.
import { readExpression } from "./jinja.ts";

/** What a model's SQL reads. */
export interface Reads {
  /** The models it names with ref(), in the order it first names them. */
  readonly refs: readonly string[];
  /** The sources it names with source(), each as source.table. */
  readonly sources: readonly string[];
}

const IF_INCREMENTAL = /^if\s+(?:not\s+)?is_incremental\(\s*\)$/;
const ELSE = /^else$/;
const ENDIF = /^endif$/;

/** What closes each Jinja opener. */
const CLOSERS: Readonly<Record<string, string>> = { "{#": "#}", "{{": "}}", "{%": "%}" };

/**
 * Strips {# comments #}, recording a problem if any delimiter is left unmatched. Reads left to
 * right as Jinja does, so a {# inside {{ ... }} or {% ... %} is that tag's text and hides nothing
 * after it. A tag ends at its first closer here, which is never later than where Jinja ends it.
 */
export function stripComments(sql: string, problems: string[] = []): string {
  const unclosed = "The SQL has a {# comment #} that isn't closed.";
  let out = "";
  let at = 0;
  for (;;) {
    const open = /\{[#{%]/.exec(sql.slice(at));
    const start = open === null ? sql.length : at + open.index;
    const plain = sql.slice(at, start);
    if (plain.includes("#}")) {
      problems.push(unclosed);
    }
    out += plain;
    if (open === null) {
      return out;
    }
    const closer = CLOSERS[open[0]] ?? "";
    const close = sql.indexOf(closer, start + 2);
    const end = close === -1 ? sql.length : close + 2;
    if (open[0] !== "{#") {
      out += sql.slice(start, end);
    } else if (close === -1) {
      problems.push(unclosed);
    } else {
      out += " ";
    }
    at = end;
  }
}

/** Validates one {% ... %} block tag against the open-if stack. */
function checkBlock(tag: string, stack: { hadElse: boolean }[], problems: string[]): void {
  if (IF_INCREMENTAL.test(tag)) {
    stack.push({ hadElse: false });
    return;
  }
  if (ELSE.test(tag)) {
    const top = stack.at(-1);
    if (top === undefined || top.hadElse) {
      problems.push("An {% else %} block has no matching {% if is_incremental() %}.");
    } else {
      top.hadElse = true;
    }
    return;
  }
  if (ENDIF.test(tag)) {
    if (stack.pop() === undefined) {
      problems.push("An {% endif %} block has no matching {% if is_incremental() %}.");
    }
    return;
  }
  const shown = tag.length > 40 ? `${tag.slice(0, 40)}…` : tag;
  problems.push(
    `{% ${shown} %} isn't allowed in a model drafted in Dipper; only {% if is_incremental() %}, {% else %}, and {% endif %} blocks are.`,
  );
}

/** Strips allowed {% ... %} blocks, recording any disallowed or unbalanced ones. */
function stripBlocks(sql: string, problems: string[]): string {
  const stack: { hadElse: boolean }[] = [];
  const out = sql.replace(/\{%-?([\s\S]*?)-?%\}/g, (_, inner: string) => {
    checkBlock(inner.trim(), stack, problems);
    return TAG;
  });
  if (stack.length > 0) {
    problems.push("An {% if is_incremental() %} block isn't closed with {% endif %}.");
  }
  if (/\{%|%\}/.test(out)) {
    problems.push("The SQL has a {% block %} that isn't closed.");
  }
  return out;
}

// Comments and quoted text as each warehouse reads them, whichever opens first on the left. In
// DuckDB a comment can hold another, so one that does is left unread and refused. In Snowflake a
// backslash escapes a quote, and // opens a comment.
const BOTH = String.raw`"(?:[^"]|"")*"|(?<![\w$])\$\$[\s\S]*?\$\$`;
const ESCAPED = String.raw`'(?:[^'\\]|\\[\s\S]|'')*'`;
const DUCKDB = new RegExp(
  String.raw`--[^\n\r]*|/\*(?:(?!/\*)[\s\S])*?\*/|\b[eE]${ESCAPED}|'(?:[^']|'')*'|${BOTH}`,
  "g",
);
const SNOWFLAKE = new RegExp(String.raw`(?:--|//)[^\n\r]*|/\*[\s\S]*?\*/|${ESCAPED}|${BOTH}`, "g");

/** Stands for a tag whose text isn't known here: a block, a config, or a macro. */
const TAG = "\uE000";
const tagsIn = (sql: string): number => sql.split(TAG).length;

/** A semicolon, as it is or as a Jinja string can write it. */
export const SEMICOLON = /;|\\(?:x3b|0?73|u003b|U0000003b|N\{semicolon\})/i;

const JINJA_STRING = /'(?:\\[\s\S]|[^'\\])*'|"(?:\\[\s\S]|[^"\\])*"/g;

/** Whether quoted text in a tag could open or end a comment or quoted text in the SQL it becomes. */
const opens = (quoted: string): boolean =>
  /['"\\]|--|\/[*/]|\$\$/.test(quoted.slice(1, -1).replace(/'[^'\\]*'/g, ""));

/** Part of a comment or quote marker right before a tag, which what follows the tag could complete. */
const SPLIT = /[-/$]\{[{%#]/;

/**
 * Whether a semicolon in a comment or quoted text could end a statement once dbt renders the SQL,
 * or in either warehouse. A tag inside one could end it, and a branch could leave one open.
 */
function couldEnd(source: string, sql: string, blanked: string): boolean {
  return (
    tagsIn(blanked) !== tagsIn(sql) ||
    /['"]|\$\w*\$/.test(blanked) ||
    SPLIT.test(source) ||
    (source.match(/\{\{[\s\S]*?\}\}/g) ?? []).some((tag) =>
      (tag.match(JINJA_STRING) ?? []).some(opens),
    )
  );
}

/** Whether the SQL holds a second statement, or a semicolon that can't be told from one. */
function endsStatement(source: string, sql: string): boolean {
  return (
    sql.includes(";") &&
    [DUCKDB, SNOWFLAKE]
      .map((quoted) => sql.replace(quoted, " "))
      .some((blanked) => blanked.includes(";") || couldEnd(source, sql, blanked))
  );
}

/** Problems with the shape of the SQL, read from the source with each tag replaced. */
function shapeProblems(source: string, sql: string): string[] {
  const problems: string[] = [];
  const statements = sql.replace(DUCKDB, " ").replaceAll(TAG, " ");
  if (!/^\s*\(?\s*(select|with)\b/i.test(statements)) {
    problems.push("The SQL must start with select or with.");
  }
  if (endsStatement(source, sql)) {
    problems.push(
      "The SQL must be one statement, with no semicolon. One in a comment or quoted text is fine unless Jinja beside it could end that text early.",
    );
  }
  if (/\/\*|\*\//.test(statements)) {
    problems.push("A /* comment */ in the SQL isn't closed.");
  }
  return problems;
}

/** Whether an expression only names a table, so what dbt puts in its place is known. */
const NAMES_TABLE = /^(?:(?:ref|source)\s*\(|this$)/;

/** The SQL with the space a tag's - takes away gone, as dbt renders it. */
const trimmed = (sql: string): string =>
  sql.replace(/\s+(?=\{[{%#]-)/g, "").replace(/(-[}%#]\})\s+/g, "$1");

/** What the SQL reads, or every problem that stops it being a drafted model's. */
export function readSql(sql: string): { reads: Reads } | { problems: string[] } {
  const problems: string[] = [];
  const source = trimmed(sql);
  const withoutComments = stripComments(source, problems);
  const withoutBlocks = stripBlocks(withoutComments, problems);
  const refs = new Set<string>();
  const sources = new Set<string>();
  const plain = withoutBlocks.replace(/\{\{-?([\s\S]*?)-?\}\}/g, (_, inner: string) => {
    const read = readExpression(inner.trim());
    if ("problem" in read) {
      problems.push(read.problem);
      return "relation";
    }
    for (const ref of read.refs) {
      refs.add(ref);
    }
    for (const each of read.sources) {
      sources.add(each);
    }
    if (SEMICOLON.test(inner)) {
      problems.push("Quoted text in {{ }} must have no semicolon, since it can become SQL.");
    }
    return NAMES_TABLE.test(inner.trim()) ? " relation " : TAG;
  });
  if (/\{\{|\}\}/.test(plain)) {
    problems.push("The SQL has a {{ without its }}.");
  }
  problems.push(...shapeProblems(source, plain));
  return problems.length > 0 ? { problems } : { reads: { refs: [...refs], sources: [...sources] } };
}
