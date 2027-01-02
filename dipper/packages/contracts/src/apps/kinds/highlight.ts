// The rows and cells a table highlights (concept/apps.md#highlights): what `highlight` holds, what
// is wrong with it, and which rules a row meets. Browser code reads this too.
import { strict } from "../../strict.ts";
import Type, { type Static } from "typebox";
import type { QueryResult } from "../../cube/schema.ts";
import { NumberFrom, type SwapLevel } from "./number-from.ts";
import { Field, THEME_COLORS } from "./parts.ts";

type Row = QueryResult["rows"][number];

const When = Type.Object(
  {
    field: {
      ...Field,
      description: "The dataset column to test, which the table needn't show.",
    },
    op: Type.Enum(["equals", "notEquals", "gt", "gte", "lt", "lte"]),
    value: Type.Union([Type.String(), Type.Number(), Type.Boolean(), NumberFrom], {
      description:
        "What to compare the cell with. Numbers compare as numbers, and text and dates in order. Read a number from data with { dataset, field, row }, such as { dataset: goals, field: reorder_point }.",
    }),
  },
  strict,
);

/** A rule with its number typed, or as whatever stands in for one read from data. */
interface WhenAt<N> {
  readonly field: string;
  readonly op: Static<typeof When>["op"];
  readonly value: string | number | boolean | N;
}
type SettledWhen = WhenAt<number>;

const Rule = Type.Object(
  {
    when: When,
    cell: Type.Optional({
      ...Field,
      description: "The column to color. Left out, the whole row is colored.",
    }),
    color: Type.Enum(THEME_COLORS, {
      description: "One of the theme's colors, drawn in its pale shade behind the text.",
    }),
  },
  strict,
);

export const Highlight = Type.Array(Rule, {
  minItems: 1,
  maxItems: 20,
  description:
    "Colors the rows, or with cell single cells, that meet a condition on one field, such as [{ when: { field: inventory.days_left, op: lt, value: 14 }, color: bad }]. When several rules match, the last wins, and a cell's color shows over its row's. For a condition on more than one field, add a true-or-false column in a derived dataset's SQL and test it with equals true.",
});
export type Highlight = Static<typeof Highlight>;
export type HighlightColor = Highlight[number]["color"];

export interface RuleAt<N> {
  readonly when: WhenAt<N>;
  readonly cell?: string;
  readonly color: HighlightColor;
}

/** The rules with each number read from data swapped, without the ones that have none. */
export function swapHighlight<N>(
  rules: readonly RuleAt<NumberFrom>[],
  swap: SwapLevel<N>,
): RuleAt<N>[] {
  return rules.flatMap((rule, index): RuleAt<N>[] => {
    const { field, op, value } = rule.when;
    if (typeof value !== "object") {
      return [{ ...rule, when: { field, op, value } }];
    }
    const what = `the highlight on ${field}`;
    const now = swap(value, what, ["highlight", index, "when", "value"]);
    return now === undefined ? [] : [{ ...rule, when: { field, op, value: now } }];
  });
}

/** The dataset columns the rules test. */
export function highlightFields(highlight: Highlight | undefined): string[] {
  return (highlight ?? []).map((rule) => rule.when.field);
}

/** The cells the rules color. */
export function highlightCells(highlight: Highlight | undefined): string[] {
  return (highlight ?? []).flatMap((rule) => rule.cell ?? []);
}

/** A day alone, which stands for every time in it. */
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A time such as 2026-11-02T13:30:00.000 as its day, to compare with a day. */
const dayOf = (cell: string): string => cell.replace(/^(\d{4}-\d{2}-\d{2})T.*$/, "$1");

/** How a cell compares with the value: below 0 when smaller, 0 when equal. Undefined when unlike. */
function compare(cell: Row[string], value: SettledWhen["value"]): number | undefined {
  if (typeof cell === "number" && typeof value === "number") {
    return cell - value;
  }
  if (typeof cell === "string" && typeof value === "string") {
    const held = DAY.test(value) ? dayOf(cell) : cell;
    return held < value ? -1 : Number(held > value);
  }
  if (typeof cell === "boolean" && typeof value === "boolean") {
    return Number(cell) - Number(value);
  }
  return undefined;
}

const MEETS: Readonly<Record<SettledWhen["op"], (order: number) => boolean>> = {
  equals: (order) => order === 0,
  notEquals: (order) => order !== 0,
  gt: (order) => order > 0,
  gte: (order) => order >= 0,
  lt: (order) => order < 0,
  lte: (order) => order <= 0,
};

/** The column the row holds a field under: its own name, or a date's under its bucket. */
const columnIn = (row: Row, field: string): string =>
  Object.hasOwn(row, field)
    ? field
    : (Object.keys(row).find((name) => name.startsWith(`${field}.`)) ?? field);

/** Whether the row meets the condition. An empty cell, or one of another type, meets none. */
function meets(when: SettledWhen, row: Row): boolean {
  const order = compare(row[columnIn(row, when.field)] ?? null, when.value);
  return order !== undefined && MEETS[when.op](order);
}

/**
 * The colors a row's rules give it: the last matching rule's for the row, and for each cell a rule
 * names.
 */
export function highlightOf(
  highlight: readonly RuleAt<number>[],
  row: Row,
): {
  readonly row?: HighlightColor | undefined;
  readonly cells: Readonly<Record<string, HighlightColor>>;
} {
  const cells: Record<string, HighlightColor> = {};
  let whole: HighlightColor | undefined;
  for (const rule of highlight) {
    if (!meets(rule.when, row)) {
      continue;
    }
    if (rule.cell === undefined) {
      whole = rule.color;
    } else {
      cells[columnIn(row, rule.cell)] = rule.color;
    }
  }
  return { row: whole, cells };
}
