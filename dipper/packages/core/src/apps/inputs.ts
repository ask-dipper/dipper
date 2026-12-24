// Input values for one run of an app: the viewer's choices, or each input's default.
import Type from "typebox";
import { Value } from "typebox/value";
import { Day, type Weekday } from "../dates/calendar.ts";
import { dateRangeProblems, DateRangeValue } from "../dates/expression.ts";
import { CommandError } from "../errors.ts";
import { describeErrors } from "../schema/describe.ts";
import { operatorProtected } from "./filter-sources.ts";
import { invalidChoice, isChoice, missingSelection, startValue } from "./filter-rule.ts";
import type { App, Input, FilterChoice } from "@dipper/contracts";

/** Null means no value: datasets drop the filters that read it, and dates aren't limited. */
export type InputValue = FilterChoice | DateRangeValue | string | string[] | number | null;

export const InputValues = Type.Record(Type.String(), Type.Unknown(), {
  description:
    "Values by input name. A date_range takes an object such as { operator: in_current, unit: month, compare: previous_period }. A select with multiple: true takes an array of option strings. Use {op, args} for a text or numeric filter rule, such as {op: between, args: [0, 10]} or {op: notSet, args: []}. Null clears an optional input. Omit locked inputs and any that should use their defaults.",
});

export function inputValues(
  app: Pick<App, "id" | "inputs" | "datasets">,
  provided: Readonly<Record<string, unknown>>,
  weekStart: Weekday,
): Record<string, InputValue> {
  const inputs = app.inputs ?? {};
  const unknown = Object.keys(provided).filter((name) => !Object.hasOwn(inputs, name));
  if (unknown.length > 0) {
    throw new CommandError(
      "invalid_input",
      `App ${app.id} has no input named ${unknown.join(", ")}.`,
    );
  }
  const values: Record<string, InputValue> = {};
  for (const [name, input] of Object.entries(inputs)) {
    const value = Object.hasOwn(provided, name) ? provided[name] : startValue(input);
    const parsed = parseInput(app, name, input, value, weekStart);
    if (!parsed.ok) {
      throw new CommandError("invalid_input", parsed.problem);
    }
    values[name] = parsed.value;
  }
  return values;
}

/** A select's value. Options from a dimension are checked by Cube's filter instead. */
function parseOption(options: readonly string[] | object, value: unknown): Parsed {
  if (typeof value !== "string") {
    return { ok: false, problem: "choose one option, as text." };
  }
  return Array.isArray(options) && !options.includes(value)
    ? { ok: false, problem: `${value} isn't one of ${options.join(", ")}.` }
    : { ok: true, value };
}

const Selection = Type.Array(Type.String(), { uniqueItems: true });

function parseSelection(options: readonly string[] | object, value: unknown): Parsed {
  if (!Value.Check(Selection, value)) {
    return { ok: false, problem: "choose a list of different options, each as text." };
  }
  if (!Array.isArray(options)) {
    return { ok: true, value: value.length === 0 ? null : value };
  }
  const missing = value.find((entry) => !options.includes(entry));
  return missing === undefined
    ? { ok: true, value: value.length === 0 ? null : value }
    : { ok: false, problem: `${missing} isn't one of ${options.join(", ")}.` };
}

const DaysIn = Type.Object({
  date: Type.Optional(Type.String()),
  start: Type.Optional(Type.String()),
  end: Type.Optional(Type.String()),
  values: Type.Optional(Type.Array(Type.String())),
});

type Parsed =
  | { readonly ok: true; readonly value: InputValue }
  | { readonly ok: false; readonly problem: string };

/** Commands report the problem. A shared link can instead omit just the stale override. */
export function parseInput(
  app: Pick<App, "datasets">,
  name: string,
  input: Input,
  value: unknown,
  weekStart: Weekday,
): Parsed {
  if (isChoice(value) && operatorProtected(app, name)) {
    return {
      ok: false,
      problem: `Input ${name} is used in SQL or a complex filter. Choose a value without changing its operator.`,
    };
  }
  if (input.locked === true && JSON.stringify(value) !== JSON.stringify(startValue(input))) {
    return { ok: false, problem: `Input ${name} is locked.` };
  }
  const parsed = readValue(input, value, weekStart);
  if (!parsed.ok) {
    return { ok: false, problem: `Input ${name}: ${parsed.problem}` };
  }
  if (input.required === true && missingSelection(parsed.value)) {
    return { ok: false, problem: `Input ${name} requires a value.` };
  }
  return parsed;
}

function readValue(input: Input, value: unknown, weekStart: Weekday): Parsed {
  if (value === null) {
    return { ok: true, value: null };
  }
  if (isChoice(value)) {
    return invalidChoice(input, value)
      ? { ok: false, problem: "Choose a valid operator and values." }
      : { ok: true, value };
  }
  return parseValue(input, value, weekStart);
}

const OPERATORS = DateRangeValue.anyOf.flatMap(({ properties: { operator } }) =>
  "enum" in operator ? [...operator.enum] : [operator.const],
);
const DATE_EXAMPLE =
  'Send dates such as {"operator":"between","start":"2026-11-01","end":"2026-11-30"}.';

const isDay = (text: string): boolean => Value.Check(Day, text);

/** What is wrong with the dates, for the shape their operator takes. */
function dateProblem(value: unknown): string {
  const tag = Type.Object({ operator: Type.Unknown() });
  const operator = Value.Check(tag, value) ? value.operator : undefined;
  const shape = DateRangeValue.anyOf.find(({ properties }) =>
    Value.Check(properties.operator, operator),
  );
  if (shape === undefined) {
    return `operator must be one of ${OPERATORS.join(", ")}. ${DATE_EXAMPLE}`;
  }
  const days = Value.Check(DaysIn, value)
    ? [value.date, value.start, value.end, ...(value.values ?? [])]
    : [];
  const bad = days.find((day) => day !== undefined && !isDay(day));
  return `${bad === undefined ? describeErrors(shape, value) : `${bad} isn't a date`}. ${DATE_EXAMPLE}`;
}

function parseValue(input: Input, value: unknown, weekStart: Weekday): Parsed {
  switch (input.type) {
    case "date_range": {
      if (!Value.Check(DateRangeValue, value)) {
        return { ok: false, problem: dateProblem(value) };
      }
      const problems = dateRangeProblems(value, weekStart);
      return problems.length === 0
        ? { ok: true, value }
        : { ok: false, problem: problems.join(" ") };
    }
    case "select":
      return input.multiple === true
        ? parseSelection(input.options, value)
        : parseOption(input.options, value);
    case "number":
      return typeof value === "number" && Number.isFinite(value)
        ? { ok: true, value }
        : { ok: false, problem: "needs a number." };
  }
}
