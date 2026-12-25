// The drafts of the workspace's functions (concept/functions.md#who-writes-them): one per name.
import { authoredDrafts, type Authored } from "../drafts/authored.ts";
import { draftStorage, fits } from "../drafts/stores.ts";
import { FunctionDraftBody, type FunctionDraft } from "./schema.ts";

declare module "../drafts/stores.ts" {
  interface DraftBodies {
    function: FunctionDraftBody;
  }
}

const isBody = fits(FunctionDraftBody);

export const functionDrafts: Authored<FunctionDraft> = authoredDrafts(
  draftStorage("function", "function-drafts", isBody),
  isBody,
);
