// What draft.preview of a segment returns (concept/metrics.md#adding-a-segment), as schemas with
// no Node modules, so the chat can draw it too.
import Type, { type Static } from "typebox";
import { QueryResult } from "../cube/schema.ts";
import { MetricPreviewResult, Span } from "./metric-preview-result.ts";

export const SegmentPreview = Type.Object({
  name: Type.String({ description: "The segment's name in queries, such as orders.big_orders." }),
  title: Type.String({ description: "The name people would see." }),
  description: Type.String({ description: "Which rows the author says the segment keeps." }),
  sql: Type.String({ description: "The segment's condition as written." }),
  visibleTo: Type.Array(Type.String(), {
    description: "The groups that would query the segment. everyone alone when everyone would.",
  }),
  warnings: Type.Array(Type.String()),
  hidden: Type.Optional(
    Type.String({
      description: "Why there are no numbers: the person's groups wouldn't see the segment.",
    }),
  ),
  /** The last 30 completed days the numbers cover. Left out for a cube with no date. */
  days: Type.Optional(Span),
  metrics: Type.Array(Type.String(), {
    description: "The cube's metrics the numbers are of: its count of rows first, when it has one.",
  }),
  matched: Type.Union([QueryResult, Type.Null()], {
    description: "One row: each metric over the rows the segment keeps. Null when hidden.",
  }),
  all: Type.Union([QueryResult, Type.Null()], {
    description: "One row: each metric over every row, for the same days. Null when hidden.",
  }),
  share: Type.Union([Type.Number(), Type.Null()], {
    description:
      "The part of the cube's rows the segment keeps, from 0 to 1, by the cube's count of every row, or by its first count, with that count's own filter, when none counts every row. Null when hidden, when the cube has no count, or when it has no rows.",
  }),
});
export type SegmentPreview = Static<typeof SegmentPreview>;

/** A preview with the version of the draft its numbers are for. */
export const SegmentPreviewResult = Type.Object({
  ...SegmentPreview.properties,
  version: Type.Integer({ description: "The version of the draft these numbers are for." }),
});
export type SegmentPreviewResult = Static<typeof SegmentPreviewResult>;

/**
 * A draft's preview as the chat keeps it: a new metric's or a new segment's. Only a segment's
 * says which rows it matched.
 */
export const DraftPreview = Type.Union([MetricPreviewResult, SegmentPreviewResult]);
export type DraftPreview = Static<typeof DraftPreview>;
