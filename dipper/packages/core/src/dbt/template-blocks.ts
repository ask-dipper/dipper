// Check the shape and scope of local data without running the template.
import { literalRows, readExpression, type RowShape } from "./jinja.ts";

const NAME = /^[a-zA-Z][a-zA-Z0-9_]*$/;
const RESERVED = new Set([
  "this",
  "ref",
  "source",
  "config",
  "loop",
  "range",
  "var",
  "target",
  "is_incremental",
  "true",
  "false",
  "none",
]);
const SCALAR = /^(?:-?\d+(?:\.\d+)?|(['"])(?:[a-zA-Z0-9_]+|\d{4}-\d{2}-\d{2})\1)$/;
const TARGET = /^target\.(?:name|type)\s*(?:==|!=)\s*(['"])[a-zA-Z0-9_-]+\1$/;
const DISPLAY = /^(\w+)(?:\s*\|\s*(?:upper|lower|trim))?$/;

// No arbitrary SQL, escapes, comments or statement delimiters in a string local.
const DATE_SQL =
  /^"(?:date\s+'[0-9-]+'|'[0-9-]+'|(?:to_date|cast|least|convert_timezone)\([a-z0-9_ (),:/.-]*(?:'[a-z0-9_ /-]+'[a-z0-9_ (),:/.-]*)*\)(?:::date)?)"$/i;
const INTEGER = /^var\(\s*(['"])\w+\1\s*(?:,\s*-?\d+\s*)?\)\s*\|\s*int$/;
const FIELD = /^(\w+)\.(\w+)$/;

function smallRange(text: string): boolean {
  const match = /^range\(\s*(\d{1,8})\s*(?:,\s*(\d{1,8})\s*)?\)$/.exec(text);
  if (match === null) {
    return false;
  }
  const length = match[2] === undefined ? Number(match[1]) : Number(match[2]) - Number(match[1]);
  return length > 0 && length <= 100;
}

function fits(names: string[], shape: RowShape | undefined): boolean {
  return shape !== undefined && names.length === (typeof shape === "number" ? shape : 1);
}

type Frame = { kind: "if"; hadElse: boolean } | { kind: "for" };

export class TemplateBlocks {
  hasControlFlow = false;
  private readonly stack: Frame[] = [];
  private readonly lists = new Map<string, RowShape>();
  private readonly scalars = new Set<string>();
  readonly integers = new Set<string>();
  readonly refs = new Set<string>();
  readonly sources = new Set<string>();
  private items: string[] = [];
  private fields: readonly string[] = [];

  private field(expr: string): boolean {
    const [, owner, key] = FIELD.exec(expr) ?? [];
    return owner === this.items[0] && key !== undefined && this.fields.includes(key);
  }

  displays(expr: string): boolean {
    if (this.items.length > 0 && /^loop\.index0?$/.test(expr)) {
      return true;
    }
    const name = DISPLAY.exec(expr)?.[1];
    if (name === undefined) {
      return this.field(expr);
    }
    return this.scalars.has(name) || (this.fields.length === 0 && this.items.includes(name));
  }

  isLocal(name: string): boolean {
    return this.items.includes(name) || this.lists.has(name) || this.scalars.has(name);
  }

  private available(name: string): boolean {
    return NAME.test(name) && !RESERVED.has(name.toLowerCase()) && !this.isLocal(name);
  }

  private bind(tag: string): boolean {
    const [, name, value] = /^set\s+(\w+)\s*=\s*([\s\S]+)$/.exec(tag) ?? [];
    if (
      name === undefined ||
      value === undefined ||
      this.stack.length > 0 ||
      !this.available(name)
    ) {
      return false;
    }
    const rows = literalRows(value);
    if (rows !== undefined) {
      this.lists.set(name, rows);
      return true;
    }
    return this.bindScalar(name, value);
  }

  private bindScalar(name: string, value: string): boolean {
    if (INTEGER.test(value)) {
      this.integers.add(name);
    } else if (
      !SCALAR.test(value) &&
      !(DATE_SQL.test(value) && !value.includes("--")) &&
      !this.checkedCall(value)
    ) {
      return false;
    }
    this.scalars.add(name);
    return true;
  }

  private checkedCall(value: string): boolean {
    if (!/^(?!var\b)\w+(?:\.\w+)?\s*\(/.test(value)) {
      return false;
    }
    const read = readExpression(value, this);
    if ("problem" in read || read.kind !== "relation") {
      return false;
    }
    for (const ref of read.refs) {
      this.refs.add(ref);
    }
    for (const source of read.sources) {
      this.sources.add(source);
    }
    return true;
  }

  private shapeOf(values: string): RowShape | undefined {
    return this.lists.get(values) ?? (smallRange(values) ? 1 : literalRows(values));
  }

  private loop(tag: string): boolean {
    const [, bindings, values] = /^for\s+(\w+(?:\s*,\s*\w+)*)\s+in\s+([\s\S]+)$/.exec(tag) ?? [];
    if (bindings === undefined || values === undefined || this.items.length > 0) {
      return false;
    }
    const names = bindings.split(",").map((part) => part.trim());
    const shape = this.shapeOf(values);
    if (
      !fits(names, shape) ||
      new Set(names).size !== names.length ||
      !names.every((name) => this.available(name))
    ) {
      return false;
    }
    this.stack.push({ kind: "for" });
    this.hasControlFlow = true;
    this.items = names;
    this.fields = typeof shape === "number" ? [] : (shape ?? []);
    return true;
  }

  private condition(text: string): boolean {
    if (/^(?:not\s+)?is_incremental\(\s*\)$/.test(text)) {
      return true;
    }
    this.hasControlFlow = true;
    const comparison = /^(\w+\.\w+)\s*(?:==|!=)\s*(['"])[a-zA-Z0-9_-]+\2$/.exec(text);
    return (
      TARGET.test(text) ||
      (comparison !== null && this.field(comparison[1] ?? "")) ||
      (this.items.length > 0 && /^(?:not\s+)?loop\.(?:first|last)$/.test(text))
    );
  }

  private branch(tag: string): boolean {
    const top = this.stack.at(-1);
    if (top?.kind !== "if" || top.hadElse) {
      return false;
    }
    if (tag === "else") {
      top.hadElse = true;
      return true;
    }
    return /^elif\s+/.test(tag) && this.condition(tag.slice(4).trim());
  }

  accept(tag: string): boolean {
    if (/^set\s+/.test(tag)) {
      return this.bind(tag);
    }
    if (/^for\s+/.test(tag)) {
      return this.loop(tag);
    }
    if (/^if\s+/.test(tag) && this.condition(tag.slice(2).trim())) {
      this.stack.push({ kind: "if", hadElse: false });
      return true;
    }
    if (tag === "endif") {
      return this.stack.pop()?.kind === "if";
    }
    if (tag === "endfor") {
      this.items = [];
      this.fields = [];
      return this.stack.pop()?.kind === "for";
    }
    return this.branch(tag);
  }

  get unclosed(): string | undefined {
    return this.stack.at(-1)?.kind;
  }
}
