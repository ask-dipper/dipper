// A cube's draft as its file would be (concept/metrics.md#changing-the-model): what cube.edit
// takes, what is stored, and how a replacement of the file's text is made.
import Type, { type Static } from "typebox";
import { Replacement } from "../drafts/replacement.ts";
import { draftBody } from "../drafts/schemas.ts";
import { hashOf, replaced as replaceText } from "../drafts/text-edit.ts";
import { MODEL_NAME } from "../model/names.ts";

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

export { hashOf };

/** The text with each replacement made in order. Throws when one doesn't match exactly once. */
export const replaced = (text: string, edits: CubeEdit["edits"]): string =>
  replaceText(text, edits, { readCommand: "cube.get" });
