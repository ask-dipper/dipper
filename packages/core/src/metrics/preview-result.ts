// What draft.preview of a metric returns (concept/metrics.md#adding-a-metric), as schemas with no
// Node modules, so the chat can draw it too.
import Type, { type Static, type TNull, type TOptional, type TUnion } from "typebox";
import { QueryResult } from "../cube/schema.ts";

/** How many metrics a preview shows beside the new one. */
export const MOST_COMPARED = 2;

export const Span = Type.Object({ from: Type.String(), to: Type.String() });
export type Span = Static<typeof Span>;

/** A preview's numbers and the periods they cover, described in the preview's own words. */
type Rows = TUnion<[typeof QueryResult, TNull]>;
interface Numbers {
  readonly days: TOptional<typeof Span>;
  readonly months: TOptional<typeof Span>;
  readonly total: Rows;
  readonly byMonth: Rows;
}

export const numbersOf = (says: { readonly total: string; readonly byMonth: string }): Numbers => ({
  /** The last 30 completed days, which total covers. Left out for a cube with no date. */
  days: Type.Optional(Span),
  /** The last 12 completed months, which byMonth covers. Left out for a cube with no date. */
  months: Type.Optional(Span),
  total: Type.Union([QueryResult, Type.Null()], { description: says.total }),
  byMonth: Type.Union([QueryResult, Type.Null()], { description: says.byMonth }),
});

export const MetricPreview = Type.Object({
  name: Type.String({ description: "The metric's name in queries, such as orders.big_orders." }),
  title: Type.String({ description: "The name people would see." }),
  description: Type.String({ description: "What the author says the number means." }),
  sql: Type.Optional(Type.String({ description: "The metric's SQL as written." })),
  filter: Type.Optional(Type.String({ description: "The metric's filter as written." })),
  visibleTo: Type.Array(Type.String(), {
    description: "The groups that would query the metric. everyone alone when everyone would.",
  }),
  warnings: Type.Array(Type.String()),
  hidden: Type.Optional(
    Type.String({
      description: "Why there are no numbers: the person's groups wouldn't see the metric.",
    }),
  ),
  comparedWith: Type.Array(Type.String(), {
    description: "The existing metrics shown beside it, over the same periods.",
  }),
  ...numbersOf({
    total:
      "One row: each metric over the last 30 completed days, or over all time for a cube whose metrics aren't counted by a date. Null when hidden.",
    byMonth:
      "One row per month: each metric over the last 12 completed months. Null when hidden, or for a cube whose metrics aren't counted by a date.",
  }),
  before: Type.Optional(
    Type.Object(
      {
        total: QueryResult,
        byMonth: Type.Union([QueryResult, Type.Null()]),
      },
      {
        description:
          "For a draft that changes a metric the model already has: that metric as it is now, over the same periods as total and byMonth, so the person sees how the change moves the number. Left out for a new metric, when hidden, and when the person's groups can't query the metric as it is now.",
      },
    ),
  ),
});
export type MetricPreview = Static<typeof MetricPreview>;

/** A preview with the version of the draft its numbers are for. */
export const MetricPreviewResult = Type.Object({
  ...MetricPreview.properties,
  version: Type.Integer({ description: "The version of the draft these numbers are for." }),
});
export type MetricPreviewResult = Static<typeof MetricPreviewResult>;
