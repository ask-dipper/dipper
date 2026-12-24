// Where the drafts of the client's dbt models, snapshots, and seeds are kept, apart from what each
// kind's drafts are (stored.ts), so the check of their names (names.ts) can read every kind's store.
import { draftStorage, fits } from "../drafts/stores.ts";
import { DbtDraftBody } from "./draft.ts";
import { ProjectDraftBody } from "./project.ts";
import { SeedDraftBody } from "./seed.ts";
import { SnapshotDraftBody } from "./snapshot.ts";

declare module "../drafts/stores.ts" {
  interface DraftBodies {
    dbt: DbtDraftBody;
    "dbt.snapshot": SnapshotDraftBody;
    "dbt.seed": SeedDraftBody;
    "dbt.project": ProjectDraftBody;
  }
}

export const DBT_STORAGE = draftStorage("dbt", "dbt-drafts", fits(DbtDraftBody));
export const SNAPSHOT_STORAGE = draftStorage(
  "dbt.snapshot",
  "dbt-snapshot-drafts",
  fits(SnapshotDraftBody),
);
export const SEED_STORAGE = draftStorage("dbt.seed", "dbt-seed-drafts", fits(SeedDraftBody));
export const PROJECT_STORAGE = draftStorage(
  "dbt.project",
  "dbt-project-drafts",
  fits(ProjectDraftBody),
);
