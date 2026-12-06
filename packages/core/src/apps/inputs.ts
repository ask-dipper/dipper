// Input values for one run of an app: the viewer's choices, or each input's default.
import Type from "typebox";
import { Value } from "typebox/value";
import type { Weekday } from "../dates/calendar.ts";
import { dateRangeProblems, DateRangeValue } from "../dates/expression.ts";
import { CommandError } from "../errors.ts";
import { describeErrors } from "../schema/describe.ts";
import type { App, Input } from "@dipper/contracts";

/** Null means no value: datasets drop the filters that read it, and dates aren't limited. */
export type InputValue = DateRangeValue | string | string[] | number | null;

export const InputValues = Type.Record(Type.String(), Type.Unknown(), {
  description:
    "Values by input name. A date_range takes an object such as { operator: in_current, unit: month, compare: previous_period }. A select with multiple: true takes an array of option strings. Null clears an input, and a missing one takes its default.",
});

export function inputValues(
  app: Pick<App, "id" | "inputs">,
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
  return Object.fromEntries(
    Object.entries(inputs).map(([name, input]) => [
      name,
      Object.hasOwn(provided, name)
        ? checked(name, input, provided[name], weekStart)
        : (input.default ?? null),
    ]),
  );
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

type Parsed =
  | { readonly ok: true; readonly value: InputValue }
  | { readonly ok: false; readonly problem: string };

function checked(name: string, input: Input, value: unknown, weekStart: Weekday): InputValue {
  if (value === null) {
    return null;
  }
  const parsed = parseValue(input, value, weekStart);
  if (!parsed.ok) {
    throw new CommandError("invalid_input", `Input ${name}: ${parsed.problem}`);
  }
  return parsed.value;
}

function parseValue(input: Input, value: unknown, weekStart: Weekday): Parsed {
  switch (input.type) {
    case "date_range": {
      if (!Value.Check(DateRangeValue, value)) {
        return { ok: false, problem: describeErrors(DateRangeValue, value) };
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
