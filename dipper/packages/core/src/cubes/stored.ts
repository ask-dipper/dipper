// A new cube's stored draft (concept/metrics.md#adding-a-cube): one per cube, kept by the name the
// cube would have, and shared by everyone who may add cubes (drafts/versioned.ts).
import { draftStorage, fits } from "../drafts/stores.ts";
import type { Drafts } from "../drafts/versioned.ts";
import { nameOf } from "../metrics/draft.ts";
import { AudienceDraftBody, type AudienceDraft } from "./audience-draft.ts";
import { CubeDraftBody, type CubeDraft } from "./draft.ts";
import { CubeEditBody, type CubeEditDraft } from "./edit-draft.ts";
import { ReviewDraftBody, type ReviewDraft } from "./review-draft.ts";
import { type ViewDraft, ViewDraftBody } from "./view-draft.ts";
import { ViewEditBody, type ViewEditDraft } from "./view-edit-draft.ts";

declare module "../drafts/stores.ts" {
  interface DraftBodies {
    cube: CubeDraftBody;
    "cube.access": AudienceDraftBody;
    "cube.edit": CubeEditBody;
    "cube.review": ReviewDraftBody;
    "cube.view": ViewDraftBody;
    "cube.view.edit": ViewEditBody;
  }
}

export const CUBE_DRAFTS: Drafts<CubeDraft> = {
  ...draftStorage("cube", "new-cubes", fits(CubeDraftBody)),
  nameOf,
};

/** The drafts of who sees a cube the model has, one per cube, kept by the cube's name. */
export const AUDIENCE_DRAFTS: Drafts<AudienceDraft> = {
  ...draftStorage("cube.access", "cube-audiences", fits(AudienceDraftBody)),
  nameOf: ({ cube }) => cube,
};

/** The reviews of what is known of a cube's columns, one per cube, saved by cube.review. */
export const REVIEW_DRAFTS: Drafts<ReviewDraft> = {
  ...draftStorage("cube.review", "cube-reviews", fits(ReviewDraftBody)),
  nameOf: ({ cube }) => cube,
  command: "cube.review",
};

/** The drafts of Cube views, one per view, kept by the view's name. */
export const VIEW_DRAFTS: Drafts<ViewDraft> = {
  ...draftStorage("cube.view", "cube-views", fits(ViewDraftBody)),
  nameOf: ({ name }) => name,
};

/** The drafts of cubes' files, one per cube, kept by the cube's name and saved by cube.edit. */
export const CUBE_EDIT_DRAFTS: Drafts<CubeEditDraft> = {
  ...draftStorage("cube.edit", "cube-edits", fits(CubeEditBody)),
  nameOf: ({ cube }) => cube,
  command: "cube.edit",
};

/** The drafts of views' files, one per view, kept by the view's name and saved by cube.view.edit. */
export const VIEW_EDIT_DRAFTS: Drafts<ViewEditDraft> = {
  ...draftStorage("cube.view.edit", "cube-view-edits", fits(ViewEditBody)),
  nameOf: ({ view }) => view,
  command: "cube.view.edit",
};
