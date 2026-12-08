// One exact-match text replacement for file-based drafts (cube.edit, dbt.edit). Kept free of
// Node built-ins so browser-reachable draft schemas can import it.
import Type, { type Static } from "typebox";

/** One exact-match text replacement to apply in order. */
export const Replacement = Type.Object(
  {
    old: Type.String({
      minLength: 1,
      description:
        "Text of the file as it is now, exactly, white space included. It must be there once, so take enough lines to tell it from the rest.",
    }),
    new: Type.String({ description: "What takes its place. Empty to remove it." }),
  },
  { additionalProperties: false },
);
export type Replacement = Static<typeof Replacement>;

/** The replacements one call makes in a file, in order. */
export const Replacements = Type.Array(Replacement, { minItems: 1, maxItems: 50 });
