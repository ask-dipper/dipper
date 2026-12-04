// A dimension's stored draft (concept/metrics.md#changing-the-model): one per name it would have,
// shared by everyone who may add to the model (drafts/versioned.ts).
import { draftStorage } from "../drafts/stores.ts";
import { Value } from "typebox/value";
import type { Drafts } from "../drafts/versioned.ts";
import { DimensionDraftBody, fullName, type DimensionDraft } from "./draft.ts";

declare module "../drafts/stores.ts" {
  interface DraftBodies {
    dimension: DimensionDraftBody;
  }
}

function isDimensionDraft(value: unknown): value is DimensionDraftBody {
  return Value.Check(DimensionDraftBody, value);
}

export const DIMENSION_DRAFTS: Drafts<DimensionDraft> = {
  ...draftStorage("dimension", "dimension-drafts", isDimensionDraft),
  nameOf: fullName,
};
