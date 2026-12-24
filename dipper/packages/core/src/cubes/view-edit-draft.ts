// A Cube view's draft as its file would be (concept/metrics.md#managing-cube-views), as
// cube.view.edit stores it. It changes a view a person wrote by hand, which cube.view.draft never
// replaces, and one made in Dipper.
import Type, { type Static } from "typebox";
import { draftBody, FILE_DRAFT } from "../drafts/schemas.ts";

/** The stored draft: the whole file as it would be, and the published file it started from. */
export const ViewEditDraft = Type.Object({ view: Type.String(), ...FILE_DRAFT });
export type ViewEditDraft = Static<typeof ViewEditDraft>;

export const ViewEditBody = draftBody(ViewEditDraft);
export type ViewEditBody = Static<typeof ViewEditBody>;
