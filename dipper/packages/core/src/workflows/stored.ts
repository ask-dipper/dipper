// The drafts of workflows (concept/workflows.md#who-writes-them): one per name.
import { authoredDrafts, type Authored } from "../drafts/authored.ts";
import { draftStorage, fits } from "../drafts/stores.ts";
import { WorkflowDraftBody, type NamedWorkflow } from "./schema.ts";

declare module "../drafts/stores.ts" {
  interface DraftBodies {
    workflow: WorkflowDraftBody;
  }
}

const isBody = fits(WorkflowDraftBody);

export const workflowDrafts: Authored<NamedWorkflow> = authoredDrafts(
  draftStorage("workflow", "workflow-drafts", isBody),
  isBody,
);
