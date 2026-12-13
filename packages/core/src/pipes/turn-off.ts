// Unpublishing a client's own pipe (concept/connectors.md#a-published-pipe): one commit as the
// person deletes its file, its Python, its dbt source file, and its listing in client.yaml, and
// Dagster loads the client again until its load is gone, as for source.remove. Dipper refuses while
// a client model reads the pipe's tables, or a run of its load is queued or running, and puts it all
// back if Dagster can't load the client without it. Its raw tables stay until source.data.remove,
// and its key until source.key.remove.
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { repoText } from "../repo/files.ts";
import { readClientYaml } from "../loads/current.ts";
import { blockText } from "../sources/client-yaml.ts";
import {
  blockIn,
  modelReasons,
  readModels,
  runsOf,
  turnOff,
  type Find,
} from "../sources/turn-off.ts";
import { sourceFile } from "../sources/dbt-source.ts";
import { pipeCodeFile, pipeFile } from "./draft.ts";
import { pipeLoad } from "./turn-on.ts";

/** What source.pipe.remove returns. */
export interface RemovedPipe {
  readonly pipe: string;
  readonly deleted: string[];
  readonly removed?: string;
  readonly next: string;
}

const STAYS =
  "Its raw tables stay in the warehouse until source.data.remove, and its key stays saved until source.key.remove.";

/** The pipe's files in the client repo, each with what it holds: its own, its Python, its dbt source. */
async function filesOf(context: Context, pipe: string): Promise<{ file: string; text: string }[]> {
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

/** Refuses while a client model reads the pipe's raw tables, or a run of its load is in flight. */
async function mustBeUnused(context: Context, pipe: string): Promise<void> {
  const [models, runs] = await Promise.all([
    readModels(context.repoDir, pipe),
    runsOf(context, (job) => job === pipeLoad(pipe)),
  ]);
  const readers = models.filter(({ sources }) => sources.includes(pipe)).map(({ name }) => name);
  const reasons = modelReasons(pipe, [], readers.toSorted());
  if (runs.length > 0) {
    reasons.push(
      `Runs of its load are queued or running: ${runs.join(", ")}. run.cancel stops them, or they end by themselves.`,
    );
  }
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
  const block = blockIn(await readClientYaml(context), path);
  const find: Find = (loads) => loads.find((each) => each.name === pipeLoad(pipe));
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
