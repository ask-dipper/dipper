// The open drafts a dbt model's draft reads (concept/data-stack.md#changing-dbt-models): those of
// the models, seeds, and snapshots its SQL names with ref(), and theirs in turn, all the way down.
// A draft is checked, previewed, and published with them, so a chain of new nodes reaches main together.
import type { Context } from "../command.ts";
import { clearPublished, listDrafts, type Drafts, type Kept } from "../drafts/versioned.ts";
import { CommandError } from "../errors.ts";
import type { Held } from "../repo/lock.ts";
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
import type { RepoFile } from "../repo/files.ts";

/** An open draft of one kind, and how to remove it once a publish has committed it. */
interface Carried<K extends string, D extends object> {
  readonly kind: K;
  readonly kept: Kept<D>;
  readonly clear: (context: Context, held: Held) => Promise<boolean>;
}

type CarriedDraft =
  | Carried<"dbt", StoredDbtDraft>
  | Carried<"dbt.seed", SeedDraft>
  | Carried<"dbt.snapshot", StoredSnapshot>;

/** A draft below another, by its name, kind, and version. */
interface Below {
  readonly model: string;
  readonly kind: CarriedDraft["kind"];
  readonly version: number;
}

const refsOf = (sql: string): readonly string[] => {
  const read = readSql(sql);
  return "reads" in read ? read.reads.refs : [];
};

function carriedRefs(item: CarriedDraft): readonly string[] {
  if (item.kind === "dbt") {
    const draft = item.kept.definition;
    if (isDbtEditDraft(draft) && draft.include !== undefined) {
      throw new CommandError(
        "conflict",
        `${draft.model} already groups other drafts. Remove its group with dbt.edit before including it in another check.`,
      );
    }
    return refsOf(draft.sql);
  }
  if (item.kind === "dbt.snapshot") {
    const def = item.kept.definition;
    return "watches" in def && "ref" in def.watches ? [def.watches.ref] : [];
  }
  return [];
}

async function openOf<K extends string, D extends object>(
  context: Context,
  kind: K,
  drafts: Drafts<D>,
): Promise<Carried<K, D>[]> {
  const open = drafts.store(context) === undefined ? [] : await listDrafts(drafts, context);
  return open.map((kept) => ({
    kind,
    kept,
    clear: async (ctx, held) => clearPublished(drafts, ctx, kept, held),
  }));
}

async function openBelow(context: Context, exclude: string): Promise<Map<string, CarriedDraft>> {
  const lists = await Promise.all([
    openOf(context, "dbt", DBT_DRAFTS),
    openOf(context, "dbt.seed", SEED_DRAFTS),
    openOf(context, "dbt.snapshot", SNAPSHOT_DRAFTS),
  ]);
  const open = new Map<string, CarriedDraft>(lists.flat().map((item) => [item.kept.name, item]));
  open.delete(exclude);
  return open;
}

/** Resolve explicit members separately from refs. A missing ref can be published;
 * a missing or changed group member must never silently leave the set. */
function includedModels(draft: StoredDbtDraft, open: ReadonlyMap<string, CarriedDraft>): string[] {
  const members = isDbtEditDraft(draft) ? (draft.include ?? []) : [];
  const names = new Set<string>();
  for (const { model, version } of members) {
    if (model === draft.model || names.has(model)) {
      throw new CommandError(
        "invalid_input",
        `include must list each other model only once: ${model}.`,
      );
    }
    const item = open.get(model);
    if (item?.kind !== "dbt" || item.kept.version !== version) {
      throw new CommandError(
        "conflict",
        `No open model draft of ${model} at version ${String(version)}. Read dbt.get and update include on ${draft.model} with dbt.edit.`,
      );
    }
    names.add(model);
  }
  return [...names];
}

/**
 * The open drafts the draft reads or includes, all the way down, the lowest first. Throws when one
 * it reads reads it back. One it only includes may read it.
 */
async function draftsBelow(context: Context, draft: StoredDbtDraft): Promise<CarriedDraft[]> {
  const open = await openBelow(context, draft.model);
  const below: CarriedDraft[] = [];
  const seen = new Set<string>();
  const visit = (refs: readonly string[], from: string, read = true): void => {
    for (const ref of refs) {
      if (ref === draft.model && read) {
        throw new CommandError(
          "invalid_input",
          `The draft of ${from} reads ${draft.model} back, so they would read each other. Change one of them.`,
        );
      }
      const item = open.get(ref);
      if (item !== undefined && !seen.has(ref)) {
        seen.add(ref);
        visit(carriedRefs(item), ref, read);
        below.push(item);
      }
    }
  };
  // All the draft reads is seen first, so one met only through include isn't read by it.
  visit(refsOf(draft.sql), draft.model);
  visit(includedModels(draft, open), draft.model, false);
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
  context: Context,
  item: CarriedDraft,
  written: ReadonlyMap<string, string>,
): Promise<readonly RepoFile[]> {
  const { repoDir } = context;
  if (item.kind === "dbt") {
    return (await filesFor(repoDir, item.kept.definition, written)).files;
  }
  if (item.kind === "dbt.seed") {
    return (await seedFilesOf(repoDir, item.kept.definition, written)).files;
  }
  return (await snapshotFilesOf(context, item.kept.definition, written)).files;
}

/**
 * The files the draft and the drafts below it write together, each worked out over the ones
 * before it, so two that share a YAML file both land in it.
 */
export async function chainFiles(context: Context, draft: StoredDbtDraft): Promise<Chained> {
  const below = await draftsBelow(context, draft);
  const written = new Map<string, string>();
  for (const item of below) {
    let lower: readonly RepoFile[];
    try {
      lower = await filesForCarried(context, item, written);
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
