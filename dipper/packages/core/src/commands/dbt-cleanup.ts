// Retry the warehouse half of a dbt model removal without changing the client repo.
import { basename } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { defineCommand, type Context } from "../command.ts";
import { ModelCleanup, ModelName } from "../dbt/draft.ts";
import { seedNames } from "../dbt/seed-files.ts";
import { snapshotNames } from "../dbt/snapshot-files.ts";
import { isRead, namedReaders, readersOf } from "../dbt/uses.ts";
import { DROPS } from "../loads/drop-runner.ts";
import { CommandError } from "../errors.ts";
import { startDrop } from "../loads/drops.ts";
import { projectFiles, SQL } from "../marts/dbt.ts";
import { git, headCommit, isGitRoot } from "../repo/git.ts";
import { withWriteLock } from "../repo/lock.ts";
import { existingDbtModels } from "../warehouse/tables.ts";
import { NOTHING } from "../strict.ts";
import { FOR_DEVELOPERS } from "./roles.ts";

async function removedModels(
  repoDir: string,
  folders: readonly string[],
  pattern: string,
): Promise<string[]> {
  if (folders.length === 0 || (await headCommit(repoDir)) === undefined) {
    return [];
  }
  const paths = folders.map(
    (folder) => `:(glob)${folder.replace(/[?*[\\]/g, "\\$&")}/**/${pattern}`,
  );
  const history = await git(repoDir, [
    "log",
    "--format=",
    "--name-only",
    "-z",
    "--find-renames",
    "--diff-filter=D",
    "--",
    ...paths,
  ]);
  const names = history
    .split("\0")
    .filter((file) => file.endsWith(".sql"))
    .map((file) => basename(file, ".sql"));
  return [...new Set(names.filter((name) => Value.Check(ModelName, name)))].sort();
}

/** The names dbt builds a table by now. A removed model's can since be a seed's or a snapshot's. */
async function liveNames(repoDir: string, files: readonly string[]): Promise<ReadonlySet<string>> {
  const models = files.filter((file) => SQL.test(file)).map((file) => basename(file, ".sql"));
  const others = await Promise.all([seedNames(repoDir), snapshotNames(repoDir)]);
  return new Set([...models, ...others.flat()]);
}

async function checkRemoved(context: Context, model: string, gitRoot: boolean): Promise<void> {
  const { repoDir } = context;
  const { folders, files } = await projectFiles(repoDir);
  if ((await liveNames(repoDir, files)).has(model)) {
    throw new CommandError(
      "conflict",
      `The dbt project still has ${model}. Remove it before cleaning up its table.`,
    );
  }
  const readers = await readersOf(repoDir, model);
  if (isRead(readers)) {
    throw new CommandError(
      "conflict",
      `${model} is read by ${namedReaders(readers)}, so its table stays. Change those first.`,
    );
  }
  if (!gitRoot || !(await removedModels(repoDir, folders, `${model}.sql`)).includes(model)) {
    throw new CommandError(
      "not_found",
      `The client repo has no committed removal of the dbt model ${model}. Nothing was started.`,
    );
  }
}

export const dbtCleanupList = defineCommand({
  name: "dbt.cleanup.list",
  description:
    "Lists removed dbt models that still have a table or view in the warehouse's live dbt schemas. Developers only. Reads table names, not rows, and changes nothing.",
  input: NOTHING,
  output: Type.Array(ModelName),
  effects: "read",
  ...FOR_DEVELOPERS,
  run: async (_input, context) => {
    const { repoDir } = context;
    if (!(await isGitRoot(repoDir))) {
      return { result: [] };
    }
    const { folders, files } = await projectFiles(repoDir);
    const live = await liveNames(repoDir, files);
    const removed = await removedModels(repoDir, folders, "*.sql");
    const existing = await existingDbtModels(
      context,
      removed.filter((model) => !live.has(model)),
    );
    const allowed = await Promise.all(
      existing.map(async (model) => {
        return isRead(await readersOf(repoDir, model)) ? [] : [model];
      }),
    );
    return { result: allowed.flat() };
  },
});

export const dbtCleanup = defineCommand({
  name: "dbt.cleanup",
  description:
    "Deletes the warehouse table or view a removed dbt model left behind, for Developers. Refused unless the client repo records its removal and no model, snapshot, or cube reads it. Starts Dipper Connectors’ dbt_model_drop with the model name, never a table name or SQL. Returns its run, which run.wait waits for. Changes no files.",
  guidance:
    "Use when a Developer asks to retry table cleanup after dbt.remove reports dropProblem, or to clean up a dbt model already removed in a commit. Ask first: say which model’s leftover warehouse table or view will be permanently deleted. If Dagster lacks dbt_model_drop, say the client’s Dipper Connectors stack must be updated before retrying. Do not use SQL or try dbt.remove again.",
  input: Type.Object({ model: ModelName }, { additionalProperties: false }),
  output: ModelCleanup,
  effects: "write",
  starts: "run",
  ...FOR_DEVELOPERS,
  run: async ({ model }, context) =>
    withWriteLock(
      context.repoDir,
      async ({ gitRoot }) => {
        await checkRemoved(context, model, gitRoot);
        return { result: { model, drop: await startDrop(context, DROPS.modelTable, model) } };
      },
      { signal: context.signal },
    ),
});
