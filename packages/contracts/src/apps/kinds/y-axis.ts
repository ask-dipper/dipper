// A series chart's fixed value axis (concept/apps.md#components): its ends, and a scale it shares
// with other charts so they draw on one range. What `y_axis` holds, and what is wrong with it.
// Browser code reads this too, so nothing here reaches a Node module.
import Type, { type Static } from "typebox";
import { strict } from "../../strict.ts";
import { Name } from "./parts.ts";

const bounds = {
  min: Type.Optional(
    Type.Number({
      description: "The axis' low end, in place of the one fitted to the values, such as 0.",
    }),
  ),
  max: Type.Optional(
    Type.Number({
      description:
        "The axis' high end, in place of the one fitted to the values, such as 1 for a rate.",
    }),
  ),
};

export const AxisEnds = Type.Object(bounds, {
  ...strict,
  minProperties: 1,
  description:
    "Fixes one axis' ends, such as { min: 0, max: 1 } for a cumulative share or rate on a right axis.",
});
export type AxisEnds = Static<typeof AxisEnds>;

export const YAxis = Type.Object(
  {
    ...bounds,
    scale: Type.Optional({
      ...Name,
      description:
        "A name charts share to draw on one range, fitted to all their values, so their sizes compare at a glance, such as sales on two charts side by side. A min or max on any of them sets that end for all.",
    }),
  },
  {
    ...strict,
    minProperties: 1,
    description:
      "Fixes the chart's value axis, such as { min: 0, max: 1 } for a rate, or { scale: sales } on two charts side by side, so a chart with values ten times another's draws ten times as tall. Use a scale when someone wants charts compared at a glance. On a line chart with right, fixes the left axis' min and max only (no scale).",
  },
);
export type YAxis = Static<typeof YAxis>;

/** What a chart with value axes holds, as the checks read it. */
interface Fixed {
  readonly id: string;
  readonly right?: readonly string[] | undefined;
  readonly y_axis?: YAxis | undefined;
  readonly right_axis?: AxisEnds | undefined;
}

/** Checks that one axis' pinned min is strictly below its pinned max. */
export function axisEndsProblems(
  id: string,
  field: "y_axis" | "right_axis",
  axis: AxisEnds | undefined,
): string[] {
  if (axis === undefined) {
    return [];
  }
  const { min, max } = axis;
  return min !== undefined && max !== undefined && min >= max
    ? [`${id}'s ${field} sets min ${String(min)}, which isn't below its max ${String(max)}.`]
    : [];
}

/** A series chart's y_axis and right_axis: ends in order, scale only on one axis, right_axis only with right. */
export function yAxisProblems({ id, right, y_axis: axis, right_axis: rightAxis }: Fixed): string[] {
  return [
    ...axisEndsProblems(id, "y_axis", axis),
    ...axisEndsProblems(id, "right_axis", rightAxis),
    ...(right !== undefined && axis?.scale !== undefined
      ? [
          `${id} has a right axis, so its y_axis takes min and max only, not a shared scale. Remove right, or y_axis.scale.`,
        ]
      : []),
    ...(right === undefined && rightAxis !== undefined
      ? [`${id} has no right axis, so it takes no right_axis. Add right, or remove right_axis.`]
      : []),
  ];
}

const ENDS = ["min", "max"] as const;

/** The charts sharing each scale, by its name, in the order the app lists them. */
function scalesOf<C extends Fixed>(charts: readonly C[]): Map<string, C[]> {
  const scales = new Map<string, C[]>();
  for (const chart of charts) {
    const name = chart.y_axis?.scale;
    if (name !== undefined) {
      scales.set(name, [...(scales.get(name) ?? []), chart]);
    }
  }
  return scales;
}

/** Charts in one scale share its ends, so two can't set the same end differently or cross min/max. */
export function scaleProblems(charts: readonly Fixed[]): string[] {
  return [...scalesOf(charts)].flatMap(([name, members]) => {
    const conflicts = ENDS.flatMap((end) => {
      const setting = members.filter(({ y_axis: axis }) => axis?.[end] !== undefined);
      const values = setting.map(({ y_axis: axis }) => String(axis?.[end]));
      if (new Set(values).size < 2) {
        return [];
      }
      const ids = setting.map(({ id }) => id);
      return [
        `${ids.slice(0, -1).join(", ")} and ${ids.at(-1) ?? ""} share the scale ${name} but set its ${end} differently: ${values.slice(0, -1).join(", ")} and ${values.at(-1) ?? ""}. Set it the same on ${ids.length > 2 ? "each" : "both"}, or on one only.`,
      ];
    });
    if (conflicts.length > 0) {
      return conflicts;
    }
    const min = members.find(({ y_axis: axis }) => axis?.min !== undefined)?.y_axis?.min;
    const max = members.find(({ y_axis: axis }) => axis?.max !== undefined)?.y_axis?.max;
    return min !== undefined && max !== undefined && min >= max
      ? [`Scale ${name} sets min ${String(min)}, which isn't below its max ${String(max)}.`]
      : [];
  });
}
