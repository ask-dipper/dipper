// A new cube's stored draft (concept/metrics.md#adding-a-cube): one per cube, kept by the name the
// cube would have, and shared by everyone who may add cubes (drafts/versioned.ts).
import { draftStorage } from "../drafts/stores.ts";
import { Value } from "typebox/value";
import type { Drafts } from "../drafts/versioned.ts";
import { nameOf } from "../metrics/draft.ts";
import { AudienceDraftBody, type AudienceDraft } from "./audience-draft.ts";
import { CubeDraftBody, type CubeDraft } from "./draft.ts";
import { CubeEditBody, type CubeEditDraft } from "./edit-draft.ts";
import { isViewDraft, type ViewDraft, type ViewDraftBody } from "./view-draft.ts";
import { ViewEditBody, type ViewEditDraft } from "./view-edit-draft.ts";

declare module "../drafts/stores.ts" {
  interface DraftBodies {
    cube: CubeDraftBody;
    "cube.access": AudienceDraftBody;
    "cube.edit": CubeEditBody;
    "cube.view": ViewDraftBody;
    "cube.view.edit": ViewEditBody;
  }
}

function isCubeDraft(value: unknown): value is CubeDraftBody {
  return Value.Check(CubeDraftBody, value);
}

export const CUBE_DRAFTS: Drafts<CubeDraft> = {
  ...draftStorage("cube", "new-cubes", isCubeDraft),
  nameOf,
};

function isAudienceDraft(value: unknown): value is AudienceDraftBody {
  return Value.Check(AudienceDraftBody, value);
}

/** The drafts of who sees a cube the model has, one per cube, kept by the cube's name. */
export const AUDIENCE_DRAFTS: Drafts<AudienceDraft> = {
  ...draftStorage("cube.access", "cube-audiences", isAudienceDraft),
  nameOf: ({ cube }) => cube,
};

/** The drafts of Cube views, one per view, kept by the view's name. */
export const VIEW_DRAFTS: Drafts<ViewDraft> = {
  ...draftStorage("cube.view", "cube-views", isViewDraft),
  nameOf: ({ name }) => name,
};

function isCubeEdit(value: unknown): value is CubeEditBody {
  return Value.Check(CubeEditBody, value);
}

/** The drafts of cubes' files, one per cube, kept by the cube's name and saved by cube.edit. */
export const CUBE_EDIT_DRAFTS: Drafts<CubeEditDraft> = {
  ...draftStorage("cube.edit", "cube-edits", isCubeEdit),
  nameOf: ({ cube }) => cube,
  command: "cube.edit",
};

function isViewEdit(value: unknown): value is ViewEditBody {
  return Value.Check(ViewEditBody, value);
}

/** The drafts of views' files, one per view, kept by the view's name and saved by cube.view.edit. */
export const VIEW_EDIT_DRAFTS: Drafts<ViewEditDraft> = {
  ...draftStorage("cube.view.edit", "cube-view-edits", isViewEdit),
  nameOf: ({ view }) => view,
  command: "cube.view.edit",
};
