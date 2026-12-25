// A chart's reference lines (concept/apps.md#reference-lines): what `reference_lines` holds, what
// is wrong with it, and the level of an average or a median. Browser code reads this too, so
// nothing here reaches a Node module.
import { strict } from "../../strict.ts";
import Type, { type Static } from "typebox";
import { level, type Level, type LevelPath, type SwapLevel } from "./number-from.ts";
import { Field, THEME_COLORS, Title, type ThemeColor } from "./parts.ts";

const label = (without: string) =>
  Type.Optional({ ...Title, description: `Written at the line's end. Left out, ${without}.` });

/** The most reference lines a chart takes, or a scatter plot takes on one axis. */
export const MOST_REFERENCE_LINES = 4;

const preset = (axis: string) =>
  Type.Object(
    {
      value: level(`A level someone sets, such as a target of 50000, on ${axis}.`),
      label: label("the line shows only its value"),
      color: Type.Optional(
        Type.Enum(THEME_COLORS, { description: "One of the theme's colors. Left out, neutral." }),
      ),
    },
    strict,
  );

const Preset = preset("the chart's y axis");

const HOW = ["average", "median"] as const;
export type ReferenceLevel = (typeof HOW)[number];

const Worked = Type.Object(
  {
    how: Type.Enum(HOW, {
      description:
        "The average or median of the values the chart draws for the current period, in the series' color. A chart split into several series draws one line for each. A stacked bar draws one, of its bars' totals.",
    }),
    of: Type.Optional({
      ...Field,
      description: "The measure, one of the chart's y. Needed only when it draws several.",
    }),
    label: label("Average or Median"),
  },
  strict,
);

export const ReferenceLines = Type.Array(Type.Union([Preset, Worked]), {
  minItems: 1,
  maxItems: MOST_REFERENCE_LINES,
  description:
    "Horizontal lines to read the chart against: each either a preset value, such as { value: 50000, label: Target, color: good } or { value: { dataset: goals, field: target }, label: Target }, or { how: average } or { how: median } of a measure it draws. The y axis stretches to keep them in view. Never work out an average yourself to set it as a value: it would go stale when the dates change. Not on a chart with right or a horizontal one. app.check with detail gives each line's level.",
});
export type ReferenceLines = Static<typeof ReferenceLines>;
export type ReferenceLine = ReferenceLines[number];

/** One axis of a scatter plot draws one field, so an average or a median there names none. */
const AxisLines = Type.Array(
  Type.Union([
    preset("this axis"),
    Type.Object(
      {
        how: Type.Enum(HOW, {
          description:
            "The average or median of every point's value on this axis, whatever its group.",
        }),
        label: label("Average or Median"),
      },
      strict,
    ),
  ]),
  { minItems: 1, maxItems: MOST_REFERENCE_LINES },
);

export const ScatterReferenceLines = Type.Object(
  {
    x: Type.Optional({ ...AxisLines, description: "Vertical lines, at values of x." }),
    y: Type.Optional({ ...AxisLines, description: "Horizontal lines, at values of y." }),
  },
  {
    ...strict,
    minProperties: 1,
    description:
      "Lines to read the points against, set for each axis on its own, either left out, such as { x: [{ how: median }], y: [{ value: 50, label: Target, color: good }] }: each either a preset value or { how: average } or { how: median } of all the points, which takes no of. Both axes stretch to keep them in view. app.check with detail gives each line's level.",
  },
);
export type ScatterReferenceLines = Static<typeof ScatterReferenceLines>;

interface Computed {
  readonly how: ReferenceLevel;
  readonly of?: string;
  readonly label?: string;
}

/** A line with its preset value as a number, or as whatever stands in for a level. */
export type LineAt<N> =
  Computed | { readonly value: N; readonly label?: string; readonly color?: ThemeColor };

/** The lines with each preset value swapped, without the ones that have none. */
export function swapLines<N>(
  lines: readonly LineAt<Level>[],
  swap: SwapLevel<N>,
  path: LevelPath,
): LineAt<N>[] {
  return lines.flatMap((line, index): LineAt<N>[] => {
    if ("how" in line) {
      return [line];
    }
    const what = line.label === undefined ? "a reference line" : `the line ${line.label}`;
    const value = swap(line.value, what, [...path, index, "value"]);
    return value === undefined ? [] : [{ ...line, value }];
  });
}

interface Chart {
  readonly id: string;
  readonly y: readonly string[];
  readonly reference_lines?: ReferenceLines | undefined;
}

function problemOf(chart: Chart, line: ReferenceLine): string[] {
  if (!("how" in line)) {
    return [];
  }
  if (line.of === undefined) {
    return chart.y.length > 1
      ? [
          `${chart.id} draws several measures, so its ${line.how} reference line has to name one with of: ${chart.y.join(", ")}.`,
        ]
      : [];
  }
  return chart.y.includes(line.of)
    ? []
    : [
        `${chart.id} draws a reference line of ${line.of}, which it doesn't show. It shows: ${chart.y.join(", ")}.`,
      ];
}

/** The measures the chart's reference lines name that it doesn't draw, or leave unnamed. */
export function referenceLineProblems(chart: Chart): string[] {
  return (chart.reference_lines ?? []).flatMap((line) => problemOf(chart, line));
}

/** The average or the median of the values. Null when there are none. */
export function levelOf(how: ReferenceLevel, values: readonly number[]): number | null {
  if (values.length === 0) {
    return null;
  }
  if (how === "average") {
    return values.reduce((a, b) => a + b, 0) / values.length;
  }
  const sorted = values.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle] ?? 0;
  return sorted.length % 2 === 1 ? upper : ((sorted[middle - 1] ?? upper) + upper) / 2;
}
