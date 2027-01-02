// What a model's, a snapshot's, and a seed's drafts share: saving one with Dipper Connectors' rules check
// run on it, and what draft.check and draft.check.get run for it
// (concept/data-stack.md#changing-dbt-models): Dipper Connectors' dbt_check on a draft, under the draft's
// name, and its latest check.
import { Value } from "typebox/value";
import type { Context } from "../command.ts";
import { CHECK_TAGS, checkBranch, DbtCheck, type DbtChecks } from "../loads/dbt-checks.ts";
import { mustBeVersion, readDraft, saveDraft, type Drafts } from "../drafts/versioned.ts";
import { CommandError, required } from "../errors.ts";
import { DROPS } from "../loads/drop-runner.ts";
import { actor } from "../loads/guard.ts";
import { withWaiting } from "../loads/waiting.ts";
import { ProjectFile } from "./project.ts";
import { runRules, type RulesResult } from "./rules-check.ts";
import { CheckedNow } from "../drafts/schemas.ts";
import {
  checkedWaiting,
  commitForCheck,
  type Checking,
  type DraftCheck,
  type Started,
} from "../loads/draft-checks.ts";
import { hashOf } from "../drafts/text-edit.ts";
import type { RepoFile } from "../repo/files.ts";

/**
 * Whether Dagster has a check of the draft, queued or ended. One published with a draft that reads
 * it was built under that draft's name, so it has none. Dagster not answering counts as yes: the
 * drop then starts, or says why it didn't.
 */
async function hasCheck({ dbtChecks, signal }: Context, name: string): Promise<boolean> {
  try {
    return dbtChecks === undefined || (await dbtChecks.latest(name, signal)) !== undefined;
  } catch (error) {
    if (error instanceof CommandError) {
      return true;
    }
    throw error;
  }
}

/** Where a model draft's checks commit, and the scratch build dbt_check leaves, by its name. */
export const DBT_CHECKING = {
  branch: checkBranch,
  scratch: { drop: DROPS.dbtScratch, name: scratchName, built: hasCheck },
} satisfies Pick<Checking, "branch" | "scratch">;

/** How a model's or a snapshot's draft is checked, by its name, which no two share. */
export const DBT_CHECKS: Checking = {
  ...DBT_CHECKING,
  // Both of Dipper Connectors' checks commit on the branch: the rules check a draft runs, and the check.
  runs: async ({ dbtChecks: checks, signal }, name) => {
    if (checks === undefined) {
      return [];
    }
    const latest = await Promise.all([
      checks.latest(name, signal),
      checks.rules.latest(name, signal),
    ]);
    return latest.flatMap((check) => (check === undefined ? [] : [check.run]));
  },
};

export function checksOf(context: Context): DbtChecks {
  return required(
    context.dbtChecks,
    "Checking dbt drafts needs Dipper Connectors' Dagster. Set DIPPER_DAGSTER_URL.",
  );
}

/**
 * The scratch build's name, which Dipper Connectors allows 40 characters: the model's name, or for a
 * longer one its start and a hash, so two long names never share a build.
 */
export function scratchName(model: string): string {
  if (model.length <= 40) {
    return model;
  }
  const hash = hashOf(model).slice(0, 8);
  return `${model.slice(0, 31)}_${hash}`;
}

/**
 * What a check and its publication build. A file the whole project shares, such as the
 * dbt_project.yml the first model of a layer adds its section to, can change every model, and
 * Dipper Connectors reads no earlier build across one, so only then is the whole project built.
 */
export function dbtScope(files: readonly string[]): Record<string, string> {
  const shared = files.some((file) => Value.Check(ProjectFile, file));
  return { "analytics/dbt-scope": shared ? "project" : "changes" };
}

/** The files a draft writes, as dbt_check builds them. */
type FilesOf<D> = (context: Context, draft: D) => Promise<{ readonly files: readonly RepoFile[] }>;

/**
 * Commits the version named of a model's, a snapshot's, or a seed's draft on its check's branch
 * and starts Dipper Connectors' dbt_check on it, in the scratch namespace of the draft's name.
 */
async function checkDraft<D extends object>(
  context: Context,
  drafts: Drafts<D>,
  named: { readonly name: string; readonly version: number | undefined },
  filesOf: FilesOf<D>,
): Promise<Started> {
  const checks = checksOf(context);
  const { name } = named;
  const kept = await readDraft(drafts, context, name);
  mustBeVersion(kept, named.version);
  const { files } = await filesOf(context, kept.definition);
  const { version } = kept;
  const { commit, tags } = await commitForCheck(context, {
    files,
    branch: checkBranch(name),
    message: `Check the draft of ${name}, version ${String(version)}`,
    tags: { [CHECK_TAGS.model]: name, [CHECK_TAGS.version]: String(version) },
  });
  const start = {
    ref: commit,
    name: scratchName(name),
    tags: { ...tags, ...dbtScope(files.map(({ file }) => file)) },
  };
  const run = await withWaiting(context, await checks.start(start, context.signal));
  return { run, commit, version };
}

const Checked = CheckedNow(DbtCheck);

/**
 * What draft.check and draft.check.get run for a kind dbt_check builds: the check of a draft's
 * version, and the latest check with whether it built the draft's version now.
 */
export function dbtCheckOf<D extends object>(
  drafts: Drafts<D>,
  filesOf: FilesOf<D>,
  says: Pick<DraftCheck, "about" | "reading">,
): DraftCheck {
  return {
    ...says,
    output: Checked,
    start: async ({ name, version }, context) =>
      checkDraft(context, drafts, { name, version }, filesOf),
    latest: async (name, context) => {
      const { version } = await readDraft(drafts, context, name);
      const latest = await checksOf(context).latest(name, context.signal);
      return checkedWaiting(context, version, latest);
    },
    keep: async (name, days, context) => {
      await readDraft(drafts, context, name);
      const checks = checksOf(context);
      if ((await checks.latest(name, context.signal)) === undefined) {
        throw new CommandError(
          "not_found",
          `The draft of ${name} has no check to keep. Check it with draft.check first.`,
        );
      }
      const keep = { name: scratchName(name), days, tags: actor(context) };
      return withWaiting(context, await checks.keep(keep, context.signal));
    },
  };
}

/** A draft to save under its name, the files it writes, and the version the person last read. */
interface Saving<D> {
  readonly name: string;
  readonly files: readonly RepoFile[];
  readonly draft: D;
  readonly expected: number | undefined;
}

/**
 * Saves the draft, then runs Dipper Connectors' rules check on its files, where there is one to run.
 * Returns the draft's new version, and the rules check's run, if it ran.
 */
export async function saveRuled<D extends object>(
  context: Context,
  drafts: Drafts<D>,
  { name, files, draft, expected }: Saving<D>,
): Promise<{ version: number; rules?: RulesResult }> {
  // Saved first: a caller that stops waiting for the check, as Claude does after a minute, keeps the draft.
  const version = await saveDraft(drafts, context, { definition: draft, expected });
  const rules = await runRules(context, { model: name, name: scratchName(name), files });
  return { version, ...(rules === undefined ? {} : { rules }) };
}
