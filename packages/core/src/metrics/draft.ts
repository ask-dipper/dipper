// What metric.draft takes and draft.publish of a metric publishes
// (concept/metrics.md#adding-a-metric), and the Cube measure it becomes.
import Type, { type Static } from "typebox";
import { Better } from "../cube/schema.ts";
import { METRIC_FIELDS } from "./draft-fields.ts";
import type { Measure } from "../model/write.ts";
import { ICON_NAME } from "@dipper/contracts";
import { MEMBER_NAME } from "../model/names.ts";

/** Cube's aggregations, and `number` for a calculation over other metrics. */
const AGGREGATIONS = ["sum", "count", "count_distinct", "avg", "min", "max", "number"] as const;

export const MetricDraft = Type.Object(
  {
    ...METRIC_FIELDS.place,
    description: Type.String({
      minLength: 1,
      description:
        "What the number means, in the brand's words, for hover cards and the Metrics page.",
    }),
    type: Type.Enum(AGGREGATIONS, {
      description:
        "How rows become one number: sum, count, count_distinct, avg, min, or max of sql, or number for a calculation over other metrics.",
    }),
    sql: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: 2000,
        description:
          "One SQL expression in the warehouse's SQL. For an aggregation, what each row gives, over the cube's own columns: quantity * unit_price. count needs none. For number, the calculation, naming metrics in braces: {order_value} / NULLIF({count}, 0), or {margins.cost} for a joined cube's. An aggregation may name dimensions in braces, never metrics. No subqueries, window functions, or other tables.",
      }),
    ),
    filter: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: 2000,
        description:
          "A condition over the cube's own columns that a row must meet to count, such as NOT is_cancelled. Only when it is part of what the metric means. Not for type number.",
      }),
    ),
    format: Type.Enum(["number", "currency", "percent"], {
      description: "How the number is written.",
    }),
    better: Better,
    ...METRIC_FIELDS.words,
    icon: Type.Optional(Type.String({ pattern: ICON_NAME, description: "A Lucide icon's name." })),
    unlisted: Type.Optional(
      Type.Boolean({
        description:
          "Hide by default from the Metrics page, search, Home picker, and discover. Apps and queries can still read it.",
      }),
    ),
    copy_of: Type.Optional(
      Type.String({
        pattern: MEMBER_NAME,
        description:
          "The metric this one holds the same number as, such as sales.net_revenue, when it restates that number in a summary cube to be read beside the cube's other metrics. Set unlisted too, so people are offered the one metric. Never for a number that is filtered or calculated differently.",
      }),
    ),
    ...METRIC_FIELDS.audience,
  },
  { additionalProperties: false },
);
export type MetricDraft = Static<typeof MetricDraft>;

/** The metric's name: the one given, or the title in lowercase with underscores. */
export function nameOf({ name, title }: Pick<MetricDraft, "name" | "title">): string {
  return (
    name ??
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
  );
}

/**
 * The Cube measure a draft becomes. `made_in_dipper` marks it as one Dipper may change later,
 * unlike a metric written in the model by hand.
 */
export function measureOf(draft: MetricDraft): Measure {
  const {
    title,
    description,
    sql,
    type,
    format,
    filter,
    aliases,
    better,
    agent_note,
    icon,
    unlisted,
    copy_of,
  } = draft;
  return {
    name: nameOf(draft),
    title,
    description,
    ...(sql === undefined ? {} : { sql }),
    type,
    // Cube writes a measure with no format as a plain number.
    ...(format === "number" ? {} : { format }),
    ...(filter === undefined ? {} : { filters: [{ sql: filter }] }),
    meta: {
      ...(icon === undefined ? {} : { icon }),
      ...(aliases === undefined ? {} : { aliases }),
      better,
      ...(agent_note === undefined ? {} : { agent_note }),
      ...(unlisted === true ? { unlisted: true } : {}),
      ...(copy_of === undefined ? {} : { copy_of }),
      made_in_dipper: true,
    },
  };
}

/** A metric's stored draft: its definition, and who last changed it and when. */
export const MetricDraftBody = Type.Object({
  ...METRIC_FIELDS.body,
  definition: MetricDraft,
});
export type MetricDraftBody = Static<typeof MetricDraftBody>;
