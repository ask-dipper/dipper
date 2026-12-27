// Dashboard previews share draft.query's model and permissions. Neither the published app nor its
// publish checks read this model. See concept/edit-lifecycle.md#app-drafts.
import type { App } from "@dipper/contracts";
import { policyNamesOf } from "../access/access.ts";
import { changeAppDraft, readDraftView, type NextAppDraft } from "../apps/drafts/draft.ts";
import type { CubeDraftsRead, DraftView } from "../apps/drafts/schema.ts";
import { mayRun } from "../calls/command.ts";
import type { Context } from "../command.ts";
import { cubeCouldNotRun } from "../cube/client.ts";
import { visibleMeta } from "../cube/request.ts";
import { hashOf } from "../drafts/text-edit.ts";
import { CommandError } from "../errors.ts";
import { withSavedDraft } from "../model/cube-draft.ts";
import { modelFiles } from "../model/model.ts";
import { perFiles } from "../repo/live-files.ts";
import { offers } from "../surface.ts";
import { draftsBehind } from "./app-cube-sources.ts";
import { allOpenCubeDrafts, layFitting, type OpenCubeDraft } from "./draft-overlay.ts";
import { draftQuery } from "./draft-query.ts";

interface OverCubeDrafts {
  readonly context: Context;
  readonly cubeDrafts?: CubeDraftsRead;
}

// Cube retries a failed compile on every read. Spare it the editor's five-second refreshes and
// each card's query until a file changes. Keep only the refusal, never data, for this audience.
const liveVersion = perFiles((files) => hashOf(JSON.stringify(files)));
const failures = new Map<string, { until: number; error: CommandError }>();
const RETRY_MS = 30_000;
const MAX_FAILURES = 64;

async function checkModel(over: Context, version: string): Promise<void> {
  const { cube, person } = over;
  const key = JSON.stringify([
    over.repoDir,
    cube.apiUrl,
    version,
    cube.draft,
    person.email,
    policyNamesOf(person),
  ]);
  const previous = failures.get(key);
  if (previous !== undefined && previous.until > over.now().getTime()) {
    throw previous.error;
  }
  failures.delete(key);
  try {
    await visibleMeta(over);
  } catch (error) {
    if (!(error instanceof CommandError)) {
      throw error;
    }
    // A timeout, failed connection or unavailable server doesn't tell us this model is bad.
    // Leave it selected and let the data read report the outage rather than show published rows.
    if (!cubeCouldNotRun(error, 500) && error.code !== "invalid_input") {
      return;
    }
    const oldest = failures.keys().next().value;
    if (oldest !== undefined && failures.size >= MAX_FAILURES) {
      failures.delete(oldest);
    }
    failures.set(key, { until: over.now().getTime() + RETRY_MS, error });
    throw error;
  }
}

/** Ask Cube once for the combined model, sharing the catalog with the rest of this read. */
async function compiled(
  context: Context,
  edits: ReadonlyMap<string, string>,
  version: string,
): Promise<Context> {
  const files = [...edits].map(([file, text]) => ({ file, text }));
  return withSavedDraft(context, files, async (cube) => {
    const over = { ...context, cube, modelEdits: edits };
    await checkModel(over, version);
    return over;
  });
}

/** Normally one compile suffices. Only on failure, try adding each draft separately so that
 * one broken cube doesn't cost the other cards their previews. */
async function preview(
  context: Context,
  behind: readonly OpenCubeDraft[],
  seen: readonly OpenCubeDraft[],
  version: string,
): Promise<OverCubeDrafts> {
  const { edits, drafts, warnings } = await layFitting(context, behind, seen);
  if (edits.size === 0) {
    return { context, cubeDrafts: { drafts, warnings } };
  }
  try {
    return { context: await compiled(context, edits, version), cubeDrafts: { drafts, warnings } };
  } catch (error) {
    if (!(error instanceof CommandError)) {
      throw error;
    }
    if (behind.length === 1) {
      const names = drafts.map(({ name }) => name).join(", ");
      return {
        context,
        cubeDrafts: {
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
    working = await compiled(context, candidate, version);
  });
  return { context: working, cubeDrafts: { drafts: fitted.drafts, warnings: fitted.warnings } };
}

/** Analyses keep their rows, and custom apps their checks, for publishing. Neither reads drafts. */
export async function overCubeDrafts(context: Context, app: App): Promise<OverCubeDrafts> {
  if (
    context.cubeDrafts === undefined ||
    app.analysis === true ||
    app.custom !== undefined ||
    app.workbook !== undefined ||
    !mayRun(context.person, draftQuery) ||
    !offers(context.surface, draftQuery)
  ) {
    return { context };
  }
  const seen = await allOpenCubeDrafts(context);
  if (seen.length === 0) {
    return { context };
  }
  const live = await modelFiles(context.repoDir, "model");
  const behind = draftsBehind(app, live, seen);
  return behind.length === 0 ? { context } : preview(context, behind, seen, liveVersion(live));
}

/** The context to read an app with, as published or as its draft, as the command's input asks. */
export async function contextToRead(
  context: Context,
  app: App,
  {
    draft,
    publishedCubes,
  }: {
    readonly draft?: boolean | undefined;
    readonly publishedCubes?: boolean | undefined;
  },
): Promise<Context> {
  return draft === true && publishedCubes !== true
    ? (await overCubeDrafts(context, app)).context
    : context;
}

/** The app's draft for the person, with the open Cube drafts its preview reads. */
export async function readPreviewedDraft(
  context: Context,
  id: string,
  publishedCubes = false,
): Promise<DraftView> {
  const view = await readDraftView(context, id);
  return publishedCubes ? view : withPreview(context, view);
}

/** Prepare Review under the write lock, then let go of it before asking Cube. */
export async function editAndPreview(
  context: Context,
  id: string,
  next: NextAppDraft,
  expected?: number,
): Promise<DraftView> {
  return withPreview(context, await changeAppDraft(context, id, next, expected));
}

async function withPreview(context: Context, view: DraftView): Promise<DraftView> {
  if (view.app === null) {
    return view;
  }
  const { cubeDrafts } = await overCubeDrafts(context, view.app);
  return cubeDrafts === undefined ? view : { ...view, cubeDrafts };
}
