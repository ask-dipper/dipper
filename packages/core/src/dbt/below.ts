// The open drafts a dbt model's draft reads (concept/data-stack.md#changing-dbt-models): those of
// the models, seeds, and snapshots its SQL names with ref(), and theirs in turn, all the way down.
// A draft is checked, previewed, and published with them, so a chain of new nodes reaches main together.
import type { Context } from "../command.ts";
import { listDrafts, type Drafts, type Kept } from "../drafts/versioned.ts";
import { CommandError } from "../errors.ts";
import type { StoredDbtDraft } from "./draft.ts";
import { isDbtEditDraft } from "./edit-draft.ts";
import { editDraftFiles } from "./edit-files.ts";
import { draftFiles, type DraftFiles } from "./files.ts";
import type { SeedDraft } from "./seed.ts";
import { seedFilesOf } from "./seed-files.ts";
import type { StoredSnapshot } from "./snapshot.ts";
import { snapshotFilesOf } from "./snapshot-files.ts";
import { readSql } from "./sql.ts";
import { DBT_DRAFTS, SEED_DRAFTS, SNAPSHOT_DRAFTS } from "./stored.ts";

type CarriedKind = "dbt" | "dbt.seed" | "dbt.snapshot";

type CarriedDraft =
  | { readonly kind: "dbt"; readonly kept: Kept<StoredDbtDraft> }
  | { readonly kind: "dbt.seed"; readonly kept: Kept<SeedDraft> }
  | { readonly kind: "dbt.snapshot"; readonly kept: Kept<StoredSnapshot> };

/** A draft below another, by its name, kind, and version. */
interface Below {
  readonly model: string;
  readonly kind: CarriedKind;
  readonly version: number;
}

const refsOf = (sql: string): readonly string[] => {
  const read = readSql(sql);
  return "reads" in read ? read.reads.refs : [];
};

function carriedRefs(item: CarriedDraft): readonly string[] {
  if (item.kind === "dbt") {
    return refsOf(item.kept.definition.sql);
  }
  if (item.kind === "dbt.snapshot") {
    const def = item.kept.definition;
    return "watches" in def && "ref" in def.watches ? [def.watches.ref] : [];
  }
  return [];
}

async function listIfStored<D extends object>(
  drafts: Drafts<D>,
  context: Context,
): Promise<Kept<D>[]> {
  return drafts.store(context) === undefined ? [] : listDrafts(drafts, context);
}

async function openBelow(context: Context, exclude: string): Promise<Map<string, CarriedDraft>> {
  const [models, seeds, snapshots] = await Promise.all([
    listIfStored(DBT_DRAFTS, context),
    listIfStored(SEED_DRAFTS, context),
    listIfStored(SNAPSHOT_DRAFTS, context),
  ]);
  const open = new Map<string, CarriedDraft>();
  for (const kept of models) {
    open.set(kept.name, { kind: "dbt", kept });
  }
  for (const kept of seeds) {
    open.set(kept.name, { kind: "dbt.seed", kept });
  }
  for (const kept of snapshots) {
    open.set(kept.name, { kind: "dbt.snapshot", kept });
  }
  open.delete(exclude);
  return open;
}

/**
 * The open drafts the draft reads, all the way down, the lowest first. Throws when one of them
 * reads the draft back.
 */
async function draftsBelow(context: Context, draft: StoredDbtDraft): Promise<CarriedDraft[]> {
  const open = await openBelow(context, draft.model);
  const below: CarriedDraft[] = [];
  const seen = new Set<string>();
  const visit = (refs: readonly string[], path: readonly string[]): void => {
    for (const ref of refs) {
      if (ref === draft.model) {
        throw new CommandError(
          "invalid_input",
          `The draft of ${path.at(-1) ?? draft.model} reads ${draft.model} back, so they would read each other. Change one of them.`,
        );
      }
      const item = open.get(ref);
      if (item !== undefined && !seen.has(ref)) {
        seen.add(ref);
        visit(carriedRefs(item), [...path, ref]);
        below.push(item);
      }
    }
  };
  visit(refsOf(draft.sql), [draft.model]);
  return below;
}

/** What a draft writes with the drafts below it, and which those are. */
export interface Chained extends DraftFiles {
  readonly with: Below[];
  /** The drafts below, as kept, with their kind. */
  readonly below: CarriedDraft[];
}

/** Files for either a structured dbt.draft or a file-based dbt.edit draft. */
async function filesFor(
  repoDir: string,
  draft: StoredDbtDraft,
  written: ReadonlyMap<string, string>,
): Promise<DraftFiles> {
  return isDbtEditDraft(draft)
    ? editDraftFiles(repoDir, draft, written)
    : draftFiles(repoDir, draft, written);
}

async function filesForCarried(
  repoDir: string,
  item: CarriedDraft,
  written: ReadonlyMap<string, string>,
): Promise<readonly { readonly file: string; readonly text: string }[]> {
  if (item.kind === "dbt") {
    return (await filesFor(repoDir, item.kept.definition, written)).files;
  }
  if (item.kind === "dbt.seed") {
    return (await seedFilesOf(repoDir, item.kept.definition, written)).files;
  }
  return (await snapshotFilesOf(repoDir, item.kept.definition, written)).files;
}

/**
 * The files the draft and the drafts below it write together, each worked out over the ones
 * before it, so two that share a YAML file both land in it.
 */
export async function chainFiles(context: Context, draft: StoredDbtDraft): Promise<Chained> {
  const below = await draftsBelow(context, draft);
  const written = new Map<string, string>();
  for (const item of below) {
    let lower: readonly { readonly file: string; readonly text: string }[];
    try {
      lower = await filesForCarried(context.repoDir, item, written);
    } catch (error) {
      if (error instanceof CommandError && error.code === "conflict") {
        throw new CommandError(
          "conflict",
          `Draft below (${item.kept.name}) is stale: ${error.message}`,
        );
      }
      throw error;
    }
    for (const { file, text } of lower) {
      written.set(file, text);
    }
  }
  const own = await filesFor(context.repoDir, draft, written);
  for (const { file, text } of own.files) {
    written.set(file, text);
  }
  return {
    ...own,
    files: [...written].map(([file, text]) => ({ file, text })),
    with: below.map(({ kind, kept }) => ({ model: kept.name, kind, version: kept.version })),
    below,
  };
}
