// Number parsing and display shared by Edit menu boxes (reference lines and axis bounds).

import type { NumberFrom } from "@dipper/core/browser";

const PLAIN_NUMBER = /^[+-]?\$?\s*(?:\d[\d,]*(?:\.\d*)?|\.\d+)\s*%?$/;
const PERCENT_NUMBER = /^[+-]?(?:\d[\d,]*(?:\.\d*)?|\.\d+)\s*%?$/;

/** A number as a person types it, such as $50,000 or 12.5%, or undefined for anything else. */
export function parsed(typed: string): number | undefined {
  const trimmed = typed.trim();
  if (!PLAIN_NUMBER.test(trimmed)) {
    return undefined;
  }
  const percent = trimmed.endsWith("%");
  const value = Number(trimmed.replace(/[$,%\s]/g, ""));
  if (!Number.isFinite(value)) {
    return undefined;
  }
  return percent ? value / 100 : value;
}

/**
 * Parses a typed axis bound. On a percent axis, both `25` and `25%` mean `0.25`, since the box
 * already shows a `%` suffix. On any other axis, uses `parsed` directly.
 */
export function parseAxisBound(typed: string, percent: boolean): number | undefined {
  const trimmed = typed.trim();
  if (trimmed === "") {
    return undefined;
  }
  if (!percent) {
    return parsed(trimmed);
  }
  if (!PERCENT_NUMBER.test(trimmed)) {
    return undefined;
  }
  const value = Number(trimmed.replace(/[,%\s]/g, ""));
  return Number.isFinite(value) ? Number((value / 100).toPrecision(12)) : undefined;
}

/** Where a number read from data comes from, in a box that a typed number replaces. */
export const fromWords = ({ dataset, field }: NumberFrom): string =>
  dataset === undefined ? `From ${field}` : `From ${field} in ${dataset}`;

/** Writes an axis bound for an input box: whole percents (without `%`) on a percent axis. */
export function formatAxisBound(value: number | undefined, percent: boolean): string {
  if (value === undefined) {
    return "";
  }
  return percent ? String(Number((value * 100).toPrecision(12))) : String(value);
}
