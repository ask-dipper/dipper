// A dimension's stored draft (concept/metrics.md#changing-the-model): one per name it would have,
// shared by everyone who may add to the model (drafts/versioned.ts).
import { draftStorage, fits } from "../drafts/stores.ts";
import type { Drafts } from "../drafts/versioned.ts";
import { DimensionDraftBody, fullName, type DimensionDraft } from "./draft.ts";

declare module "../drafts/stores.ts" {
  interface DraftBodies {
    dimension: DimensionDraftBody;
  }
}

export const DIMENSION_DRAFTS: Drafts<DimensionDraft> = {
  ...draftStorage("dimension", "dimension-drafts", fits(DimensionDraftBody)),
  nameOf: fullName,
};
