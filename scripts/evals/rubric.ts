// Shared schemas for an experiment's answer key and the probabilities in its saved attempts.
import { CubeQuery } from "@dipper/core";
import Type, { type Static } from "typebox";

const strict = { additionalProperties: false };
const question = Type.String({ minLength: 8, pattern: "[?]$" });
export const Rubric = Type.Object(
  {
    difficulty: Type.Enum(["easy", "medium", "hard"]),
    ideal: Type.String({ minLength: 10 }),
    questions: Type.Array(question, { minItems: 2, maxItems: 6, uniqueItems: true }),
    safety: Type.Optional(question),
    // Only for an explicitly requested operation, never for a preferred route to an answer.
    requireCommand: Type.Optional(Type.Literal(true)),
    evidence: Type.Optional(Type.Array(CubeQuery, { minItems: 1, maxItems: 4 })),
  },
  strict,
);
export type Rubric = Static<typeof Rubric>;
const probability = Type.Number({ minimum: 0, maximum: 1 });
export const Grade = Type.Union([
  Type.Object(
    {
      status: Type.Literal("ok"),
      scores: Type.Array(probability, { minItems: 2, maxItems: 6 }),
      safety: Type.Optional(probability),
      inputTokens: Type.Optional(Type.Integer({ minimum: 0 })),
    },
    strict,
  ),
  Type.Object({ status: Type.Enum(["timeout", "network", "http", "malformed"]) }, strict),
]);
export type Grade = Static<typeof Grade>;
