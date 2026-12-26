// Dashboard previews share draft.query's model and permissions. Neither the published app nor its
// publish checks read this model. See concept/edit-lifecycle.md#app-drafts.
import type { App } from "@dipper/contracts";
import { readDraftView } from "../apps/drafts/draft.ts";
import type { CubeDraftsRead, DraftView } from "../apps/drafts/schema.ts";
import { membersOf } from "../apps/validate.ts";
import { mayRun } from "../calls/command.ts";
import type { Context } from "../command.ts";
import { cubeCouldNotRun } from "../cube/client.ts";
import { visibleMeta } from "../cube/request.ts";
import { CommandError } from "../errors.ts";
import { withSavedDraft } from "../model/cube-draft.ts";
import { cubesInFiles, modelFiles } from "../model/model.ts";
import { viewsIn } from "../model/view-reach.ts";
import type { LiveFile } from "../repo/live-files.ts";
import { offers } from "../surface.ts";
import { allOpenCubeDrafts, cubeOf, layFitting, type OpenCubeDraft } from "./draft-overlay.ts";
import { draftQuery } from "./draft-query.ts";

interface OverCubeDrafts {
  readonly context: Context;
  readonly read: CubeDraftsRead;
}

function addPath(cubes: Set<string>, path: string): void {
  for (const cube of path.split(".")) {
    cubes.add(cube);
  }
}

/** A file edit replaces every cube or view in the file, not just the one it was saved under. */
function readFrom(files: readonly LiveFile[], names: ReadonlySet<string>) {
  const cubes = new Set(names);
  const used = new Set<string>();
  for (const file of files) {
    for (const view of viewsIn(file)) {
      if (names.has(view.name)) {
        used.add(file.file);
        for (const path of view.cubes ?? []) {
          addPath(cubes, path.join_path);
        }
      }
    }
  }
  return { cubes, used };
}

/** Include drafts on the source cubes of both published and drafted views. */
async function draftsBehind(
  context: Context,
  members: readonly string[],
  open: readonly OpenCubeDraft[],
): Promise<OpenCubeDraft[]> {
  if (open.length === 0 || members.length === 0) {
    return [];
  }
  const names = new Set(members.map((member) => member.split(".", 1)[0] ?? member));
  const live = await modelFiles(context.repoDir, "model");
  const edited = open.flatMap((draft) =>
    draft.kind === "cube.view.edit" || draft.kind === "cube.edit" ? [draft.definition] : [],
  );
  const files = [...live, ...edited];
  const { cubes, used } = readFrom(files, names);
  for (const draft of open) {
    if (draft.kind === "cube.view" && names.has(draft.name)) {
      for (const { path } of draft.definition.paths) {
        addPath(cubes, path);
      }
    }
  }
  for (const file of files) {
    if (definesCube(file, cubes)) {
      used.add(file.file);
    }
  }
  return open.filter((draft) => {
    if (draft.kind === "cube.view.edit" || draft.kind === "cube.edit") {
      return cubes.has(draft.name) || used.has(draft.definition.file);
    }
    return cubes.has(cubeOf(draft) ?? draft.name);
  });
}

/** A hand-written model file may use syntax only Cube reads. */
function definesCube(file: LiveFile, cubes: ReadonlySet<string>): boolean {
  try {
    return cubesInFiles([file]).some(({ cube }) => cubes.has(cube.name));
  } catch (error) {
    if (error instanceof CommandError && error.code === "invalid_file") {
      return false;
    }
    throw error;
  }
}

/** Ask Cube once for the combined model, sharing the catalog with the rest of this read. */
async function compiled(context: Context, edits: ReadonlyMap<string, string>): Promise<Context> {
  const files = [...edits].map(([file, text]) => ({ file, text }));
  return withSavedDraft(context, files, async (cube) => {
    const over = { ...context, cube, modelEdits: edits };
    try {
      await visibleMeta(over);
    } catch (error) {
      // An outage doesn't tell us a draft is bad. Keep it selected and let the data read report
      // the outage, rather than silently substituting published data.
      if (
        !(error instanceof CommandError) ||
        cubeCouldNotRun(error) ||
        error.code === "invalid_input"
      ) {
        throw error;
      }
    }
    return over;
  });
}

/** Normally one compile suffices. Only on failure, try adding each draft separately so that
 * one broken cube doesn't cost the other cards their previews. */
async function preview(
  context: Context,
  behind: readonly OpenCubeDraft[],
  seen: readonly OpenCubeDraft[],
): Promise<OverCubeDrafts> {
  const { edits, drafts, warnings } = await layFitting(context, behind, seen);
  if (edits.size === 0) {
    return { context, read: { drafts, warnings } };
  }
  try {
    return { context: await compiled(context, edits), read: { drafts, warnings } };
  } catch (error) {
    if (!(error instanceof CommandError)) {
      throw error;
    }
    if (behind.length === 1) {
      const names = drafts.map(({ name }) => name).join(", ");
      return {
        context,
        read: {
          drafts: [],
          warnings: [
            `Cube couldn't compile ${names}, so this preview left it out: ${error.message}`,
          ],
        },
      };
    }
  }
  let working = context;
  const fitted = await layFitting(context, behind, seen, async (candidate) => {
    working = await compiled(context, candidate);
  });
  return { context: working, read: { drafts: fitted.drafts, warnings: fitted.warnings } };
}

/** Analyses keep their rows, and custom apps their checks, for publishing. Neither reads drafts. */
export async function overCubeDrafts(
  context: Context,
  app: App,
  extra: readonly string[] = [],
): Promise<OverCubeDrafts> {
  if (
    context.cubeDrafts === undefined ||
    app.analysis === true ||
    app.custom !== undefined ||
    app.workbook !== undefined ||
    !mayRun(context.person, draftQuery) ||
    !offers(context.surface, draftQuery)
  ) {
    return { context, read: { drafts: [], warnings: [] } };
  }
  const seen = await allOpenCubeDrafts(context);
  const behind = await draftsBehind(context, [...membersOf(app), ...extra], seen);
  return preview(context, behind, seen);
}

/** The context to read an app with, as published or as its draft, as the command's input asks. */
export async function contextToRead(
  context: Context,
  app: App,
  {
    draft,
    publishedCubes,
    members,
  }: {
    readonly draft?: boolean | undefined;
    readonly publishedCubes?: boolean | undefined;
    /** Members the request reads besides the app's own. */
    readonly members?: readonly string[];
  },
): Promise<Context> {
  return draft === true && publishedCubes !== true
    ? (await overCubeDrafts(context, app, members)).context
    : context;
}

/** The app's draft for the person, with the open Cube drafts its preview reads. */
export async function readPreviewedDraft(
  context: Context,
  id: string,
  publishedCubes = false,
): Promise<DraftView> {
  const view = await readDraftView(context, id);
  if (publishedCubes || view.app === null) {
    return view;
  }
  const { read } = await overCubeDrafts(context, view.app);
  return read.drafts.length + read.warnings.length === 0 ? view : { ...view, cubeDrafts: read };
}
