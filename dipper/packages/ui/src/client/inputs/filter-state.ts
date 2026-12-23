import { DateRangeValue, FilterChoice, segmentOptions, type Input } from "@dipper/core/browser";
import { Value } from "typebox/value";
import { formOf, ruleOf } from "./date-range.ts";
import { ruleText } from "./date-range-text.ts";
import { segmentTitle } from "./multiple-choice.tsx";

type Operator = FilterChoice["op"];
const names: Record<Operator, string> = {
  equals: "is",
  notEquals: "is not",
  contains: "includes",
  notContains: "does not include",
  startsWith: "starts with",
  endsWith: "ends with",
  set: "is not empty",
  notSet: "is empty",
  gt: "greater than",
  gte: "at least",
  lt: "less than",
  lte: "at most",
  between: "between",
};
function operators(input: Input): Operator[] {
  if (input.type === "date_range" || segmentOptions(input)) {
    return [];
  }
  const rest: Operator[] =
    input.type === "number"
      ? ["gt", "gte", "lt", "lte", "between"]
      : ["startsWith", "endsWith", "contains", "notContains"];
  return ["equals", "notEquals", ...rest, "notSet", "set"];
}
export function operatorOptions(
  input: Input,
  saved: readonly string[],
): { op: Form["op"]; label: string }[] {
  const list = operators(input).map((op) => ({ op, label: names[op] }));
  if (!list.length || saved.every((op) => op === "equals")) {
    return list;
  }
  const single = saved.length === 1 ? list.find((item) => item.op === saved[0]) : undefined;
  const label = single ? `${single.label} (saved)` : "Use saved operators";
  return [{ op: "saved", label }, ...list];
}
export function noArgs(op: Form["op"]): boolean {
  return op === "set" || op === "notSet";
}
export function usesChoices(op: Form["op"]): boolean {
  return op === "saved" || op === "equals" || op === "notEquals";
}
function multipleOf(input: Input): boolean {
  return input.type === "select" && input.multiple === true;
}
/** A value from the URL that isn't a valid date range shows as all dates. */
export function dateOf(value: unknown): DateRangeValue | null {
  return Value.Check(DateRangeValue, value) ? value : null;
}
export function choiceText(value: string | number): string {
  return value === "" ? "(empty text)" : String(value);
}
export function summary(input: Input, value: unknown): string {
  if (input.type === "date_range") {
    return ruleText(dateOf(value));
  }
  if (Value.Check(FilterChoice, value)) {
    return [names[value.op], ...value.args.map(choiceText)].join(" ");
  }
  if (Array.isArray(value)) {
    return (
      value
        .map((v) => (segmentOptions(input) ? segmentTitle(String(v)) : choiceText(String(v))))
        .join(", ") || "All"
    );
  }
  return typeof value === "string" || typeof value === "number" ? choiceText(value) : "All";
}
export function form(value: unknown): Form {
  const choice = Value.Check(FilterChoice, value) ? value : undefined;
  const args = choice?.args ?? (Array.isArray(value) ? value : [value]);
  return {
    op: choice?.op ?? "saved",
    values: args.filter((v) => typeof v === "string" || typeof v === "number").map(String),
    date: formOf(dateOf(value)),
  };
}
export interface Form {
  op: Operator | "saved";
  values: string[];
  date: ReturnType<typeof formOf>;
}
export function result(input: Input, current: Form, multiple: boolean): unknown {
  if (input.type === "date_range") {
    const range = ruleOf(current.date);
    return range.ok ? range.value : undefined;
  }
  return scalar(input, current, multiple);
}
function scalar(input: Input, current: Form, multiple: boolean) {
  const { op, values } = current;
  if (noArgs(op)) {
    return { op, args: [] };
  }
  if (input.type === "select") {
    return textResult(current, multiple);
  }
  if (!values.length || values.every((v) => !v)) {
    return null;
  }
  if (op === "between" && !validBounds(values)) {
    return undefined;
  }
  const args = values.map(Number);
  return op === "saved" ? args[0] : { op, args };
}
function textResult({ op, values }: Form, multiple: boolean) {
  if (!values.length) {
    return op === "saved" ? null : undefined;
  }
  if (!usesChoices(op) && values[0] === "") {
    return undefined;
  }
  if (op === "saved") {
    return multiple ? values : values[0];
  }
  return { op, args: values };
}
export function operatorValues(input: Input, op: Form["op"], current: Form): string[] {
  if (input.type === "number" && op !== "between") {
    return current.values.slice(0, 1);
  }
  if (input.type === "select" && usesChoices(op)) {
    const options = input.options;
    if (Array.isArray(options)) {
      return current.values.filter((value) => options.includes(value));
    }
  }
  return current.values;
}
function validBounds(values: string[]) {
  return (
    values.length === 2 && values.every((v) => v !== "") && Number(values[0]) < Number(values[1])
  );
}
export function settings(input: Input): Settings {
  const start: unknown = input.rule ?? input.default ?? null;
  return {
    label: input.label ?? "",
    multiple: multipleOf(input),
    required: input.required ?? false,
    locked: input.locked ?? false,
    start,
  };
}
export interface Settings {
  label: string;
  required: boolean;
  locked: boolean;
  multiple: boolean;
  start: unknown;
}
export function changes(input: Input, next: Settings): Record<string, unknown> {
  const before = settings(input);
  const set: Record<string, unknown> = {};
  for (const key of ["label", "required", "locked", "multiple"] as const) {
    if (before[key] !== next[key]) {
      set[key] = next[key] === false || next[key] === "" ? null : next[key];
    }
  }
  return defaultChange(set, input, next, before);
}
function defaultChange(
  set: Record<string, unknown>,
  input: Input,
  next: Settings,
  before: Settings,
) {
  if (JSON.stringify(before.start) !== JSON.stringify(next.start)) {
    const rule = Value.Check(FilterChoice, next.start);
    if (rule || input.rule) {
      set["rule"] = rule ? next.start : null;
    }
    if (!rule || input.default !== undefined) {
      set["default"] = rule ? null : next.start;
    }
  }
  return set;
}
