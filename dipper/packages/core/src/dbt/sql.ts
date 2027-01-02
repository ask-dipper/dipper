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
 * What is left is what dbt renders: nothing stands for a comment, and a tag's dash takes the
 * space beside it.
 */
export function stripComments(sql: string, problems: string[]): string {
  const unclosed = "The SQL has a {# comment #} that isn't closed.";
  let out = "";
  let at = 0;
  for (;;) {
    const open = /\{[#{%](-?)/.exec(sql.slice(at));
    const start = open === null ? sql.length : at + open.index;
    const plain = sql.slice(at, start);
    if (plain.includes("#}")) {
      problems.push(unclosed);
    }
    out += open?.[1] === "-" ? plain.trimEnd() : plain;
    if (open === null) {
      return out;
    }
    const close = closeOf(sql, start);
    if (!open[0].startsWith("{#")) {
      out += sql.slice(start, close === -1 ? sql.length : close + 2);
    } else if (close === -1) {
      problems.push(unclosed);
    }
    at = afterTag(sql, close);
  }
}

/** Where the first closer is of the tag that opens at start, or -1. */
const closeOf = (sql: string, start: number): number =>
  sql.indexOf(CLOSERS[sql.slice(start, start + 2)] ?? "", start + 2);

/** Where the text after a tag starts, past the space a dash before its closer takes. */
function afterTag(sql: string, close: number): number {
  if (close === -1) {
    return sql.length;
  }
  const rest = sql.slice(close + 2);
  return sql.length - (sql[close - 1] === "-" ? rest.trimStart() : rest).length;
}

/** Each {{ ... }} and {% ... %} of a text with no Jinja comments. */
export const TAGS = /\{%[\s\S]*?%\}|\{\{[\s\S]*?\}\}/gu;

/** Marks a template tag that can leave out, repeat or write SQL this check can't see, such as a quote. */
export const BRANCH = "\uE000";

/** A tag that names a table, which can hold no quote of its own. */
const NAMES_RELATION = /^\s*(?:this\s*$|(?:ref|source)\s*\()/u;
/** Stands for what a call writes. A macro's can hold a quote or a comment. */
const relationIn = (expr: string): string =>
  NAMES_RELATION.test(expr) ? "relation" : `relation${BRANCH}`;

/** What a warehouse skips, read left to right, so a quote in a comment or a comment in quotes is only text. */
const SKIPPED =
  /-\uE000*-[^\r\n]*|\/\uE000*\*[\s\S]*?\*\/|'(?:[^']|'')*'|"(?:[^"]|"")*"|\/\uE000*\/|\$[\w\uE000]*\$/gu;
/** Quoted text where a backslash escapes a quote. */
const ESCAPED = /'(?:[^'\\]|\\[\s\S]|'')*'/uy;

/**
 * Whether two warehouses, or two renderings of a template, could end the comment or quoted text at
 * different places: // and $$ open one in some, a comment can hold another, and a quote can
 * follow a backslash.
 */
function endsInDoubt(token: string, sql: string, at: number): boolean {
  if (token.includes(BRANCH) || /^(?:\/\/|\$)|^\/\*[\s\S]*\/\*/u.test(token)) {
    return true;
  }
  ESCAPED.lastIndex = at;
  return token.startsWith("'") && ESCAPED.exec(sql)?.[0] !== token;
}

/**
 * The SQL with its comments and quoted text blanked, so only its statements are left. A semicolon
 * after one that ends in doubt stays, whatever it seems to be in.
 */
export function statementsOf(sql: string): string {
  const lastSemicolon = sql.lastIndexOf(";");
  return sql
    .replace(SKIPPED, (token, at: number) => {
      if (lastSemicolon > at && endsInDoubt(token, sql, at)) {
        return ";";
      }
      return /^['"]/u.test(token) ? "''" : " ";
    })
    .replaceAll(BRANCH, " ");
}

/** Problems with the SQL's shape, after its Jinja is read. */
function shapeProblems(statements: string): string[] {
  const problems: string[] = [];
  if (!/^\s*\(?\s*(select|with)\b/i.test(statements)) {
    problems.push("The SQL must start with select or with.");
  }
  if (statements.includes(";")) {
    problems.push(
      "The SQL must be one statement, with no semicolon. One in quotes or a comment counts too after \\', $$ or //, or after a dbt block or macro inside quotes or a comment.",
    );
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
        return /^set\b/u.test(tag) ? "" : BRANCH;
      }
      if (blocks.displays(inner.trim())) {
        return `value${BRANCH}`;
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
      return read.kind === "config" ? "" : relationIn(inner);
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
  // Skip only leading, complete comment lines before the first SQL token or control-flow marker.
  const body = plain.trimStart().replace(/^(?:--[^\r\n]*\r?\n[ \t\r\n]*)+/, "");
  if (blocks.hasControlFlow && body.includes(";")) {
    problems.push("Leave semicolons out of SQL with template loops or target conditions.");
  }
  problems.push(...shapeProblems(statementsOf(plain)));
  return problems.length > 0 ? { problems } : { reads: { refs: [...refs], sources: [...sources] } };
}
