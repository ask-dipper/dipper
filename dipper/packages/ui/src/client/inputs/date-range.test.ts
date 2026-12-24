import { describe, expect, it } from "bun:test";
import { datesText } from "./date-range-text.ts";
import {
  endsToday,
  formOf,
  ruleOf,
  withCompare,
  withToday,
  type DateRangeForm,
} from "./date-range.ts";

const TODAY = "2026-11-18";
const days = { operator: "in_last", count: 7, unit: "day" } as const;

function dates(form: DateRangeForm): string {
  const rule = ruleOf(form);
  return rule.ok ? datesText(rule.value, TODAY, "monday") : rule.missing;
}

describe("Include today", () => {
  it("is on for the last 7 days, and stays on when a comparison is added", () => {
    const form = formOf(days);
    expect(endsToday(form)).toBe(true);
    const compared = withCompare(form, "previous_period");
    expect(endsToday(compared)).toBe(true);
    expect(ruleOf(compared)).toEqual({
      ok: true,
      value: { ...days, compare: "previous_period", includeToday: true },
    });
    expect(dates(compared)).toBe(dates(form));
  });

  it("is off for a saved comparison that stops at yesterday, which opens unchanged", () => {
    const saved = { ...days, compare: "previous_period" } as const;
    const form = formOf(saved);
    expect(endsToday(form)).toBe(false);
    expect(ruleOf(form)).toEqual({ ok: true, value: saved });
    expect(dates(withToday(form, true))).toBe(dates(formOf(days)));
  });

  it("turned off, ends with the last completed period", () => {
    expect(ruleOf(withToday(formOf(days), false))).toEqual({
      ok: true,
      value: { ...days, completed: true },
    });
  });

  it("stays off when a comparison is added to completed periods", () => {
    const form = withCompare(formOf({ ...days, completed: true }), "previous_period");
    expect(ruleOf(form)).toEqual({
      ok: true,
      value: { ...days, completed: true, compare: "previous_period" },
    });
  });
});
