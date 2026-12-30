// What term.list returns, as a schema with no Node modules, so browser code can parse it too
// (concept/metrics.md#terms). file.ts reads the terms.
import Type, { type Static } from "typebox";
import { Aliases, DeliveryFields, Title, Topics } from "../schema/document.ts";
import { strict } from "../strict.ts";

/** The longest a definition may be. */
export const MAX_DEFINITION = 40_000;

/** Tells one version of the term's whole file from another, who may read it included. */
export const TermRevision = Type.String({
  pattern: "^[a-f0-9]{64}$",
  description:
    "Required when changing or removing a term that exists: the revision returned by term.list. Leave it out for a new term.",
});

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
    revision: Type.Optional(TermRevision),
    title: Title,
    topics: Type.Optional(Topics),
    aliases: Type.Optional(Aliases),
    ...DeliveryFields,
    description: Type.String({
      minLength: 1,
      maxLength: MAX_DEFINITION,
      description: "What the word means to the brand, in Markdown.",
    }),
  },
  strict,
);
export type Term = Static<typeof Term>;

const { audience, alwaysFor } = DeliveryFields;
const stays = "Left out, it stays as it is. Give null to clear it. Admins only.";

/** A term as term.publish takes it, where leaving out who gets it never widens that. */
export const TermInput = Type.Object(
  {
    ...Term.properties,
    audience: Type.Optional(
      Type.Union([audience, Type.Null()], { description: `Who may read it. ${stays}` }),
    ),
    alwaysFor: Type.Optional(
      Type.Union([alwaysFor, Type.Null()], {
        description: `Who always has it, among those who may read it. Needs activation: always. ${stays}`,
      }),
    ),
  },
  strict,
);
export type TermInput = Static<typeof TermInput>;
