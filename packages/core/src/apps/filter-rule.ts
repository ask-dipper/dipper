import { FilterChoice, segmentOptions, type Input } from "@dipper/contracts";
import { Value } from "typebox/value";

export function isChoice(value: unknown): value is FilterChoice {
  return Value.Check(FilterChoice, value);
}
export function startValue(input: Input): unknown {
  return input.rule ?? input.default ?? null;
}

export function missingSelection(value: unknown): boolean {
  if (isChoice(value)) {
    return value.args.length === 1 && value.args[0] === "";
  }
  return (
    value === null ||
    value === "" ||
    (Array.isArray(value) && value.length === 1 && value[0] === "")
  );
}

function textProblem(
  input: Extract<Input, { type: "select" }>,
  { op, args }: FilterChoice,
): boolean {
  if (!args.every((arg) => typeof arg === "string")) {
    return true;
  }
  if (op === "equals" || op === "notEquals") {
    const options = input.options;
    return (
      !args.length ||
      (input.multiple !== true && args.length !== 1) ||
      (Array.isArray(options) && args.some((arg) => !options.includes(arg)))
    );
  }
  return (
    args.length !== 1 ||
    args[0] === "" ||
    !["startsWith", "endsWith", "contains", "notContains"].includes(op)
  );
}
function numericProblem({ op, args }: FilterChoice): boolean {
  if (!args.every((arg) => typeof arg === "number" && Number.isFinite(arg))) {
    return true;
  }
  if (op === "between") {
    return args.length !== 2 || Number(args[0]) > Number(args[1]);
  }
  return args.length !== 1 || !["equals", "notEquals", "gt", "gte", "lt", "lte"].includes(op);
}
export function invalidChoice(input: Input, rule: FilterChoice): boolean {
  if (input.type === "date_range" || segmentOptions(input) !== undefined) {
    return true;
  }
  if (rule.op === "set" || rule.op === "notSet") {
    return rule.args.length !== 0;
  }
  return input.type === "number" ? numericProblem(rule) : textProblem(input, rule);
}
export function settingProblems(name: string, input: Input): string[] {
  if (input.required === true && missingSelection(startValue(input))) {
    return [`Input ${name} requires a default.`];
  }
  if (input.rule && (input.default !== undefined || invalidChoice(input, input.rule))) {
    return [`Input ${name} needs one valid default rule or value.`];
  }
  return [];
}
