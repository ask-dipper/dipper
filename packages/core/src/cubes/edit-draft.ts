// A cube's draft as its file would be (concept/metrics.md#changing-the-model): what cube.edit
// takes, what is stored, and how a replacement of the file's text is made.
import { createHash } from "node:crypto";
import Type, { type Static } from "typebox";
import { draftBody } from "../drafts/schemas.ts";
import { CommandError } from "../errors.ts";
import { MODEL_NAME } from "../metrics/names.ts";

const Replacement = Type.Object(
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

/** What cube.edit takes: the cube, and the replacements to make in its file, in order. */
export const CubeEdit = Type.Object({
  cube: Type.String({ pattern: MODEL_NAME, description: "The cube's name, such as orders." }),
  edits: Type.Array(Replacement, { minItems: 1, maxItems: 50 }),
});
export type CubeEdit = Static<typeof CubeEdit>;

/** The stored draft: the whole file as it would be, and the published file it started from. */
export const CubeEditDraft = Type.Object({
  cube: Type.String(),
  title: Type.String({ description: "The cube's title when the draft started." }),
  file: Type.String({ description: "The cube's file in the client repo." }),
  text: Type.String({ description: "The file's whole text as the draft has it." }),
  base: Type.String({ description: "A hash of the published file the draft started from." }),
});
export type CubeEditDraft = Static<typeof CubeEditDraft>;

export const CubeEditBody = draftBody(CubeEditDraft);
export type CubeEditBody = Static<typeof CubeEditBody>;

/** What tells one text of a file from another. */
export const hashOf = (text: string): string => createHash("sha256").update(text).digest("hex");

/** The text with each replacement made in order. Throws when one doesn't match exactly once. */
export function replaced(text: string, edits: CubeEdit["edits"]): string {
  return edits.reduce((now, { old, new: next }, index) => {
    // Every place it starts is counted, so text that overlaps itself isn't taken for one match.
    let found = 0;
    for (let at = now.indexOf(old); at !== -1; at = now.indexOf(old, at + 1)) {
      found += 1;
    }
    if (found !== 1) {
      throw new CommandError(
        "invalid_input",
        `Replacement ${String(index + 1)} is in the file ${found === 0 ? "nowhere" : `${String(found)} times`}, so the draft stays as it was. Give text that is there exactly once, as cube.get returns it.`,
      );
    }
    return now.replace(old, () => next);
  }, text);
}
