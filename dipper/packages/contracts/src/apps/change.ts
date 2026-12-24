// A number's change against its comparison (concept/apps.md#components), as a KPI's pill and
// Home's tiles show it and as commands return it: how much, in percent or in points, and whether
// that is good or bad by the measure's direction. Browser code reads this too.
import Type, { type Static } from "typebox";
import type { Column } from "../cube/schema.ts";
import { formatNumber, type NumberFormat } from "./format.ts";

export const Change = Type.Object(
  {
    previous: Type.Number({ description: "The value it is compared with." }),
    amount: Type.Number({ description: "The value less the previous one, unrounded." }),
    text: Type.String({
      description:
        "The size of the change as the page writes it, without its direction: a percent of the previous value, such as 12.3%, or points for a percent, such as 1.4 pts.",
    }),
    direction: Type.Enum(["up", "down", "none"], {
      description: "none when the change is too small for the text to show.",
    }),
    verdict: Type.Enum(["good", "bad", "neutral"], {
      description:
        "good or bad by the measure's direction. neutral when it has none or nothing changed.",
    }),
  },
  { additionalProperties: false },
);
export type Change = Static<typeof Change>;

/** What a component sets over the model's column for a number: its direction and its format. */
interface AsSet {
  readonly better?: Column["better"];
  readonly format?: NumberFormat | undefined;
}

/**
 * The column as a component sets it: its direction, and a percent where its format says so, so
 * that its change is in points, as a percent metric's is.
 */
export function columnAsSet(column: Column, { better, format }: AsSet): Column {
  return {
    ...column,
    ...(better === undefined ? {} : { better }),
    ...(format?.style === "percent" ? { format: "percent" } : {}),
  };
}

/** Good or bad by the measure's direction; neither when it has none or nothing changed. */
function verdictOf(delta: number, better: Column["better"]): Change["verdict"] {
  if (delta === 0 || better === undefined) {
    return "neutral";
  }
  return delta > 0 === (better === "higher") ? "good" : "bad";
}

/** The change from the previous value, or null when there is none to show, as from 0. */
export function changeOf(
  column: Pick<Column, "format" | "better">,
  value: number | null | undefined,
  previous: number | null | undefined,
): Change | null {
  if (typeof value !== "number" || typeof previous !== "number" || previous === 0) {
    return null;
  }
  const amount = value - previous;
  // A percent's change is in points; any other measure's is a percent of the previous value.
  const text =
    column.format === "percent"
      ? `${(Math.abs(amount) * 100).toFixed(1)} pts`
      : formatNumber(Math.abs(amount / previous), "percent");
  // A change too small to show, such as "0%", counts as no change.
  const delta = /[1-9]/.test(text) ? amount : 0;
  return {
    previous,
    amount,
    text,
    direction: delta === 0 ? "none" : delta > 0 ? "up" : "down",
    verdict: verdictOf(delta, column.better),
  };
}
