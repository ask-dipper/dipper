// Safe dbt Jinja expressions inside {{ ... }} (concept/data-stack.md#changing-dbt-models):
// ref('model'), ref('package', 'model'), source('source', 'table'), this, config(...) without
// SQL hooks, and dbt/package/client macros with checked arguments. Unsafe dbt and
// Jinja builtins that can execute arbitrary SQL or read environment secrets are refused.

import { WRITING_MACRO } from "./writing-macros.ts";

/** What one {{ ... }} expression means when it is allowed, or the problem that refuses it. */
export type JinjaExpr =
  | {
      readonly kind: "relation" | "config";
      readonly refs: readonly string[];
      readonly sources: readonly string[];
    }
  | { readonly problem: string };

type Token =
  | { readonly kind: "string"; readonly value: string }
  | { readonly kind: "number"; readonly value: string }
  | { readonly kind: "ident"; readonly value: string }
  | { readonly kind: "punct"; readonly value: string };

const PUNCT = new Set(["(", ")", "[", "]", "{", "}", ",", ":", "=", ".", "~"]);
const LITERALS = new Set(["true", "false", "True", "False", "none", "None"]);
const SAFE_NAME = /^[A-Za-z0-9_]+$/;

/**
 * A semicolon in Jinja, written out or as an escape such as \x3b. A macro can put the text it is
 * given in its SQL, where a semicolon ends the statement and starts another.
 */
export const ENDS_STATEMENT = /;|(?<!\\)(?:\\\\)*\\[xuUN0-7]/u;

export const FORBIDDEN_CONFIG_KEYS = new Set([
  "pre_hook",
  "post_hook",
  "pre-hook",
  "post-hook",
  "sql_header",
]);

const FORBIDDEN_CALLS = new Set([
  "run_query",
  "statement",
  "load_result",
  "env_var",
  "log",
  "print",
  "debug",
  "adapter",
  "exceptions",
  "modules",
  "builtins",
  "graph",
  "flags",
  "context",
  "eval",
  "exec",
  "open",
  "getattr",
  "setattr",
  "delattr",
  "zip",
  "range",
  "namespace",
  "lipsum",
  "cycler",
  "joiner",
]);

const FORBIDDEN_NAMESPACES = new Set([
  "config",
  "target",
  "loop",
  "invocation_args_dict",
  "adapter",
  "exceptions",
  "modules",
  "builtins",
  "graph",
  "flags",
  "context",
]);

/** Reads a single- or double-quoted string starting at `start`, or undefined when unclosed. */
function readString(src: string, start: number): { value: string; next: number } | undefined {
  const quote = src.charAt(start);
  let value = "";
  let i = start + 1;
  while (i < src.length) {
    const ch = src.charAt(i);
    if (ch === "\\" && i + 1 < src.length) {
      // Preserve escapes so a relation name cannot look literal after tokenization.
      value += src.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (ch === quote) {
      return { value, next: i + 1 };
    }
    value += ch;
    i += 1;
  }
  return undefined;
}

/** Reads one token starting at `start`, or undefined for disallowed syntax. */
function readToken(src: string, start: number): { token: Token; next: number } | undefined {
  const ch = src[start] ?? "";
  if (ch === "'" || ch === '"') {
    const str = readString(src, start);
    return str === undefined
      ? undefined
      : { token: { kind: "string", value: str.value }, next: str.next };
  }
  if (PUNCT.has(ch) || /^-[a-zA-Z]/.test(src.slice(start, start + 2))) {
    return { token: { kind: "punct", value: ch }, next: start + 1 };
  }
  const num = /^-?\d+(?:\.\d+)?/.exec(src.slice(start));
  if (num !== null) {
    return { token: { kind: "number", value: num[0] }, next: start + num[0].length };
  }
  const ident = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(start));
  if (ident !== null && !ident[0].includes("__")) {
    return { token: { kind: "ident", value: ident[0] }, next: start + ident[0].length };
  }
  return undefined;
}

/** Splits a Jinja expression into tokens, or returns undefined for disallowed characters/dunders. */
function tokenize(src: string): Token[] | undefined {
  const tokens: Token[] = [];
  let i = 0;
  while (i < src.length) {
    if (/\s/.test(src[i] ?? "")) {
      i += 1;
      continue;
    }
    const read = readToken(src, i);
    if (read === undefined) {
      return undefined;
    }
    tokens.push(read.token);
    i = read.next;
  }
  return tokens;
}

interface Locals {
  readonly integers: ReadonlySet<string>;
  isLocal(name: string): boolean;
}

class Parser {
  readonly refs: string[] = [];
  readonly sources: string[] = [];
  private readonly tokens: readonly Token[];
  private pos = 0;

  readonly locals: Locals | undefined;

  constructor(tokens: readonly Token[], locals?: Locals) {
    this.tokens = tokens;
    this.locals = locals;
  }

  peek(offset = 0): Token | undefined {
    return this.tokens[this.pos + offset];
  }

  next(): Token | undefined {
    const token = this.tokens[this.pos];
    this.pos += 1;
    return token;
  }

  done(): boolean {
    return this.pos === this.tokens.length;
  }

  eatPunct(value: string): boolean {
    const token = this.peek();
    if (token?.kind === "punct" && token.value === value) {
      this.pos += 1;
      return true;
    }
    return false;
  }

  // Only literal concatenations have a single dependency we can prove without running dbt.
  readSafeString(): string | undefined {
    let name = "";
    do {
      const token = this.next();
      if (token?.kind !== "string" || !SAFE_NAME.test(token.value)) {
        return undefined;
      }
      name += token.value;
    } while (this.eatPunct("~"));
    return name;
  }

  parseRef(): boolean {
    if (!this.eatPunct("(")) {
      return false;
    }
    const first = this.readSafeString();
    if (first === undefined) {
      return false;
    }
    const qualified = this.eatPunct(",");
    const second = qualified ? this.readSafeString() : undefined;
    if ((qualified && second === undefined) || !this.eatPunct(")")) {
      return false;
    }
    this.refs.push(second ?? first);
    return true;
  }

  parseSource(): boolean {
    if (!this.eatPunct("(")) {
      return false;
    }
    const src = this.readSafeString();
    if (src === undefined || !this.eatPunct(",")) {
      return false;
    }
    const table = this.readSafeString();
    if (table === undefined || !this.eatPunct(")")) {
      return false;
    }
    this.sources.push(`${src}.${table}`);
    return true;
  }

  private depth = 0;

  parseValue(allowRefs: boolean): boolean {
    if (this.depth >= 32) {
      return false;
    }
    this.depth += 1;
    let ok = this.parseAtom(allowRefs);
    while (ok && allowRefs && this.eatPunct("~")) {
      ok = this.parseAtom(true);
    }
    this.depth -= 1;
    return ok;
  }

  private parseAtom(allowRefs: boolean): boolean {
    const token = this.peek();
    if (token === undefined) {
      return false;
    }
    if (token.kind === "string" || token.kind === "number") {
      this.pos += 1;
      return true;
    }
    if (token.kind === "ident") {
      return this.parseIdentValue(token.value, allowRefs);
    }
    if (allowRefs && this.eatPunct("-")) {
      const local = this.next();
      return local?.kind === "ident" && this.locals?.integers.has(local.value) === true;
    }
    return this.parseCollection(token.value, allowRefs);
  }

  private parseIdentValue(name: string, allowRefs: boolean): boolean {
    if (
      LITERALS.has(name) ||
      (allowRefs && (name === "this" || this.locals?.integers.has(name) === true))
    ) {
      this.pos += 1;
      return true;
    }
    return allowRefs && this.parseNestedCall();
  }

  private parseNestedCall(): boolean {
    const call = readCallName(this);
    if (call === undefined || isForbiddenCall(call) || WRITING_MACRO.test(call.name)) {
      return false;
    }
    if (call.name === "ref") {
      return call.pkg === undefined && this.parseRef();
    }
    if (call.name === "source") {
      return call.pkg === undefined && this.parseSource();
    }
    return call.name !== "config" && call.name !== "var" && this.parseMacroArgs();
  }

  private parseCollection(open: string, allowRefs: boolean): boolean {
    if (open === "[") {
      return this.parseSeq("]", allowRefs);
    }
    if (open === "(") {
      return this.parseSeq(")", allowRefs);
    }
    if (open === "{") {
      return this.parseDict(allowRefs);
    }
    return false;
  }

  parseList(close: string, item: () => boolean): boolean {
    while (!this.eatPunct(close)) {
      if (!item()) {
        return false;
      }
      if (!this.eatPunct(",") && this.peek()?.value !== close) {
        return false;
      }
    }
    return true;
  }

  private parseSeq(close: string, allowRefs: boolean): boolean {
    this.pos += 1;
    return this.parseList(close, () => this.parseValue(allowRefs));
  }

  private parseDict(allowRefs: boolean): boolean {
    this.pos += 1;
    return this.parseList("}", () => {
      const key = this.next();
      return (
        (key?.kind === "string" || key?.kind === "number") &&
        this.eatPunct(":") &&
        this.parseValue(allowRefs)
      );
    });
  }

  private parseConfigArg(): string | undefined {
    const key = this.next();
    if (key?.kind !== "ident" || !this.eatPunct("=")) {
      return "config() accepts only keyword arguments with literal values.";
    }
    if (FORBIDDEN_CONFIG_KEYS.has(key.value.toLowerCase())) {
      return `config(${key.value}=...) isn't allowed in a drafted dbt model.`;
    }
    return this.parseValue(false) ? undefined : `config(${key.value}=...) must use literal values.`;
  }

  parseConfigArgs(): string | undefined {
    if (!this.eatPunct("(")) {
      return "config() must be called with keyword arguments.";
    }
    let problem: string | undefined;
    const ok = this.parseList(")", () => {
      problem = this.parseConfigArg();
      return problem === undefined;
    });
    return ok ? undefined : (problem ?? "config() has malformed arguments.");
  }

  parseMacroArgs(): boolean {
    if (!this.eatPunct("(")) {
      return false;
    }
    return this.parseList(")", () => {
      if (this.peek()?.kind === "ident" && this.peek(1)?.value === "=") {
        this.pos += 2;
      }
      return this.parseValue(true);
    });
  }
}

/** A loop sees one scalar, a fixed-width tuple, or a record with named scalar fields. */
export type RowShape = number | readonly string[];

function plainValue(parser: Parser): boolean {
  const token = parser.next();
  return (
    token?.kind === "number" ||
    (token?.kind === "string" && /^(?:[a-zA-Z0-9_, ]+|\d{4}-\d{2}-\d{2})$/.test(token.value))
  );
}

// In Jinja dot access checks attributes before dictionary keys.
const METHODS = new Set([
  "clear",
  "copy",
  "fromkeys",
  "get",
  "items",
  "keys",
  "pop",
  "popitem",
  "setdefault",
  "update",
  "values",
]);

function recordFields(parser: Parser): RowShape | undefined {
  const keys = new Set<string>();
  const ok = parser.parseList("}", () => {
    const key = parser.readSafeString();
    if (key === undefined || key.startsWith("_") || METHODS.has(key) || keys.has(key)) {
      return false;
    }
    keys.add(key);
    return parser.eatPunct(":") && plainValue(parser);
  });
  return ok && keys.size > 0 ? [...keys].sort() : undefined;
}

function row(parser: Parser): RowShape | undefined {
  if (parser.eatPunct("{")) {
    return recordFields(parser);
  }
  if (!parser.eatPunct("(")) {
    return plainValue(parser) ? 1 : undefined;
  }
  let width = 0;
  const ok = parser.parseList(")", () => {
    width += 1;
    return plainValue(parser);
  });
  return ok && width > 1 ? width : undefined;
}

/** Read only literal rows. Never expand a loop or call a macro to discover its size. */
export function literalRows(text: string): RowShape | undefined {
  if (!text.startsWith("[") || text.includes("\\")) {
    return undefined;
  }
  const parser = new Parser(tokenize(text) ?? []);
  let shape: RowShape | undefined;
  let count = 0;
  const ok =
    parser.eatPunct("[") &&
    parser.parseList("]", () => {
      const next = row(parser);
      count += 1;
      shape ??= next;
      return count <= 100 && next !== undefined && JSON.stringify(next) === JSON.stringify(shape);
    });
  return ok && parser.done() ? shape : undefined;
}

function preview(expr: string): string {
  return expr.length > 40 ? `${expr.slice(0, 40)}…` : expr;
}

function refused(expr: string, detail?: string): JinjaExpr {
  const base = `{{ ${preview(expr)} }} isn't allowed in a model drafted in Dipper.`;
  return { problem: detail === undefined ? base : `${base} ${detail}` };
}

function readCallName(parser: Parser): { pkg?: string; name: string } | undefined {
  const first = parser.next();
  if (first?.kind !== "ident" || parser.locals?.isLocal(first.value) === true) {
    return undefined;
  }
  if (!parser.eatPunct(".")) {
    return { name: first.value };
  }
  const second = parser.next();
  return second?.kind === "ident" ? { pkg: first.value, name: second.value } : undefined;
}

function isForbiddenCall(call: { pkg?: string; name: string }): boolean {
  if (
    call.pkg !== undefined &&
    (FORBIDDEN_NAMESPACES.has(call.pkg) || FORBIDDEN_CALLS.has(call.pkg))
  ) {
    return true;
  }
  return FORBIDDEN_CALLS.has(call.name);
}

function relationResult(parser: Parser, expr: string, ok: boolean, hint?: string): JinjaExpr {
  return ok && parser.done()
    ? { kind: "relation", refs: parser.refs, sources: parser.sources }
    : refused(expr, hint);
}

function readBuiltinCall(parser: Parser, name: string, expr: string): JinjaExpr | undefined {
  if (name === "ref") {
    return relationResult(
      parser,
      expr,
      parser.parseRef(),
      "Use ref('model') or ref('package', 'model').",
    );
  }
  if (name === "source") {
    return relationResult(parser, expr, parser.parseSource(), "Use source('source', 'table').");
  }
  if (name === "config") {
    const problem = parser.parseConfigArgs();
    return problem === undefined && parser.done()
      ? { kind: "config", refs: [], sources: [] }
      : refused(expr, problem);
  }
  return undefined;
}

function isThis(tokens: readonly Token[]): boolean {
  return tokens.length === 1 && tokens[0]?.kind === "ident" && tokens[0].value === "this";
}

/** Parses one trimmed {{ ... }} expression, returning what it reads or why it is refused. */
export function readExpression(expr: string, locals?: Locals): JinjaExpr {
  const tokens = tokenize(expr);
  if (tokens === undefined || tokens.length === 0) {
    return refused(expr);
  }
  if (ENDS_STATEMENT.test(expr)) {
    return refused(
      expr,
      "Text given to a macro must have no semicolon, or an escape that could be one, since it could start a second statement.",
    );
  }
  if (isThis(tokens)) {
    return { kind: "relation", refs: [], sources: [] };
  }
  const parser = new Parser(tokens, locals);
  const call = readCallName(parser);
  if (call === undefined || isForbiddenCall(call)) {
    return refused(expr);
  }
  if (WRITING_MACRO.test(call.name)) {
    return refused(expr, `${call.name} writes to the warehouse by itself, even in a check.`);
  }
  const builtin = call.pkg === undefined ? readBuiltinCall(parser, call.name, expr) : undefined;
  return builtin ?? relationResult(parser, expr, parser.parseMacroArgs());
}
