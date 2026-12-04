import type { DraftSummary } from "./versioned.ts";

export interface DraftPublishApproval {
  readonly guidance: string;
  readonly summary: DraftSummary;
}

/** What draft.publish's guidance says for most kinds. */
export const PREVIEWED =
  "Show the person the draft with draft.preview, then run draft.publish with the version it returns.";

/** A kind whose question says nothing of what its draft changes, or says it in its own words. */
export const unsummed = async (): Promise<undefined> => Promise.resolve(undefined);
