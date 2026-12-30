// What term.list returns, as a schema with no Node modules, so browser code can parse it too
// (concept/metrics.md#terms). file.ts reads the terms.
import Type, { type Static } from "typebox";
import { Aliases, Title, Topics } from "../schema/document.ts";
import { strict } from "../strict.ts";

/** The longest a definition may be. */
export const MAX_DEFINITION = 40_000;

/** A term's id, which names its file, so it can't hold a path. */
export const TermId = Type.String({
  pattern: "^[a-z][a-z0-9_]*$",
  maxLength: 200,
  description:
    "The term's id: lowercase letters, digits, and underscores, such as wholesale_account.",
});

export const Term = Type.Object(
  {
    id: TermId,
    title: Title,
    topics: Type.Optional(Topics),
    aliases: Type.Optional(Aliases),
    description: Type.String({
      minLength: 1,
      maxLength: MAX_DEFINITION,
      description: "What the word means to the brand, in Markdown.",
    }),
  },
  strict,
);
export type Term = Static<typeof Term>;
