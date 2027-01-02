// Number parsing and display shared by Edit menu boxes (reference lines and axis bounds).

import type { NumberFrom } from "@dipper/core/browser";

/** Commas each stand before three digits. Anything that could mean two numbers, as 1,5, is no number. */
const TYPED = /^[+-]?\$?\s*(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)\s*%?$/;

/** A number as a person types it, such as $50,000 or 12.5%, or undefined for anything else. */
export function parsed(typed: string): number | undefined {
  const trimmed = typed.trim();
  if (!TYPED.test(trimmed)) {
    return undefined;
  }
  const digits = trimmed.replace(/[$,%\s]/g, "");
  // Moves the point in the text, since dividing would round: 1.1 / 100 isn't 0.011.
  const value = Number(trimmed.endsWith("%") ? `${digits}e-2` : digits);
  return Number.isFinite(value) ? value : undefined;
}

/**
 * Parses a typed axis bound. On a percent axis, both `25` and `25%` mean `0.25`, since the box
 * already shows a `%` suffix, and dollars mean nothing.
 */
export function parseAxisBound(typed: string, percent: boolean): number | undefined {
  if (!percent) {
    return parsed(typed);
  }
  return typed.includes("$") ? undefined : parsed(`${typed.trim().replace(/%$/, "")}%`);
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
