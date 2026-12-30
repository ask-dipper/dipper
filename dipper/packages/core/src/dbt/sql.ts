// The SQL a drafted dbt model may hold (concept/data-stack.md#changing-dbt-models): one select,
// or a with that ends in one, with safe dbt Jinja — {{ ref('model') }}, {{ ref('pkg', 'model') }},
// {{ source('source', 'table') }}, {{ this }}, {{ config(...) }} without SQL hooks, dbt/package/
// client macros, bounded template blocks, and {# comments #}. Unsafe Jinja builtins, a
// second statement, or a semicolon is refused, since dbt runs the model with the warehouse's write
// login.
import { readExpression } from "./jinja.ts";
import { TemplateBlocks } from "./template-blocks.ts";

/** What a model's SQL reads. */
export interface Reads {
  /** The models it names with ref(), in the order it first names them. */
  readonly refs: readonly string[];
  /** The sources it names with source(), each as source.table. */
  readonly sources: readonly string[];
}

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
  const blocks = new TemplateBlocks();
  const { refs, sources } = blocks;
  const plain = withoutComments.replace(
    /\{%-?([\s\S]*?)-?%\}|\{\{-?([\s\S]*?)-?\}\}/g,
    (_, block: string | undefined, inner: string) => {
      if (block !== undefined) {
        const tag = block.trim();
        if (!blocks.accept(tag)) {
          problems.push(
            `Unsupported or unmatched dbt block: {% ${tag.slice(0, 40)} %}. Use literal set values, simple list loops, or incremental, target and loop conditions.`,
          );
        }
        // Keep new control flow visible to the statement check: a conditional
        // SELECT must not disguise a different leading verb in another branch.
        if (blocks.hasControlFlow) {
          return " branch ";
        }
        return " ";
      }
      if (blocks.displays(inner.trim())) {
        return "value";
      }
      const read = readExpression(inner.trim(), blocks);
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
    },
  );
  if (blocks.unclosed !== undefined) {
    problems.push(`A dbt ${blocks.unclosed} block isn't closed.`);
  }
  if (/\{%|%\}/.test(plain)) {
    problems.push("The SQL has a {% block %} that isn't closed.");
  }
  if (/\{\{|\}\}/.test(plain)) {
    problems.push("The SQL has a {{ without its }}.");
  }
  // Branches can open and close comments or quoted strings differently.
  // Config and local declarations leave whitespace. Skip only leading, complete
  // comment lines before the first SQL token or control-flow marker.
  const body = plain.trimStart().replace(/^(?:--[^\n]*\n[ \t\r\n]*)+/, "");
  if (blocks.hasControlFlow && body.includes(";")) {
    problems.push("Leave semicolons out of SQL with template loops or target conditions.");
  }
  problems.push(...shapeProblems(statementsOf(plain)));
  return problems.length > 0 ? { problems } : { reads: { refs: [...refs], sources: [...sources] } };
}
