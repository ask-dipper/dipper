// A Cube draft: a change to the model's files that Cube compiles for one connection alone, so a
// metric nobody has published can be run without the live model ever holding it
// (concept/metrics.md#adding-a-metric). Dipper writes the changed file into a folder the stack's
// Cube mounts, and signs its requests with the folder's name; the client's cube.js lays the
// folder's files over the model for those requests (docs/cube-conventions.md#connection).
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import type { Context } from "../command.ts";
import type { CubeConnection } from "../cube/client.ts";
import { compileAhead } from "../cube/compile-ahead.ts";
import { required, ifMissing } from "../errors.ts";
import type { RepoFile } from "../repo/files.ts";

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
 * the draft whatever happens. Throws not_set_up where the stack keeps no drafts. For a change
 * Cube runs once: withSavedDraft is for one it runs again.
 */
export async function withCubeDraft<T>(
  context: Context,
  file: DraftFile,
  run: (cube: CubeConnection) => Promise<T>,
): Promise<T> {
  const texts = new Map([...(context.modelEdits ?? []), ...draftEntries([file])]);
  return withBriefDraft(context, randomUUID(), texts, run);
}

/** Starts the id of a draft that Cube compiles without the model (stack/cube/dipper.js). */
const STANDALONE = "standalone-";

/**
 * As withCubeDraft, for a cube that reads the warehouse and names nothing in the model. Cube
 * compiles it alone, which spares each look at the warehouse the time the whole model takes.
 */
export async function withStandaloneCube<T>(
  context: Context,
  { file, text }: DraftFile,
  run: (cube: CubeConnection) => Promise<T>,
): Promise<T> {
  return withBriefDraft(context, `${STANDALONE}${randomUUID()}`, new Map([[file, text]]), run);
}

/** Keeps the files as the draft of that id only while `run` runs. */
async function withBriefDraft<T>(
  context: Context,
  draft: string,
  texts: ReadonlyMap<string, string>,
  run: (cube: CubeConnection) => Promise<T>,
): Promise<T> {
  const { cube, close } = await openBriefDraft(context, draft, texts);
  try {
    return await run(cube);
  } finally {
    await close();
  }
}

/** A draft that stays until it is closed. One never closed is swept as a stale draft is. */
export interface OpenCube {
  readonly cube: CubeConnection;
  readonly close: () => Promise<void>;
}

/** As withStandaloneCube, for a download, which reads its pages after the call that opened it. */
export async function openStandaloneCube(
  context: Context,
  { file, text }: DraftFile,
): Promise<OpenCube> {
  return openBriefDraft(context, `${STANDALONE}${randomUUID()}`, new Map([[file, text]]));
}

async function openBriefDraft(
  context: Context,
  draft: string,
  texts: ReadonlyMap<string, string>,
): Promise<OpenCube> {
  const folder = join(await draftsFolder(context), draft);
  const close = async () => rm(folder, { recursive: true, force: true });
  try {
    await writeDraft(folder, texts);
  } catch (error) {
    await close();
    throw error;
  }
  return { cube: { ...context.cube, draft }, close };
}

/**
 * As withCubeDraft, for a change someone previews and then publishes, which may reach several
 * model files. The draft is named for what it holds and stays for a while, so Cube, which
 * compiles the whole model for each draft, answers a publish from the model it compiled for the
 * preview. The open drafts a preview reads go under the files, so a file in both is as this
 * change has it.
 */
export async function withSavedDraft<T>(
  context: Context,
  files: readonly DraftFile[],
  run: (cube: CubeConnection) => Promise<T>,
): Promise<T> {
  const { cube } = await overlaidModel(context, draftEntries(files));
  return run(cube);
}

/** Pair the files Cube will read with the same files for local checks, including any open drafts. */
export async function overlaidModel(
  context: Context,
  edits: Iterable<readonly [string, string]>,
): Promise<Context> {
  const drafts = await draftsFolder(context);
  const texts = new Map([...(context.modelEdits ?? []), ...edits]);
  const inOrder = [...texts].toSorted(([a], [b]) => (a < b ? -1 : 1));
  const draft = createHash("sha256").update(JSON.stringify(inOrder)).digest("hex");
  const folder = join(drafts, draft);
  if (!(await usedNow(folder, context.now()))) {
    await placeDraft(folder, texts);
  }
  return { ...context, cube: { ...context.cube, draft }, modelEdits: texts };
}

/**
 * Has Cube compile the draft withSavedDraft would run for these files, so the preview of a draft
 * someone just saved finds it compiled. Nothing waits for it, and a failure shows in the preview.
 */
export function compileDraftAhead(context: Context, files: readonly DraftFile[]): void {
  if (context.served === true && context.cubeDrafts !== undefined) {
    withSavedDraft(context, files, async (cube) => compileAhead(context, cube)).catch(
      () => undefined,
    );
  }
}

/** The folder Cube reads drafts from, without those left behind. */
async function draftsFolder(context: Context): Promise<string> {
  const drafts = required(
    context.cubeDrafts,
    "This Dipper has nowhere to keep a draft for Cube to run, so it can't check a new metric. Set DIPPER_DATA_DIR and have Cube mount its cube-drafts folder.",
  );
  await sweep(drafts, context.now().getTime());
  return drafts;
}

/** The entries for this change, including any accompanying files. */
function draftEntries(files: readonly DraftFile[]) {
  return files
    .flatMap((file) => [file, ...(file.beside ?? [])])
    .map(({ file, text }) => [file, text] as const);
}

async function writeDraft(folder: string, texts: ReadonlyMap<string, string>): Promise<void> {
  for (const [file, text] of texts) {
    const path = join(folder, relative(MODEL, file));
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
  }
}

/** Marks the draft as used, so it isn't swept. False when it isn't there. */
async function usedNow(folder: string, now: Date): Promise<boolean> {
  return utimes(folder, now, now).then(() => true, ifMissing(false));
}

/**
 * Writes the draft beside its place and moves it there, so Cube never reads one half written.
 * When another call placed the same draft first, that one stays.
 */
async function placeDraft(folder: string, texts: ReadonlyMap<string, string>): Promise<void> {
  const making = `${folder}.${randomUUID()}`;
  try {
    await writeDraft(making, texts);
    await rename(making, folder);
  } catch (error) {
    if (!existsSync(folder)) {
      throw error;
    }
  } finally {
    await rm(making, { recursive: true, force: true });
  }
}

/** How long a draft may sit unused before it is removed. */
const STALE_MS = 60 * 60_000;

/** Removes drafts nothing has used for an hour: a saved one, or one a run that was cut off left. */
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
