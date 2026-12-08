// A cube's draft as its file would be (concept/metrics.md#changing-the-model): what cube.edit
// takes, what is stored, and how a replacement of the file's text is made.
import Type, { type Static } from "typebox";
import { Replacements } from "../drafts/replacement.ts";
import { draftBody, FILE_DRAFT } from "../drafts/schemas.ts";
import { hashOf } from "../drafts/text-edit.ts";
import { MODEL_NAME } from "../model/names.ts";

/** What cube.edit takes: the cube, and the replacements to make in its file, in order. */
export const CubeEdit = Type.Object({
  cube: Type.String({ pattern: MODEL_NAME, description: "The cube's name, such as orders." }),
  edits: Replacements,
});

/** The stored draft: the whole file as it would be, and the published file it started from. */
export const CubeEditDraft = Type.Object({ cube: Type.String(), ...FILE_DRAFT });
export type CubeEditDraft = Static<typeof CubeEditDraft>;

export const CubeEditBody = draftBody(CubeEditDraft);
export type CubeEditBody = Static<typeof CubeEditBody>;

export { hashOf };
