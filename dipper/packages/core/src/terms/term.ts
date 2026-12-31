// A business term, which Dipper kept in the client repo before notes held such definitions. Only
// the import of them into notes uses it (history.ts).
import Type, { type Static } from "typebox";
import { Aliases, DeliveryFields, Title, Topics } from "../schema/document.ts";
import { strict } from "../strict.ts";

/** The longest a definition may be. */
export const MAX_DEFINITION = 40_000;

/** A term's id, which names its file, so it can't hold a path. */
export const TermId = Type.String({ pattern: "^[a-z][a-z0-9_]*$", maxLength: 200 });

export const Term = Type.Object(
  {
    id: TermId,
    title: Title,
    topics: Type.Optional(Topics),
    aliases: Type.Optional(Aliases),
    ...DeliveryFields,
    description: Type.String({ minLength: 1, maxLength: MAX_DEFINITION }),
  },
  strict,
);
export type Term = Static<typeof Term>;
