// The threshold as a person types it. "1,000", "$1000" and "8%" each mean one thing. Anything that
// could mean two, such as "1,5", is asked for again.
import type { CheckStart } from "@dipper/core/browser";

export type Checkable = CheckStart["measures"][number];

/** The number to check against, or what is wrong with the text. Neither while there is none. */
export interface Threshold {
  readonly value?: number;
  readonly problem?: string;
}

/** Dollars or percent around a number, whose commas each stand before three digits. */
const TYPED = /^(?:-?\$? *|\$ *-)(?:(?:\d{1,3}(?:,\d{3})+|\d{1,15})(?:\.\d*)?|\.\d+) *%?$/u;

export const isPercent = (format: string | undefined): boolean => format === "percent";

/** What is wrong with the text, or undefined for a number in the measure's own unit. */
function problemIn(
  typed: string,
  { title, format }: Pick<Checkable, "title" | "format">,
): string | undefined {
  const percent = isPercent(format);
  if (!TYPED.test(typed)) {
    return percent
      ? "Type the threshold as a percentage, such as 2 or 2.5."
      : "Type the threshold as a number, such as 50 or 1,000.";
  }
  if (percent && typed.includes("$")) {
    return `${title} is a percentage. Type it as one, such as 2 or 2.5.`;
  }
  return !percent && typed.includes("%")
    ? `${title} isn’t a percentage. Type the number itself, such as 50 or 1,000.`
    : undefined;
}

/** What the person typed, as the measure holds it: 2.3 of a percent measure is 0.023. */
export function readThreshold(
  text: string,
  measure: Pick<Checkable, "title" | "format">,
): Threshold {
  const typed = text.trim().replace("−", "-");
  if (typed === "") {
    return {};
  }
  const problem = problemIn(typed, measure);
  if (problem !== undefined) {
    return { problem };
  }
  // Moves the point in the text. Dividing would round twice, and 2.3 / 100 isn't always 0.023.
  const digits = typed.replaceAll(/[$,% ]/gu, "");
  return { value: Number(isPercent(measure.format) ? `${digits}e-2` : digits) };
}
