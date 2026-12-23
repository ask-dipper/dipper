// Where the drafts of the client's dbt models, snapshots, and seeds are kept, apart from what each
// kind's drafts are (stored.ts), so the check of their names (names.ts) can read every kind's store.
import { draftStorage } from "../drafts/stores.ts";
import { isDbtDraft, type DbtDraftBody } from "./draft.ts";
import { isProjectDraft, type ProjectDraftBody } from "./project.ts";
import { isSeedDraft, type SeedDraftBody } from "./seed.ts";
import { isSnapshotDraft, type SnapshotDraftBody } from "./snapshot.ts";

declare module "../drafts/stores.ts" {
  interface DraftBodies {
    dbt: DbtDraftBody;
    "dbt.snapshot": SnapshotDraftBody;
    "dbt.seed": SeedDraftBody;
    "dbt.project": ProjectDraftBody;
  }
}

export const DBT_STORAGE = draftStorage("dbt", "dbt-drafts", isDbtDraft);
export const SNAPSHOT_STORAGE = draftStorage(
  "dbt.snapshot",
  "dbt-snapshot-drafts",
  isSnapshotDraft,
);
export const SEED_STORAGE = draftStorage("dbt.seed", "dbt-seed-drafts", isSeedDraft);
export const PROJECT_STORAGE = draftStorage("dbt.project", "dbt-project-drafts", isProjectDraft);
