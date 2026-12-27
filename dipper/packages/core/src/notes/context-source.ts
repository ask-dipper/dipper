// Where each thing context.assemble gathered came from (concept/business-context.md#assembled-context).
// The chat page checks it too, so nothing here reaches a Node module.
import Type, { type Static } from "typebox";
import { strict } from "../strict.ts";

export const Source = Type.Object(
  {
    kind: Type.Enum(["brief", "term", "event", "note"]),
    id: Type.String({ description: "The ID its own command reads it by." }),
    revision: Type.Optional(Type.String({ description: "The exact version of a note." })),
    label: Type.Optional(
      Type.String({ description: "Its title. A note has none, and its words are only in text." }),
    ),
    author: Type.Optional(
      Type.String({ description: "Who wrote the note, or added the event, by email." }),
    ),
    date: Type.Optional(
      Type.String({ description: "When the note was published, or the event added." }),
    ),
    corrects: Type.Optional(
      Type.Object(
        { id: Type.String(), revision: Type.String() },
        { ...strict, description: "The exact note version this note corrects." },
      ),
    ),
    replaced: Type.Optional(
      Type.Literal(true, {
        description: "Another note took this one's place. note.get names it.",
      }),
    ),
    corrected: Type.Optional(
      Type.Literal(true, {
        description: "Someone corrected this note version. note.get names the corrections.",
      }),
    ),
  },
  strict,
);
export type Source = Static<typeof Source>;

/** What the chat shows of what the agent read: the text it was given, and where it came from. */
export const ContextRead = Type.Object({
  text: Type.String(),
  sources: Type.Array(Source, { minItems: 1 }),
  /** Whether something was left out or shortened to fit. */
  more: Type.Boolean(),
});
export type ContextRead = Static<typeof ContextRead>;
