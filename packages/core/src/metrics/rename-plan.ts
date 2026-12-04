import type { Context } from "../command.ts";
import type { CubeQuery } from "../cube/schema.ts";
import { CommandError } from "../errors.ts";
import { changeRepoFile } from "../repo/change.ts";
import { withCubeDrafts } from "../model/cube-draft.ts";
import { runInCube } from "../model/publish.ts";
import { refuseBrokenViews } from "../model/view-check.ts";
import { renameInStores, type Rewritten, type StoreRename } from "./rename-stores.ts";

export interface RenamePlan extends StoreRename {
  readonly noun: string;
  readonly was: string;
  readonly name: string;
  readonly title: string;
  readonly files: readonly [Rewritten, ...Rewritten[]];
  readonly check: CubeQuery | undefined;
}

export interface Renamed {
  readonly name: string;
  readonly was: string;
  readonly title: string;
  /** The client repo files rewritten, with the cube's own file first. */
  readonly files: string[];
  /** What was renamed outside the repo: drafts, alerts, and people's Home. */
  readonly also: string[];
}

/** Checks the rewrite in a private Cube draft, then commits only if the files still match. */
export async function applyRename(
  context: Context,
  plan: () => Promise<RenamePlan>,
): Promise<Renamed> {
  const planned = await plan();
  const { check, files, name, was, title, noun } = planned;
  const [own, ...also] = files;
  await refuseBrokenViews(context.repoDir, new Map(files.map(({ file, text }) => [file, text])));
  if (check !== undefined) {
    const model = files.filter(({ file }) => file.startsWith("model/"));
    await withCubeDrafts(context, model, async (cube) =>
      runInCube(context, cube, { what: name, query: check, done: "renamed" }),
    );
  }
  const committed = await changeRepoFile(context, own.file, async () => {
    const again = await plan();
    if (JSON.stringify(again.files) !== JSON.stringify(files)) {
      throw new CommandError(
        "conflict",
        `The client repo changed while Cube was checking ${name}, so nothing was renamed. Try again.`,
      );
    }
    return {
      text: own.text,
      also,
      message: `Rename ${noun} ${was} to ${name}`,
      result: { name, was, title, files: files.map(({ file }) => file) },
    };
  });
  return { ...committed, also: await renameInStores(context, planned) };
}
