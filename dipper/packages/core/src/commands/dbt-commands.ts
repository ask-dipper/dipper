// dbt.draft, dbt.get, dbt.edit, and dbt.remove (concept/data-stack.md#changing-dbt-models): one set of
// commands for the client's dbt models, snapshots, and seeds. Each takes the kind and name that the
// draft.* commands take, and each kind brings its own fields, checks, and files.
import Type from "typebox";
import { defineCommand, type Context } from "../command.ts";
import { ModelName } from "../dbt/draft.ts";
import { Removed, removeUnread } from "../dbt/drop-relation.ts";
import { DbtEdit } from "../dbt/edit-draft.ts";
import { removalFiles } from "../dbt/remove.ts";
import { PASTE_CAP, SEED_FILE_CAP } from "../dbt/seed-csv.ts";
import { seedRemoval } from "../dbt/seed-files.ts";
import { snapshotRemoval } from "../dbt/snapshot-files.ts";
import type { RepoChange } from "../repo/files.ts";
import { editModel, ModelRead, readModel } from "./dbt-edit.ts";
import { editSeed, readSeed, SeedEdit, SeedEdited, SeedRead } from "./dbt-seed-edit.ts";
import { draftSeed, SeedDraftOutput, SeedGiven } from "./dbt-seed.ts";
import {
  editSnapshot,
  readSnapshot,
  SnapshotEdit,
  SnapshotEdited,
  SnapshotRead,
} from "./dbt-snapshot-edit.ts";
import { draftSnapshot, SnapshotDrafted, SnapshotDraftOutput } from "./dbt-snapshot.ts";
import { DbtDraftOutput, draftModel, ModelDrafted } from "./dbt.ts";
import { FOR_AUTHORS, ONLY } from "./roles.ts";

const MODEL_DRAFT =
  "kind dbt is a model. For an existing model or an open file-based draft, prefer dbt.get and dbt.edit; dbt.draft refuses to overwrite an open dbt.edit draft. It goes with the open drafts of the models it reads with ref(), all the way down: they are checked, previewed, and published with it, so a chain of new models, or a change across models, is drafted from the bottom and published from the top. Also returns the models and sources its SQL reads. The SQL is one select with safe dbt Jinja: {{ source('source', 'table') }}, {{ ref('model') }} or {{ ref('package', 'model') }}, {{ this }}, {{ config(...) }} without SQL hooks, nested macros, checked set values, bounded list and range loops, incremental and target conditions, and {# comments #}. Where Dipper Connectors builds the project (the client repo has client.yaml), a cleaned table is a model of its dbt package, read with {{ ref('stg_<source>__<table>') }}; a load's raw tables with no cleaned table, such as a Google Sheets tab, are read with the source() that source.declare returns once it has declared them. Dipper Connectors sorts models into layers by folder and name, and refuses one that breaks them: a mart (fct_ or dim_, in marts) reads staging, intermediate, and mart models, never a source() directly; a staging model is named stg_<source>__<table>, goes in the folder staging/<source>, and is the only kind that reads a source(); an intermediate model is named int_ and goes in intermediate. So a raw table that source.declare declared needs its own staging model drafted first, and the mart reads that with ref(). The first staging or intermediate model's draft also adds that layer's section to dbt_project.yml, and publishing commits it with the model. Unsafe Jinja builtins (such as run_query, env_var, adapter.*, or config SQL hooks), unsupported {% blocks %}, or a second statement is refused. Every column needs a description, a type, and a pii decision. Where Dipper Connectors builds the project (the client repo has client.yaml), the draft also declares what Dipper Connectors' model checks ask for: on every model, an owner (unless dbt_project.yml sets one for its folder), a grain (the description, unless given), and a key or noKeyReason; on a mart, also identity on each id column, temporal on each timestamp and date, and currency with an exact decimal type on each *_amount. A model the project has keeps its files, and only its own YAML entry changes.";

const SNAPSHOT_DRAFT =
  "kind dbt.snapshot is a YAML snapshot, which keeps each version of a record in a table it watches, such as a product's category and price over time, with when a build first saw each version. It watches a model, read with ref(), or a declared source table, read with source(); its key is the one column that names a record, and checkCols are the columns to compare: a change in one closes the record's version and opens a new one. Rows that leave the watched table are kept as they were. Every column takes its description and pii decision from the watched table's YAML, and columns gives those for the columns the YAML doesn't describe: a column left without either is refused, naming it. Where source.tables gives a cleaned table's columns a pii mark, that mark is the decision, so columns can leave pii out, or mark more columns, and a column the published snapshot has as personal stays so unless columns says pii false: a personal column left out of columns, or given pii false, is refused, naming it. A published snapshot keeps its key, its strategy, and the table it watches: a draft that changes them is refused, so make a new snapshot under another name; its columns to compare can change.";

const SEED_DRAFT = `kind dbt.seed is a seed: a small table someone hands Dipper as CSV to keep as given, such as a list of regions and their targets, which models then read with ref(). csv is the table's text, header row first: at most ${PASTE_CAP.toLocaleString("en-US")} characters pasted in a chat or sent by an AI model, or ${SEED_FILE_CAP.toLocaleString("en-US")} bytes from the CLI. For a CSV file the person attached to a message, give file, its ID, instead of csv: it holds up to ${SEED_FILE_CAP.toLocaleString("en-US")} bytes, and only its header and first rows ever reach you. columns gives each header name, in its order, a warehouse type, a description, and a pii decision. key, where some columns name one row, has dbt test that no two rows share them. Refused, naming the problem, for a header that doesn't match columns or isn't plain snake_case names, or a row with the wrong number of values. A header-only CSV with zero data rows is allowed because columns declares every type explicitly. Changing a published seed replaces its whole table: use dbt.edit instead to add or correct one row. Publishing writes seeds/<seed>.csv and the YAML beside it. Returns the YAML file in full, and the CSV's header, first rows, and counts.`;

export const dbtDraft = defineCommand({
  name: "dbt.draft",
  description: `Checks one of the client's own dbt models, snapshots, or seeds, new or changed, and saves it as its draft, replacing the draft it had. ${ONLY} The draft.* commands take the same kind and name. Returns the files publishing would write, whether the project has it already, and the draft's new version. A model, a snapshot, and a seed can't share a name. Where Dipper Connectors builds the project (the client repo has client.yaml), Dipper runs its rules check on the draft as it saves it, which parses the project and runs its model checks in seconds, beside any load. A draft that fails it is saved all the same, and rules comes back failed with dbt's error or every problem at once: fix them all and draft again before draft.check, which would stop at the same place. It builds nothing: draft.check does.\n\n${MODEL_DRAFT}\n\n${SNAPSHOT_DRAFT}\n\n${SEED_DRAFT}`,
  // Nothing reads a draft, and the person sees it before it is published, so the in-app agent
  // saves one without asking.
  guidance:
    "Before the first draft on a client Dipper Connectors builds, know its layers: a mart never reads source() directly. For a raw table source.declare declared, draft a staging model first, named stg_<source>__<table> with folder staging/<source>, that selects from the source() and renames and casts its columns; then draft the mart on {{ ref('stg_<source>__<table>') }}, and check, preview, and publish the mart, which carries the staging draft with it. For a table-materialized fact or time-series mart, end the final SELECT with ORDER BY on its primary date or timestamp column (and any common filter column after it) so the warehouse stores rows in date order for fast range queries; skip sorting on small dimension tables and views. Ask the person who owns the tables before the first draft unless a model in the project already takes its owner from dbt_project.yml, and give that owner on every draft. When rules comes back failed, the draft isn't ready: fix everything rules.fix names and draft again, without asking the person, before checking or saying it is done. Snapshots: Offer a snapshot when someone wants the history of a table over time, such as each product's category or price as it changes. Read the table with mart.get first for its columns, or source.tables for a cleaned table, and ask which column names one record and which columns to watch for changes. Never decide yourself whether a cleaned table's column is personal data: leave pii out where source.tables gives its mark, and ask the person where it gives none. Seeds: Offer a seed when someone hands over a small table to keep for later. For a table maintained in a spreadsheet, offer a Google Sheets load instead. To add or correct a seed row, use dbt.edit. For an attached CSV file, pass the ID its attached-file note names as file, never its rows as csv. Propose each column's type, description, and pii decision from the header and the first rows, and draft only once the person confirms them.",
  input: Type.Union([ModelDrafted, SnapshotDrafted, SeedGiven]),
  output: Type.Union([DbtDraftOutput, SeedDraftOutput, SnapshotDraftOutput]),
  effects: "write",
  draft: true,
  ...FOR_AUTHORS,
  run: async (input, context) => {
    switch (input.kind) {
      case "dbt":
        return draftModel(input, context);
      case "dbt.snapshot":
        return draftSnapshot(input, context);
      case "dbt.seed":
        return draftSeed(input, context);
    }
  },
});

const Named = Type.Object(
  {
    kind: Type.Union([Type.Literal("dbt"), Type.Literal("dbt.snapshot"), Type.Literal("dbt.seed")]),
    name: ModelName,
  },
  { additionalProperties: false },
);

export const dbtGet = defineCommand({
  name: "dbt.get",
  description: `Reads what dbt.edit changes. ${ONLY} kind dbt returns a model's published SQL and YAML files from the client repo (where present), and its open draft when it has one: the exact text dbt.edit replaces in, plus the draft's version, author, and timestamp. kind dbt.snapshot returns the published snapshot's YAML or SQL file, and its open draft's comparison columns. kind dbt.seed returns the published seed's columns, key and types from its YAML, its CSV's header, and how many rows it has, never the rows. draft.get shows the rest of an open snapshot or seed draft.`,
  input: Named,
  output: Type.Union([ModelRead, SnapshotRead, SeedRead]),
  effects: "read",
  ...FOR_AUTHORS,
  example: { kind: "dbt", name: "fct_orders" },
  run: async ({ kind, name }, context) => {
    switch (kind) {
      case "dbt":
        return readModel(name, context);
      case "dbt.snapshot":
        return readSnapshot(name, context);
      case "dbt.seed":
        return readSeed(name, context);
    }
  },
});

const MODEL_EDIT =
  "kind dbt changes an existing model, or an open dbt draft, by applying exact-match old -> new replacements to its SQL and/or YAML files, saving into the model's shared 'dbt' draft. Read the files first with dbt.get. SQL replacements apply before YAML ones; any failed replacement leaves the draft unchanged. Keep safe nested macros, set values (literals, checked calls or integer settings), non-nested loops over up to 100 literal values, tuples, records or range steps, loop indexes, upper/lower/trim on scalar locals and if/elif on is_incremental(), target.name/type or record field comparisons, or loop.first/last. Use literal names in ref/source, and a seed for configurable lists. Hooks, adapter calls, env_var and run_query are refused. Preserves comments, formatting, and YAML keys Dipper has no field for, while refusing edits to other models in a shared YAML file. Runs Dipper Connectors' dbt_rules check on save and chains with open model, seed, and snapshot drafts read via ref(). For one check and one publication of independent model drafts, set include on one open draft to the other models and versions you read with dbt.get. You can change just include on an open draft. Use dbt.draft to create a brand-new model or add a YAML file to a bare model.";

export const dbtEdit = defineCommand({
  name: "dbt.edit",
  description: `Changes part of an existing dbt model, SQL snapshot, or seed, or of its open draft, and saves the result as its draft. ${ONLY} Nothing is published: check, preview, and publish it with the draft.* commands, which take the same kind and name.\n\n${MODEL_EDIT}\n\nkind dbt.snapshot replaces the comparison columns of an existing SQL snapshot in its own file with a literal check_cols list, keeping its key, strategy, and query. Read it with dbt.get first. Change a YAML snapshot with dbt.draft, from what dbt.get returns.\n\nkind dbt.seed adds or updates one row without replacing the seed's table. Update takes exact match cells and replacement values; add takes every cell and, for a seed without a declared key, identity column names. Cell values are CSV strings. Returns a limited summary of the affected cells.`,
  guidance:
    "For a seed's row, use this instead of recreating the CSV. Never switch between update and add without asking. Ask for more matching columns if several rows match.",
  input: Type.Union([DbtEdit, SnapshotEdit, SeedEdit]),
  output: Type.Union([DbtDraftOutput, SeedEdited, SnapshotEdited]),
  effects: "write",
  draft: true,
  ...FOR_AUTHORS,
  run: async (input, context) => {
    switch (input.kind) {
      case "dbt":
        return editModel(input, context);
      case "dbt.snapshot":
        return editSnapshot(input, context);
      case "dbt.seed":
        return editSeed(input, context);
    }
  },
});

interface Removal {
  readonly noun: string;
  readonly files: (repoDir: string, name: string) => Promise<readonly RepoChange[]>;
}

const REMOVALS = {
  dbt: { noun: "dbt model", files: removalFiles },
  "dbt.snapshot": {
    noun: "dbt snapshot",
    files: async (repoDir, name) => [await snapshotRemoval(repoDir, name)],
  },
  "dbt.seed": { noun: "dbt seed", files: seedRemoval },
} as const satisfies Record<string, Removal>;

export const dbtRemove = defineCommand({
  name: "dbt.remove",
  description: `Removes one of the client's own dbt models, snapshots, or seeds, with its YAML entry, committed as the person. ${ONLY} Refused, naming them, while a model reads it with ref(), a snapshot watches it, or a cube is on it. A snapshot's history exists nowhere else, so Dipper asks the person first, naming when the history starts and how many rows it holds; a snapshot the project writes in SQL is removed only in the client repo. Once it's committed, Dipper starts Dipper Connectors' dbt_model_drop, which deletes its table in the warehouse, so nothing is left that the project doesn't build: drop is its run, which run.wait waits for. Where it didn't start, dropProblem says why and the table stays. Once the problem is fixed, dbt.cleanup retries a model's table cleanup without removing it again.`,
  input: Named,
  output: Type.Object({ name: Type.String(), ...Removed.properties }),
  effects: "write",
  starts: "run",
  ...FOR_AUTHORS,
  run: async ({ kind, name }, context: Context) => {
    const { noun, files } = REMOVALS[kind];
    const removed = await removeUnread(context, { name, noun }, async () =>
      files(context.repoDir, name),
    );
    return { result: { name, ...removed } };
  },
});
