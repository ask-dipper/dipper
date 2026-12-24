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
export function stripComments(sql: string, problems: string[]): string {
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
    return " ";
  });
  if (stack.length > 0) {
    problems.push("An {% if is_incremental() %} block isn't closed with {% endif %}.");
  }
  if (/\{%|%\}/.test(out)) {
    problems.push("The SQL has a {% block %} that isn't closed.");
  }
  return out;
}

/** The SQL with its comments and quoted text blanked, so only its statements are left. */
export function statementsOf(sql: string): string {
  return sql
    .replace(/--[^\n]*/g, " ")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/'(?:[^']|'')*'/g, "''")
    .replace(/"(?:[^"]|"")*"/g, '""');
}

/** Problems with the SQL's shape, after its Jinja is read. */
function shapeProblems(statements: string): string[] {
  const problems: string[] = [];
  if (!/^\s*\(?\s*(select|with)\b/i.test(statements)) {
    problems.push("The SQL must start with select or with.");
  }
  if (statements.includes(";")) {
    problems.push("The SQL must be one statement, with no semicolon.");
  }
  if (/\/\*|\*\//.test(statements)) {
    problems.push("A /* comment */ in the SQL isn't closed.");
  }
  return problems;
}

/** What the SQL reads, or every problem that stops it being a drafted model's. */
export function readSql(sql: string): { reads: Reads } | { problems: string[] } {
  const problems: string[] = [];
  const withoutComments = stripComments(sql, problems);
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
    for (const source of read.sources) {
      sources.add(source);
    }
    return read.kind === "config" ? " " : "relation";
  });
  if (/\{\{|\}\}/.test(plain)) {
    problems.push("The SQL has a {{ without its }}.");
  }
  problems.push(...shapeProblems(statementsOf(plain)));
  return problems.length > 0 ? { problems } : { reads: { refs: [...refs], sources: [...sources] } };
}
