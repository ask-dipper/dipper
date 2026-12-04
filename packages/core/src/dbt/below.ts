// The open drafts a dbt model's draft reads (concept/data-stack.md#changing-dbt-models): those of
// the models its SQL names with ref(), and theirs in turn, all the way down. A draft is checked,
// previewed, and published with them, so a chain of new models, or a change across two, is checked
// and reaches main together.
import type { Context } from "../command.ts";
import { listDrafts, type Kept } from "../drafts/versioned.ts";
import { CommandError } from "../errors.ts";
import type { DbtDraft } from "./draft.ts";
import { draftFiles, type DraftFiles } from "./files.ts";
import { readSql } from "./sql.ts";
import { DBT_DRAFTS } from "./stored.ts";

/** A draft below another, by its model and the version it is at. */
interface Below {
  readonly model: string;
  readonly version: number;
}

const refsOf = (sql: string): readonly string[] => {
  const read = readSql(sql);
  return "reads" in read ? read.reads.refs : [];
};

/**
 * The open drafts the draft reads, all the way down, the lowest first. Throws when one of them
 * reads the draft back.
 */
async function draftsBelow(context: Context, draft: DbtDraft): Promise<Kept<DbtDraft>[]> {
  const open = new Map(
    (await listDrafts(DBT_DRAFTS, context)).map((kept) => [kept.name, kept] as const),
  );
  open.delete(draft.model);
  const below: Kept<DbtDraft>[] = [];
  const seen = new Set<string>();
  const visit = (refs: readonly string[], path: readonly string[]): void => {
    for (const ref of refs) {
      if (ref === draft.model) {
        throw new CommandError(
          "invalid_input",
          `The draft of ${path.at(-1) ?? draft.model} reads ${draft.model} back, so they would read each other. Change one of them.`,
        );
      }
      const kept = open.get(ref);
      if (kept !== undefined && !seen.has(ref)) {
        seen.add(ref);
        visit(refsOf(kept.definition.sql), [...path, ref]);
        below.push(kept);
      }
    }
  };
  visit(refsOf(draft.sql), [draft.model]);
  return below;
}

/** What a draft writes with the drafts below it, and which those are. */
export interface Chained extends DraftFiles {
  readonly with: Below[];
  /** The drafts below, as kept. */
  readonly below: Kept<DbtDraft>[];
}

/**
 * The files the draft and the drafts below it write together, each worked out over the ones
 * before it, so two that share a YAML file both land in it.
 */
export async function chainFiles(context: Context, draft: DbtDraft): Promise<Chained> {
  const below = await draftsBelow(context, draft);
  const written = new Map<string, string>();
  for (const { definition } of below) {
    for (const { file, text } of (await draftFiles(context.repoDir, definition, written)).files) {
      written.set(file, text);
    }
  }
  const own = await draftFiles(context.repoDir, draft, written);
  for (const { file, text } of own.files) {
    written.set(file, text);
  }
  return {
    ...own,
    files: [...written].map(([file, text]) => ({ file, text })),
    with: below.map(({ name, version }) => ({ model: name, version })),
    below,
  };
}
