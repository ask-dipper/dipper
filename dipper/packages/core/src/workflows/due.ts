// The day a routine was due, as what a workflow is given: "$due", or "$due-7d" for a week before.
import { addDays, todayIn } from "../dates/calendar.ts";
import type { Given } from "./schema.ts";

const DUE = /^\$due(?:(?<sign>[+-])(?<days>\d{1,4})d)?$/u;

function dayFor(value: Given, today: string): Given {
  const found = typeof value === "string" ? DUE.exec(value) : null;
  if (found === null) {
    return value;
  }
  const { sign, days = "0" } = found.groups ?? {};
  return addDays(today, Number(days) * (sign === "-" ? -1 : 1));
}

/** What the workflow is given on the day this time falls on, in the client's time zone. */
export function givenOn(
  given: Readonly<Record<string, Given>>,
  { timezone, at }: { readonly timezone: string; readonly at: Date },
): Record<string, Given> {
  const today = todayIn(timezone, at);
  return Object.fromEntries(
    Object.entries(given).map(([name, value]) => [name, dayFor(value, today)]),
  );
}
