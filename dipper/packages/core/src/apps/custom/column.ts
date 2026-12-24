// Which values a column of a custom app's shared table takes (concept/custom-apps.md), for records
// as they are written and for the defaults a table file sets.
import type { CustomTableSchema } from "@dipper/contracts";

const MAX_TEXT_LENGTH = 10_000;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export type Column = CustomTableSchema["columns"][number];

const TYPE_CHECKS: Readonly<Record<Column["type"], (value: unknown) => boolean>> = {
  text: (value) => typeof value === "string" && value.length <= MAX_TEXT_LENGTH,
  number: (value) => typeof value === "number" && Number.isFinite(value),
  integer: (value) => typeof value === "number" && Number.isSafeInteger(value),
  boolean: (value) => typeof value === "boolean",
  date: (value) =>
    typeof value === "string" && DATE_PATTERN.test(value) && !Number.isNaN(Date.parse(value)),
  timestamp: (value) => typeof value === "string" && !Number.isNaN(Date.parse(value)),
  json: (value) => value !== undefined,
};

/** Why the column doesn't take the value, or undefined when it does. */
export function columnProblem(column: Column, value: unknown): string | undefined {
  if (value === null) {
    return column.required === true ? `Column ${column.name} is required.` : undefined;
  }
  if (!TYPE_CHECKS[column.type](value)) {
    return `Column ${column.name} must be a valid ${column.type}.`;
  }
  if (column.enum !== undefined && (typeof value !== "string" || !column.enum.includes(value))) {
    return `Column ${column.name} must be one of: ${column.enum.join(", ")}.`;
  }
  return undefined;
}
