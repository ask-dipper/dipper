import Type, { type Static } from "typebox";
import { strict } from "../strict.ts";
import { NoteInput, NoteTarget } from "./schema.ts";

const Detail = Type.String({ pattern: "\\S", maxLength: 2000 });
export const SuggestionId = Type.String({ pattern: "^suggestion:[0-9a-f-]{36}$" });
export const SuggestionKey = Type.Object({ id: SuggestionId }, strict);
export const Proposal = Type.Object(
  {
    proposed: NoteInput,
    reason: Detail,
    source: Detail,
    target: Type.Optional(Type.Object(NoteTarget, strict)),
  },
  strict,
);
export type Proposal = Static<typeof Proposal>;

export const Pending = Type.Object(
  {
    ...Proposal.properties,
    id: SuggestionId,
    owner: Type.String(),
    at: Type.String(),
  },
  strict,
);
export type Pending = Static<typeof Pending>;
export const Suggestion = Type.Object(
  {
    ...Proposal.properties,
    id: SuggestionId,
    at: Type.String(),
    audience: Type.String(),
    homeTitle: Type.String(),
    current: Type.Optional(NoteInput),
    conflict: Type.Boolean(),
  },
  strict,
);
export type Suggestion = Static<typeof Suggestion>;
export const Suggestions = Type.Array(Suggestion);
export const Approval = Type.Object(
  {
    id: SuggestionId,
    wording: NoteInput,
    audience: Type.String({ description: "The audience displayed by suggestion.get." }),
  },
  strict,
);
export type Approval = Static<typeof Approval>;
