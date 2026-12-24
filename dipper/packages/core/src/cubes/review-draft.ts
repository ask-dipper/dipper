// The draft of what is known of a cube's columns (concept/metrics.md#column-facts), as its commands
// take it, as it is stored, and as a preview tells it. No Node modules, so the Data page can parse
// draft.preview's result too.
import Type, { type Static } from "typebox";
import { draftBody } from "../drafts/schemas.ts";
import { ColumnFact } from "../model/column-facts.ts";
import { MODEL_NAME } from "../model/names.ts";

/** A column as a person reviews it. A null relates_to takes a recorded one off. */
const Reviewed = Type.Object(
  {
    ...ColumnFact.properties,
    relates_to: Type.Optional(Type.Union([ColumnFact.properties.relates_to, Type.Null()])),
  },
  { additionalProperties: false },
);

/** What a person says of a cube's columns: the cube, and each column they reviewed. */
export const ReviewDraft = Type.Object({
  cube: Type.String({
    pattern: MODEL_NAME,
    description: "The cube's name in queries, such as orders.",
  }),
  columns: Type.Array(Reviewed, {
    minItems: 1,
    maxItems: 100,
    description:
      "The columns reviewed. A column left out keeps what is recorded of it. For a column given, a field left out keeps its recorded value: unique false and relates_to null take one off.",
  }),
});
export type ReviewDraft = Static<typeof ReviewDraft>;

/** The stored draft: its definition, kept by the cube's name, and who last changed it and when. */
export const ReviewDraftBody = draftBody(ReviewDraft);
export type ReviewDraftBody = Static<typeof ReviewDraftBody>;

/** What a review, its preview, and a publish tell of the change. */
export const ReviewChange = Type.Object({
  name: Type.String({ description: "The cube's name in queries." }),
  file: Type.String({ description: "The cube file in the client repo that holds it." }),
  columns: Type.Array(
    Type.Object({
      ...ColumnFact.properties,
      was: Type.Union([ColumnFact, Type.Null()], {
        description: "What was recorded of the column before, or null when nothing was.",
      }),
    }),
    { description: "Each reviewed column, as the cube's file will hold it." },
  ),
  warnings: Type.Array(Type.String(), {
    description: "What to tell the person before they publish.",
  }),
});
export type ReviewChange = Static<typeof ReviewChange>;

/** What draft.preview returns: the change, what Cube counted, and the draft's version. */
export const ReviewPreviewResult = Type.Object({
  ...ReviewChange.properties,
  rows: Type.Number({ description: "The cube's rows, as Cube counts them." }),
  counts: Type.Array(
    Type.Object({
      name: Type.String(),
      filled: Type.Number({ description: "Rows where the column has a value." }),
      values: Type.Optional(
        Type.Number({
          description:
            "Distinct values, for a column recorded as unique. Fewer than filled means it repeats, and the review can't be published.",
        }),
      ),
    }),
    { description: "What Cube counted in each reviewed column. No value is ever returned." },
  ),
  version: Type.Integer({ description: "The version of the draft this is for." }),
});
export type ReviewPreviewResult = Static<typeof ReviewPreviewResult>;
