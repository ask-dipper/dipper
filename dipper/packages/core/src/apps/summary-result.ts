import Type, { type Static } from "typebox";

// The last good answer stays visible when an update fails. A different filter or audience
// without a saved answer gets null, never a result from the previous view.
export const DynamicSummaryResult = Type.Object(
  {
    text: Type.Union([Type.String(), Type.Null()]),
    updatedAt: Type.Union([Type.String(), Type.Null()]),
    problem: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);
export type DynamicSummaryResult = Static<typeof DynamicSummaryResult>;
