// What segment.draft takes (concept/metrics.md#adding-a-segment), and the Cube segment it becomes.
// A segment is a filter saved in the Cube model under a name, such as orders from returning
// customers, so the same words mean the same rows everywhere.
import Type, { type Static } from "typebox";
import { nameOf } from "./draft.ts";
import { SEGMENT_FIELDS } from "./draft-fields.ts";
import type { Measure } from "../model/write.ts";

export const SegmentDraft = Type.Object(
  {
    ...SEGMENT_FIELDS.place,
    description: Type.String({
      minLength: 1,
      description: "Which rows the segment keeps, in the brand's words.",
    }),
    sql: Type.String({
      minLength: 1,
      maxLength: 2000,
      description:
        "One SQL condition over the cube's own columns that a row must meet, such as order_value > 200 AND NOT is_cancelled. It may name dimensions in braces, such as {status} = 'paid', never metrics. No subqueries, window functions, or other tables.",
    }),
    ...SEGMENT_FIELDS.words,
    ...SEGMENT_FIELDS.audience,
  },
  { additionalProperties: false },
);
export type SegmentDraft = Static<typeof SegmentDraft>;

/**
 * The Cube segment a draft becomes. `made_in_dipper` marks it as one Dipper may change later,
 * unlike a segment written in the model by hand.
 */
export function segmentOf(draft: SegmentDraft): Measure {
  const { title, description, sql, aliases, agent_note } = draft;
  return {
    name: nameOf(draft),
    title,
    description,
    sql,
    meta: {
      ...(aliases === undefined ? {} : { aliases }),
      ...(agent_note === undefined ? {} : { agent_note }),
      made_in_dipper: true,
    },
  };
}

/** A segment's stored draft: its definition, and who last changed it and when. */
export const SegmentDraftBody = Type.Object({
  ...SEGMENT_FIELDS.body,
  definition: SegmentDraft,
});
export type SegmentDraftBody = Static<typeof SegmentDraftBody>;
