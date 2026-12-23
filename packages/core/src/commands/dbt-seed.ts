// dbt.seed.draft and dbt.seed.remove, and a seed's kind of the draft.* commands
// (concept/data-stack.md#seeds). A draft holds one of the client's
// dbt seeds, new or changed: a small table someone hands Dipper as CSV to keep as given, and the
// YAML that gives each column its type, description, and pii decision. It goes the way a model's
// draft does (dbt.ts): Pipelines' rules check as it is saved, and its dbt_check, which builds the
// whole project, when asked, under the seed's name.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { defineCommand, type Context } from "../command.ts";
import { mustBeFreeName } from "../dbt/names.ts";
import { Previewed } from "../dbt/previewed.ts";
import { previewCsv } from "../dbt/csv-preview.ts";
import { PASTE_CAP, SEED_FILE_CAP, type Summary } from "../dbt/seed-csv.ts";
import { columnChanges, compareCsv } from "../dbt/seed-diff.ts";
import { SeedDrafted, SeedDraftBody, SeedName, type SeedDraft } from "../dbt/seed.ts";
import { publishedSeed, seedFilesOf, seedRemoval, type SeedFiles } from "../dbt/seed-files.ts";
import { SEED_DRAFTS } from "../dbt/stored.ts";
import { ReadVersion, Version } from "../drafts/schemas.ts";
import { PREVIEWED, readDraft, unsummed } from "../drafts/versioned.ts";
import { CommandError } from "../errors.ts";
import { DBT_CHECKS, dbtCheckOf, saveRuled } from "../dbt/draft-checks.ts";
import { developerKept } from "../drafts/checks.ts";
import { previewed } from "../dbt/publish.ts";
import { removableKind } from "./dbt-kind.ts";
import { RulesResult } from "../dbt/rules-check.ts";
import type { DraftStep, KeptKind } from "../drafts/kind.ts";
import { feedsModel } from "../surface.ts";
import { FOR_AUTHORS, ONLY } from "./roles.ts";

const Kept = Type.Object({ ...SeedDraftBody.properties, version: Version });

/** A table without its every row: its header, its first rows, and how many rows and columns. */
const TableSummary = Type.Object({
  header: Type.Array(Type.String(), { description: "The names in its header row." }),
  firstRows: Type.Array(Type.Array(Type.String()), { description: "Its first ten rows." }),
  rows: Type.Integer({ description: "How many rows it has, besides the header." }),
  columns: Type.Integer({ description: "How many columns it has." }),
});

/** A file with its whole text. */
const WholeFile = Type.Object({
  file: Type.String({ description: "The file's path in the client repo." }),
  text: Type.String({ description: "The file's whole text as publishing would write it." }),
});

/**
 * The draft's table: pasted text, or the text of a file the person attached in this conversation,
 * with its ID. Throws invalid_input for both or neither, and not_found for a file that isn't theirs
 * in this conversation, so another person's or conversation's ID reads nothing.
 */
async function tableOf(
  context: Context,
  { csv, file }: { readonly csv: string | undefined; readonly file: string | undefined },
): Promise<{ csv: string; file?: string }> {
  if (file === undefined) {
    if (csv === undefined) {
      throw new CommandError("invalid_input", BOTH);
    }
    mustFitSurface(context, csv);
    return { csv };
  }
  if (csv !== undefined) {
    throw new CommandError("invalid_input", BOTH);
  }
  const conversation = context.origin?.conversation;
  const attached =
    conversation === undefined
      ? undefined
      : await context.attachedFiles?.read(file, { conversation, person: context.person.email });
  if (attached === undefined) {
    throw new CommandError(
      "not_found",
      `There is no attached file ${file} in this conversation. Ask the person to attach the CSV file to a message here.`,
    );
  }
  return { csv: attached.text, file };
}

/**
 * Refuses text too long to pass through an AI model where one wrote it. The CLI and the web app
 * send as much as a file holds.
 */
function mustFitSurface(context: Context, csv: string): void {
  if (feedsModel(context.surface) && csv.length > PASTE_CAP) {
    throw new CommandError(
      "invalid_input",
      `The CSV is ${csv.length.toLocaleString("en-US")} characters, over ${PASTE_CAP.toLocaleString("en-US")}, the most a seed takes as text here. Ask the person to attach the CSV file to a message in Dipper's chat, or to draft the seed from the CLI.`,
    );
  }
}

const BOTH =
  "Give the table one way: csv, the table's text, or file, the ID of a CSV file attached to a message.";

export const dbtSeedDraft = defineCommand({
  name: "dbt.seed.draft",
  description: `Checks one of the client's dbt seeds, new or changed, and saves it as that seed's draft, replacing the draft it had. A seed is a small table someone hands Dipper as CSV to keep as given, such as a list of regions and their targets, which models then read with ref(). ${ONLY} csv is the table's text, header row first: at most ${PASTE_CAP.toLocaleString("en-US")} characters pasted in a chat or sent by an AI model, or ${SEED_FILE_CAP.toLocaleString("en-US")} bytes from the CLI. For a CSV file the person attached to a message, give file, its ID, instead of csv: it holds up to ${SEED_FILE_CAP.toLocaleString("en-US")} bytes, and only its header and first rows ever reach you. columns gives each header name, in its order, a warehouse type, a description, and a pii decision. key, where some columns name one row, has dbt test that no two rows share them. Refused, naming the problem, for a header that doesn't match columns or isn't plain snake_case names, or a row with the wrong number of values. A header-only CSV with zero data rows is allowed because columns declares every type explicitly. Changing a published seed replaces its whole table: use dbt.seed.edit instead to add or correct one row. Publishing writes seeds/<seed>.csv and the YAML beside it. Returns the YAML file in full, the CSV's header, first rows, and counts, whether the project has the seed already, and the draft's new version. A seed can't share a name with a model or a snapshot. Where Pipelines builds the project (the client repo has client.yaml), Dipper runs Pipelines' rules check on the draft as it saves it, as dbt.draft does: a draft that fails it is saved all the same, and rules.fix says what to change before drafting again. It doesn't load the seed: draft.check does.`,
  guidance:
    "Offer a seed when someone hands over a small table to keep for later. For a table maintained in a spreadsheet, offer a Google Sheets load instead. To add or correct a seed row, use dbt.seed.edit. For an attached CSV file, pass the ID its attached-file note names as file, never its rows as csv. Propose each column's type, description, and pii decision from the header and the first rows, and draft only once the person confirms them.",
  input: Type.Object(
    { ...SeedDrafted.properties, version: ReadVersion },
    { additionalProperties: false },
  ),
  output: Type.Object({
    seed: Type.String(),
    changes: Type.Boolean({
      description: "True when the project has the seed, so publishing replaces its table.",
    }),
    files: Type.Array(WholeFile, { description: "The YAML file publishing would write." }),
    table: Type.Object(
      {
        file: Type.String({ description: "The CSV file's path in the client repo." }),
        ...TableSummary.properties,
      },
      { description: "The CSV publishing would write, without its every row." },
    ),
    version: Version,
    rules: Type.Optional(RulesResult),
  }),
  effects: "write",
  // Nothing reads a draft, and the person sees it before it is published, so the in-app agent
  // saves one without asking.
  draft: true,
  ...FOR_AUTHORS,
  run: async ({ version: expected, csv: pasted, file, ...rest }, context) => {
    const draft = { ...rest, ...(await tableOf(context, { csv: pasted, file })) };
    const { seed } = draft;
    // Refused here before Pipelines' rules run; saving checks again under the repo lock.
    await mustBeFreeName(context, "seed", seed);
    const { csv, yaml, files, table, changes } = await seedFilesOf(context.repoDir, draft);
    const saved = await saveRuled(context, SEED_DRAFTS, { name: seed, files, draft, expected });
    const summary = { file: csv.file, ...table.summary };
    return { result: { seed, changes, files: [yaml], table: summary, ...saved } };
  },
});

const SeedNamed = Type.Object({ seed: SeedName }, { additionalProperties: false });

const storedKept = developerKept({
  approval: { guidance: PREVIEWED, summary: unsummed },
  drafts: SEED_DRAFTS,
  key: "seed",
  singular: "dbt seed",
  batchable: "dbt",
  Named: SeedNamed,
  Kept: Type.Object({
    ...Kept.properties,
    definition: SeedDrafted,
    table: Type.Optional(
      Type.Object(TableSummary.properties, {
        description:
          "A table from an attached file, or one too long to paste, without its every row, in place of its text in the definition.",
      }),
    ),
  }),
  checking: DBT_CHECKS,
});

/** The CSV and YAML a seed's draft writes, as its check builds them and its publish commits them. */
const filesOf = async (context: Context, draft: SeedDraft) => seedFilesOf(context.repoDir, draft);

/** What draft.check and draft.check.get run for a dbt seed. */
const seedCheck = dbtCheckOf(SEED_DRAFTS, filesOf, {
  about:
    "A dbt seed is built with the project in a scratch namespace of the seed's own, which loads the seed's table with its column types, and runs its tests. Draft the seed with dbt.seed.draft first.",
  reading:
    "A dbt seed's check says the same of the seed, each model, and each test. A value that doesn't fit its column's type fails the build: fix the type or the value, draft again, and check again.",
});

/**
 * A stored draft as draft.get and draft.discard return it. A table from an attached file, or one
 * too long to paste, shows as its header, first rows, and counts in place of its text, which never
 * passes through the AI model.
 */
function shown(value: unknown): unknown {
  if (!Value.Check(Kept, value)) {
    return value;
  }
  const { file, rowEdit: edited, csv: text } = value.definition;
  if (file === undefined && edited === undefined && text.length <= PASTE_CAP) {
    return value;
  }
  const { csv, rowEdit, ...definition } = value.definition;
  return {
    ...value,
    definition,
    table: { ...previewCsv(csv), ...(rowEdit && { firstRows: [] }) },
  };
}

/** A seed's kind of draft.get, draft.list, and draft.discard. */
const dbtSeedKept: KeptKind = {
  ...storedKept,
  get: async (context, name) => shown(await storedKept.get(context, name)),
  discard: async (context, named) => shown(await storedKept.discard(context, named)),
  check: seedCheck,
};

/** A column whose type changes, from what the published seed's YAML says to the draft's. */
const Retyped = Type.Object({
  name: Type.String(),
  before: Type.Optional(Type.String()),
  after: Type.String(),
});

/** A column whose pii decision changes, from what the published seed's YAML says to the draft's. */
const Reflagged = Type.Object({
  name: Type.String(),
  before: Type.Optional(Type.Boolean()),
  after: Type.Boolean(),
});

const Change = Type.Object(
  {
    rows: Type.Object({
      added: Type.Integer(),
      removed: Type.Integer(),
      changed: Type.Integer({
        description: "Rows whose key stays but whose other values change. 0 without a key.",
      }),
      byKey: Type.Boolean({
        description:
          "True when rows were matched by the draft's key. Otherwise they were compared whole, so a changed row counts as one removed and one added.",
      }),
    }),
    columns: Type.Object({
      added: Type.Array(Type.String()),
      removed: Type.Array(Type.String()),
      retyped: Type.Array(Retyped, {
        description: "Columns whose warehouse type changes.",
      }),
      pii: Type.Array(Reflagged, {
        description: "Columns whose pii decision changes. Name each to the person.",
      }),
    }),
  },
  { description: "What publishing changes in the published seed. Unset for a new seed." },
);

/** The seed's table now and as publishing would write it, and what changes between them. */
async function tableChange(
  repoDir: string,
  draft: SeedDraft,
  planned: SeedFiles,
): Promise<{
  table: { file: string; before?: Static<typeof TableSummary>; after: Static<typeof TableSummary> };
  change?: Static<typeof Change>;
}> {
  const summarize = (table: Summary) => (draft.rowEdit ? { ...table, firstRows: [] } : table);
  const file = planned.csv.file;
  const after = summarize(planned.table.summary);
  const published = await publishedSeed(repoDir, draft.seed);
  if (published === undefined) {
    return { table: { file, after } };
  }
  const { before, rows } = await compareCsv(published.csv, planned.table, draft.key);
  return {
    table: { file, before: summarize(before), after },
    change: {
      rows,
      columns: columnChanges({ header: before.header, columns: published.columns }, draft.columns),
    },
  };
}

/**
 * What draft.preview runs for a dbt seed: its YAML file as it is now and as publishing would write
 * it, its CSV's header, first rows, and counts before and after, the rows and columns a change
 * changes, the latest check and whether it built this version, and what reads the seed. Nothing is
 * saved or built.
 */
const seedPreview: DraftStep = {
  output: Type.Object({
    seed: Type.String(),
    changes: Type.Boolean({ description: "True when the project has the seed already." }),
    ...Previewed.properties,
    table: Type.Object(
      {
        file: Type.String({ description: "The CSV file's path in the client repo." }),
        before: Type.Optional(TableSummary),
        after: TableSummary,
      },
      { description: "The CSV now, for a published seed, and as publishing would write it." },
    ),
    change: Type.Optional(Change),
  }),
  run: async ({ name: seed }, context) => {
    const { repoDir } = context;
    const { definition, version } = await readDraft(SEED_DRAFTS, context, seed);
    const planned = await seedFilesOf(repoDir, definition);
    const [shownPreview, table] = await Promise.all([
      previewed(context, { name: seed, version, files: [planned.yaml] }),
      tableChange(repoDir, definition, planned),
    ]);
    return { seed, changes: planned.changes, ...shownPreview, ...table };
  },
};

/**
 * A dbt seed's drafts, as the draft.* commands take them, and dbt.seed.remove. draft.publish
 * publishes only the version named, once Pipelines' check of it passed. It commits the CSV and the
 * YAML as the person, removes the draft with its check's branch and scratch build, and starts
 * dbt_build, which loads the seed's table.
 */
export const { kind: dbtSeedKind, remove: dbtSeedRemove } = removableKind({
  kept: dbtSeedKept,
  preview: seedPreview,
  publishing: {
    key: "seed",
    drafts: SEED_DRAFTS,
    noun: "dbt seed",
    tag: "dipper/published-dbt-seed",
    filesOf,
  },
  removal: {
    name: "dbt.seed.remove",
    description: `Removes one of the client's dbt seeds: its CSV and its YAML entry, or the YAML's whole file when it holds only that one, committed as the person. ${ONLY} Refused, naming them, while models read it with ref(), a snapshot watches it, or a cube is on it. Once it's committed, Dipper starts Pipelines' dbt_model_drop, which deletes the seed's table in the warehouse: drop is its run, which run.wait waits for. Where it didn't start, dropProblem says why, and the table stays until a drop of it runs.`,
    Name: SeedName,
    files: seedRemoval,
  },
});
