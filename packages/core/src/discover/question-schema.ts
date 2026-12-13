import Type, { type Static } from "typebox";
import { strict } from "../strict.ts";
import { Audience, Versioned } from "./share-schema.ts";
const Wording = Type.String({ pattern: "\\S", maxLength: 2000 });
const Required = Type.Array(Type.String({ minLength: 1, maxLength: 240 }), {
  uniqueItems: true,
  minItems: 1,
  maxItems: 40,
});
export const DraftQuestion = Type.Object(
  {
    text: Wording,
    requires: Required,
    intendedAudience: Type.String({ pattern: "\\S", maxLength: 300 }),
  },
  strict,
);
export type DraftQuestion = Static<typeof DraftQuestion>;
export const UpdateQuestion = Type.Object(
  {
    ...DraftQuestion.properties,
    ...Versioned.properties,
    confirmShared: Type.Optional(Type.Boolean()),
  },
  strict,
);
export type UpdateQuestion = Static<typeof UpdateQuestion>;
export const SavedQuestion = Type.Object(
  {
    ...DraftQuestion.properties,
    ...Versioned.properties,
    owner: Type.String(),
    audience: Audience,
  },
  strict,
);
export type SavedQuestion = Static<typeof SavedQuestion>;
export const QuestionView = Type.Object(
  {
    ...Versioned.properties,
    text: Wording,
    requires: Type.Array(Type.String()),
    requirements: Type.Array(Type.String()),
    ready: Type.Boolean(),
    canEdit: Type.Boolean(),
    author: Type.String(),
    audience: Type.String(),
    sharing: Type.Optional(Audience),
    intendedAudience: Type.Optional(Type.String()),
    sample: Type.Optional(Type.String()),
    missing: Type.Array(Type.String()),
  },
  strict,
);
export type QuestionView = Static<typeof QuestionView>;
