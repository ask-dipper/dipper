// What a chart draws over its own series from any of the app's datasets (concept/apps.md
// #chart-layers): a line, a shaded range, or marked dates. Browser code reads this too, so nothing
// here reaches a Node module.
import { strict } from "../../strict.ts";
import Type, { type Static } from "typebox";
import { Field, Name, THEME_COLORS, Title } from "./parts.ts";

/** The most layers a chart takes. */
const MOST_LAYERS = 4;

const Layer = Type.Object(
  {
    dataset: Type.Optional({
      ...Name,
      description: "The dataset that holds it. Left out, the chart's own dataset.",
    }),
    label: {
      ...Title,
      description: "What it is, such as Forecast, for the legend and the tooltip.",
    },
    x: Type.Optional({
      ...Field,
      description:
        "Its column that lines up with the chart's x. Left out, the one with the same name, or else its first date column under a chart over time and its first column that isn't a number under any other.",
    }),
    line: Type.Optional({ ...Field, description: "A number column to draw as a dashed line." }),
    band: Type.Optional(
      Type.Object(
        { low: Field, high: Field },
        { ...strict, description: "Two number columns to shade between, such as a likely range." },
      ),
    ),
    markers: Type.Optional({
      ...Field,
      description:
        "A column whose text names what to mark above the chart on each row's date, such as the product that ran out. Only on a chart over time.",
    }),
    color: Type.Optional(
      Type.Enum(THEME_COLORS, {
        description:
          "One of the theme's colors for its line and band. Left out, the series' own when the chart draws one, or else neutral.",
      }),
    ),
  },
  strict,
);
export type Layer = Static<typeof Layer>;

export const Layers = Type.Array(Layer, {
  minItems: 1,
  maxItems: MOST_LAYERS,
  description:
    "Draws over the chart from any dataset in the app with a matching x, each with a line, a band, markers, or several of them: such as { dataset: forecast, label: Forecast, line: revenue, band: { low: low, high: high } } from a Python function, or { dataset: stockouts, label: Stockouts, markers: product } from a query. A line or a band has one row for each x, in the chart's own buckets, and can run past the chart's last date, as a forecast does. The legend says whether each is governed or Analysis. Not on a horizontal chart, one with right, or one with percent.",
});
export type Layers = Static<typeof Layers>;

/** The columns of its dataset that a layer names. */
export const layerFields = ({ x, line, band, markers }: Layer): string[] =>
  [x, line, band?.low, band?.high, markers].filter((field) => field !== undefined);

interface Chart {
  readonly id: string;
  readonly horizontal?: boolean | undefined;
  readonly percent?: boolean | undefined;
  readonly right?: readonly string[] | undefined;
  readonly layers?: Layers | undefined;
}

/** What is wrong with the chart's layers: each draws something, over one upright value axis. */
export function layerProblems({ id, horizontal, percent, right, layers }: Chart): string[] {
  if (layers === undefined) {
    return [];
  }
  const refused = [
    ...(horizontal === true ? ["horizontal"] : []),
    ...(percent === true ? ["percent"] : []),
    ...(right === undefined ? [] : ["right"]),
  ];
  return [
    ...refused.map(
      (name) => `${id} has ${name}, which draws no layers. Remove ${name}, or layers.`,
    ),
    ...layers
      .filter(({ line, band, markers }) => (line ?? band ?? markers) === undefined)
      .map(
        ({ label }) => `${id}'s layer ${label} draws nothing. Give it a line, a band, or markers.`,
      ),
  ];
}
