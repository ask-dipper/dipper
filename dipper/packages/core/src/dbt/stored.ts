// The drafts of the client's own dbt models (concept/data-stack.md#changing-dbt-models),
// snapshots (concept/data-stack.md#snapshots), and seeds (concept/data-stack.md#seeds): one per
// model, snapshot, or seed, kept by its name, and shared by developers and Dipper's support account
// (drafts/versioned.ts). Each is saved only under a name no other kind has (names.ts).
import type { Drafts } from "../drafts/versioned.ts";
import type { StoredDbtDraft } from "./draft.ts";
import { mustBeFreeName } from "./names.ts";
import { PROJECT_DRAFT, type ProjectDraft } from "./project.ts";
import type { SeedDraft } from "./seed.ts";
import type { StoredSnapshot } from "./snapshot.ts";
import { DBT_STORAGE, PROJECT_STORAGE, SEED_STORAGE, SNAPSHOT_STORAGE } from "./storage.ts";

export const DBT_DRAFTS: Drafts<StoredDbtDraft> = {
  ...DBT_STORAGE,
  nameOf: ({ model }) => model,
  beforeSave: async (context, name) => mustBeFreeName(context, "model", name),
};

/** The drafts of the client's dbt snapshots: one per snapshot, kept by its name. */
export const SNAPSHOT_DRAFTS: Drafts<StoredSnapshot> = {
  ...SNAPSHOT_STORAGE,
  nameOf: ({ snapshot }) => snapshot,
  beforeSave: async (context, name) => mustBeFreeName(context, "snapshot", name),
};

/** The drafts of the client's dbt seeds: one per seed, kept by its name. */
export const SEED_DRAFTS: Drafts<SeedDraft> = {
  ...SEED_STORAGE,
  nameOf: ({ seed }) => seed,
  beforeSave: async (context, name) => mustBeFreeName(context, "seed", name),
};

/** The one draft of the dbt project's own files: macros, tests, dbt_project.yml, packages.yml. */
export const PROJECT_DRAFTS: Drafts<ProjectDraft> = {
  ...PROJECT_STORAGE,
  command: "dbt.project.edit",
  nameOf: () => PROJECT_DRAFT,
};
