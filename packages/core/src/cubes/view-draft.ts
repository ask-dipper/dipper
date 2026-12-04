import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { MODEL_NAME, SOURCE_NAME } from "../metrics/names.ts";

export const ViewName = Type.String({
  pattern: MODEL_NAME,
  description: "The Cube view's name in queries.",
});
const Field = Type.Object(
  {
    name: Type.String({ pattern: MODEL_NAME, description: "The source field's short name." }),
    alias: Type.Optional(
      Type.String({ pattern: MODEL_NAME, description: "The name to use in the view instead." }),
    ),
  },
  { additionalProperties: false },
);

export const ViewDraft = Type.Object(
  {
    name: ViewName,
    title: Type.String({ minLength: 1 }),
    description: Type.String({ minLength: 1 }),
    groups: Type.Array(Type.String(), {
      minItems: 1,
      uniqueItems: true,
      description: "Each group must already be able to query every selected field.",
    }),
    paths: Type.Array(
      Type.Object(
        {
          path: Type.String({
            pattern: SOURCE_NAME,
            description:
              "For one fact, name it first and then paths from it such as sales.products.suppliers. With multi_fact, name the fact cubes first, then the shared dimension cubes; use standalone cube names.",
          }),
          fields: Type.Array(Field, { minItems: 1 }),
        },
        { additionalProperties: false },
      ),
      { minItems: 1 },
    ),
    multi_fact: Type.Optional(
      Type.Object(
        {
          facts: Type.Optional(
            Type.Integer({
              minimum: 2,
              maximum: 10,
              description:
                "How many of the paths, from the first, are fact cubes. Left out, the first two are.",
            }),
          ),
          measures: Type.Optional(
            Type.Array(
              Type.Object(
                {
                  name: Type.String({ pattern: MODEL_NAME }),
                  description: Type.String({ minLength: 1 }),
                  sql: Type.String({
                    minLength: 1,
                    maxLength: 1000,
                    description:
                      "A calculation over the facts' selected measures, each named in braces by its name in the view, using its alias when set. For example 1.0 * COALESCE({orders_count}, 0) / NULLIF({visits_count}, 0) for a rate, {revenue} / NULLIF({spend}, 0) for a return on spend, or {gross} - {refunds}. Numbers, arithmetic, and functions such as COALESCE, NULLIF, ROUND, and CASE; no columns.",
                  }),
                  format: Type.Optional(
                    Type.Enum(["number", "currency", "percent"], {
                      description: "How to show it. Left out, a plain number.",
                    }),
                  ),
                },
                { additionalProperties: false },
              ),
              { minItems: 1, maxItems: 20 },
            ),
          ),
        },
        {
          additionalProperties: false,
          description:
            "Combine two or more facts at query time, with optional measures calculated across them.",
        },
      ),
    ),
  },
  { additionalProperties: false },
);
export type ViewDraft = Static<typeof ViewDraft>;

export const ViewDraftBody = Type.Object({
  name: ViewName,
  definition: ViewDraft,
  by: Type.String(),
  at: Type.String(),
});
export type ViewDraftBody = Static<typeof ViewDraftBody>;
export function isViewDraft(value: unknown): value is ViewDraftBody {
  return Value.Check(ViewDraftBody, value);
}
