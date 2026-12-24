// A Cube draft: a change to the model's files that Cube compiles for one connection alone, so a
// metric nobody has published can be run without the live model ever holding it
// (concept/metrics.md#adding-a-metric). Dipper writes the changed file into a folder the stack's
// Cube mounts, and signs its requests with the folder's name; the client's cube.js lays the
// folder's files over the model for those requests (docs/cube-conventions.md#connection).
import { randomUUID } from "node:crypto";
import { mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import type { Context } from "../command.ts";
import type { CubeConnection } from "../cube/client.ts";
import { required } from "../errors.ts";
import { ifMissing, type RepoFile } from "../repo/files.ts";

/** The model folder in a client repo. Cube names a model file by its path inside it. */
const MODEL = "model";

/** One model file as the draft has it. */
export interface DraftFile {
  /** The file's path in the client repo, such as model/cubes/orders.yml. */
  readonly file: string;
  readonly text: string;
  /**
   * Model files the change adds with this one, which Cube needs to compile it: the calendar cube
   * beside the first cube that joins it.
   */
  readonly beside?: readonly RepoFile[];
}

/** Refuses work that Cube runs as a draft where the stack keeps none. `doing` starts the sentence. */
export function requireCubeDrafts(context: Context, doing: string): void {
  required(
    context.cubeDrafts,
    `${doing} needs a folder Cube reads drafts from. Set DIPPER_DATA_DIR and have Cube mount its cube-drafts folder.`,
  );
}

/**
 * Writes the file as a draft, runs `run` with a connection that queries the draft, and removes
 * the draft whatever happens. Throws not_set_up where the stack keeps no drafts.
 */
export async function withCubeDraft<T>(
  context: Context,
  file: DraftFile,
  run: (cube: CubeConnection) => Promise<T>,
): Promise<T> {
  return withCubeDrafts(context, [file, ...(file.beside ?? [])], run);
}

/**
 * As withCubeDraft, for a change that reaches several model files: one draft holds them all. The
 * open drafts a preview reads go under them, so a file in both is as this change has it.
 */
export async function withCubeDrafts<T>(
  context: Context,
  files: readonly DraftFile[],
  run: (cube: CubeConnection) => Promise<T>,
): Promise<T> {
  const drafts = required(
    context.cubeDrafts,
    "This Dipper has nowhere to keep a draft for Cube to run, so it can't check a new metric. Set DIPPER_DATA_DIR and have Cube mount its cube-drafts folder.",
  );
  await sweep(drafts, context.now().getTime());
  const draft = randomUUID();
  const folder = join(drafts, draft);
  try {
    const under = [...(context.modelEdits ?? [])].map(([file, text]) => ({ file, text }));
    for (const { file, text } of [...under, ...files]) {
      const path = join(folder, relative(MODEL, file));
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, text);
    }
    return await run({ ...context.cube, draft });
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/** How long a draft may sit before it counts as left behind by a run that was cut off. */
const STALE_MS = 60 * 60_000;

/** Removes drafts older than an hour, which a run that was cut off left behind. */
async function sweep(folder: string, now: number): Promise<void> {
  const names = await readdir(folder).catch(ifMissing<string[]>([]));
  await Promise.all(
    names.map(async (name) => {
      const path = join(folder, name);
      const made = await stat(path).then((s) => s.mtimeMs, ifMissing(now));
      if (now - made > STALE_MS) {
        await rm(path, { recursive: true, force: true });
      }
    }),
  );
}
