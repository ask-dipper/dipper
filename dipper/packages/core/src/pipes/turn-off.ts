// Unpublishing a client's own pipe (concept/connectors.md#a-published-pipe): one commit as the
// person deletes its file, its Python, its dbt source file, and its listing in client.yaml, and
// Dagster loads the client again until its load is gone, as for source.remove. Dipper refuses while
// a client model reads the pipe's tables, a dbt snapshot watches one, or a run of its load is queued
// or running, and puts it all back if Dagster can't load the client without it. Its raw tables stay until source.data.remove,
// and its key until source.key.remove.
import Type, { type Static } from "typebox";
import type { Context } from "../command.ts";
import { snapshotReasons } from "../dbt/snapshot-files.ts";
import { declaredRelations } from "../dbt/watched.ts";
import { CommandError } from "../errors.ts";
import { repoText, type RepoFile } from "../repo/files.ts";
import { readClientYaml } from "../loads/current.ts";
import type { FindLoad } from "../loads/reload.ts";
import { blockText, clientBlocks } from "../toolkit/client-yaml.ts";
import { activeRunReasons } from "../sources/active-runs.ts";
import { modelReasons, readModels, turnOff } from "../sources/turn-off.ts";
import { declaredFile, sourceFile } from "../sources/dbt-source.ts";
import { pipeCodeFile, pipeFile } from "./draft.ts";
import { pipeLoad } from "./turn-on.ts";

/** What source.pipe.remove returns. */
export const RemovedPipe = Type.Object({
  pipe: Type.String(),
  deleted: Type.Array(Type.String(), { description: "The files the commit deleted." }),
  removed: Type.Optional(
    Type.String({ description: "The listing it took out of client.yaml, as YAML." }),
  ),
  next: Type.String({ description: "What happened in Dagster, and what stays, in words." }),
});
export type RemovedPipe = Static<typeof RemovedPipe>;

const STAYS =
  "Its raw tables stay in the warehouse until source.data.remove, and its key stays saved until source.key.remove.";

/** The pipe's files in the client repo, each with what it holds: its own, its Python, its dbt source. */
async function filesOf(context: Context, pipe: string): Promise<RepoFile[]> {
  const dbtSource = await sourceFile(context.repoDir, pipe);
  const files = [
    pipeFile(pipe),
    pipeCodeFile(pipe),
    ...(dbtSource === undefined ? [] : [dbtSource]),
  ];
  const found = await Promise.all(
    files.map(async (file) => {
      const text = await repoText(context.repoDir, file);
      return text === undefined ? [] : [{ file, text }];
    }),
  );
  return found.flat();
}

/**
 * Refuses while a client model reads the pipe's raw tables, a dbt snapshot watches one, or a run of
 * its load is in flight.
 */
async function mustBeUnused(context: Context, pipe: string): Promise<void> {
  const declared = await declaredFile(context.repoDir, pipe);
  const [models, snapshots, runs] = await Promise.all([
    readModels(context.repoDir, pipe),
    snapshotReasons(context.repoDir, declared === undefined ? [] : declaredRelations(declared)),
    activeRunReasons(context, { load: pipeLoad(pipe) }),
  ]);
  const readers = models.filter(({ sources }) => sources.includes(pipe)).map(({ name }) => name);
  const reasons = [...modelReasons(pipe, [], readers.toSorted()), ...snapshots, ...runs];
  if (reasons.length > 0) {
    throw new CommandError("conflict", `The pipe ${pipe} stays published. ${reasons.join(" ")}`);
  }
}

/**
 * Deletes the published pipe's files and its listing in client.yaml in one commit, and has Dagster
 * load the client without it. If Dagster can't, Dipper puts it all back and has Dagster load it again.
 */
export async function removePipe(context: Context, pipe: string): Promise<RemovedPipe> {
  const files = await filesOf(context, pipe);
  if (!files.some(({ file }) => file === pipeFile(pipe))) {
    throw new CommandError(
      "not_found",
      `No pipe named ${pipe} is published. source.pipe.list lists the published pipes.`,
    );
  }
  await mustBeUnused(context, pipe);
  const path = ["pipes", pipe];
  const block = clientBlocks(await readClientYaml(context)).value(path);
  const find: FindLoad = (loads) => loads.find((each) => each.name === pipeLoad(pipe));
  const reloaded = await turnOff(
    context,
    {
      path,
      label: `pipe ${pipe}`,
      message: `Remove pipe ${pipe}`,
      block,
      files,
      restored: "Dipper put the pipe back: its files, and its listing in client.yaml.",
    },
    find,
  );
  const deleted = files.map(({ file }) => file);
  const removed = block === undefined ? {} : { removed: blockText(path, block) };
  const gone =
    reloaded === undefined
      ? "Dagster isn't set up here, so it drops the pipe's load when it next starts."
      : `Its load ${pipeLoad(pipe)} and its schedule are gone from Dagster.`;
  return { pipe, deleted, ...removed, next: `${gone} ${STAYS}` };
}
