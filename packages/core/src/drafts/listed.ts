// What the app reads of the shared drafts of the model and the data stack
// (concept/interface.md#drafts-in-the-app), as schemas with no Node modules, so the browser can
// parse the draft.* commands' results too.
import Type, { type Static } from "typebox";

/** One row of draft.list, as every kind lists it. A kind's own fields beside these are kept. */
export const ListedDraft = Type.Object({
  kind: Type.String(),
  name: Type.String(),
  title: Type.Optional(Type.String()),
  by: Type.String({ description: "The email of whoever last changed the draft." }),
  at: Type.String({ description: "When they did, as an ISO time." }),
  version: Type.Integer(),
});
export type ListedDraft = Static<typeof ListedDraft>;

/** What draft.summary returns. */
export const DraftSummary = Type.Object({
  summary: Type.Union([Type.String(), Type.Null()], {
    description:
      "What publishing the draft would do, in Dipper's own words. Null when its kind says nothing of it, or the draft is no longer at the version read.",
  }),
});
export type DraftSummary = Static<typeof DraftSummary>;

/** What the app reads of what draft.publish and draft.discard return: the name it was kept by. */
export const DraftNamed = Type.Object({ name: Type.String() });
