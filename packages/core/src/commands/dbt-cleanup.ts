// Retry the warehouse half of a dbt model removal without changing the client repo.
import { basename } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { defineCommand, type Context } from "../command.ts";
import { ModelCleanup, ModelName } from "../dbt/draft.ts";
import { namedReaders, readersOf } from "../dbt/uses.ts";
import { DROPS } from "../loads/drop-runner.ts";
import { CommandError } from "../errors.ts";
import { startDrop } from "../loads/drops.ts";
import { projectFiles } from "../marts/dbt.ts";
import { git, headCommit, isGitRoot } from "../repo/git.ts";
import { withWriteLock } from "../repo/lock.ts";
import { existingDbtModels } from "../sources/raw-read.ts";
import { NOTHING } from "../strict.ts";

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

async function checkRemoved(context: Context, model: string, gitRoot: boolean): Promise<void> {
  const { repoDir } = context;
  const { folders, files } = await projectFiles(repoDir);
  const sql = `${model}.sql`;
  if (files.some((file) => basename(file) === sql)) {
    throw new CommandError(
      "conflict",
      `The dbt project still has ${model}. Remove the model before cleaning up its table.`,
    );
  }
  const readers = await readersOf(repoDir, model);
  if (readers.models.length > 0 || readers.cubes.length > 0) {
    throw new CommandError(
      "conflict",
      `${model} is read by ${namedReaders(readers)}, so its table stays. Change those first.`,
    );
  }
  if (!gitRoot || !(await removedModels(repoDir, folders, sql)).includes(model)) {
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
  mcp: false,
  role: "developer",
  run: async (_input, context) => {
    const { repoDir } = context;
    if (!(await isGitRoot(repoDir))) {
      return { result: [] };
    }
    const { folders, files } = await projectFiles(repoDir);
    const live = new Set(
      files.filter((file) => file.endsWith(".sql")).map((file) => basename(file, ".sql")),
    );
    const removed = await removedModels(repoDir, folders, "*.sql");
    const existing = await existingDbtModels(
      context,
      removed.filter((model) => !live.has(model)),
    );
    const allowed = await Promise.all(
      existing.map(async (model) => {
        const { models, cubes } = await readersOf(repoDir, model);
        return models.length === 0 && cubes.length === 0 ? [model] : [];
      }),
    );
    return { result: allowed.flat() };
  },
});

export const dbtCleanup = defineCommand({
  name: "dbt.cleanup",
  description:
    "Deletes the warehouse table or view a removed dbt model left behind, for Developers. Refused unless the client repo records its removal and no model or cube reads it. Starts Pipelines’ dbt_model_drop with the model name, never a table name or SQL. Returns its run, which run.wait waits for. Changes no files.",
  guidance:
    "Use when a Developer asks to retry table cleanup after dbt.remove reports dropProblem, or to clean up a dbt model already removed in a commit. Ask first: say which model’s leftover warehouse table or view will be permanently deleted. If Dagster lacks dbt_model_drop, say the client’s Pipelines stack must be updated before retrying. Do not use SQL or try dbt.remove again.",
  input: Type.Object({ model: ModelName }, { additionalProperties: false }),
  output: ModelCleanup,
  effects: "write",
  starts: "run",
  mcp: false,
  role: "developer",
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
