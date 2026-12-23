// The drafts of the client's own pipes (concept/connectors.md#the-draft): one per pipe, kept by its
// name, and shared by developers and Dipper's support account (drafts/versioned.ts).
import { draftStorage } from "../drafts/stores.ts";
import type { Drafts } from "../drafts/versioned.ts";
import { isPipeDraft, type PipeDraft, type PipeDraftBody } from "./schema.ts";

declare module "../drafts/stores.ts" {
  interface DraftBodies {
    "source.pipe": PipeDraftBody;
  }
}

export const PIPE_DRAFTS: Drafts<PipeDraft> = {
  ...draftStorage("source.pipe", "pipe-drafts", isPipeDraft),
  nameOf: ({ pipe }) => pipe,
};
