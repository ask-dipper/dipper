// A scatter plot's trendline (concept/apps.md#trendlines): what `trendline` holds, and what is
// wrong with it. Browser code reads this too, so nothing here reaches a Node module.
import { strict } from "../../strict.ts";
import Type, { type Static } from "typebox";

const HOW = ["linear", "logarithmic", "exponential", "moving_average"] as const;
export type TrendlineKind = (typeof HOW)[number];

/** How many points a moving average covers when the plot doesn't say. */
export const DEFAULT_WINDOW = 5;

export const Trendline = Type.Object(
  {
    how: Type.Enum(HOW, {
      description:
        "linear fits a straight line to the points, logarithmic a curve that flattens as x grows (every x must be above zero), exponential a curve that steepens (every y must be above zero), and moving_average averages y over a window of points in x order.",
    }),
    window: Type.Optional(
      Type.Integer({
        minimum: 2,
        maximum: 100,
        description: `How many points a moving_average covers. Left out, ${String(DEFAULT_WINDOW)}.`,
      }),
    ),
  },
  {
    ...strict,
    description:
      "One line through all the points, whatever their group, to show how y moves with x, such as { how: linear }. app.check says when it draws none, and with detail where it runs.",
  },
);
export type Trendline = Static<typeof Trendline>;

interface Plot {
  readonly id: string;
  readonly trendline?: Trendline | undefined;
}

/** A window set on a trendline that has none. */
export function trendlineProblems({ id, trendline }: Plot): string[] {
  return trendline?.window === undefined || trendline.how === "moving_average"
    ? []
    : [
        `${id}'s ${trendline.how} trendline has no window. Remove window, or make it a moving_average.`,
      ];
}
