// Dashboard previews share draft.query's model and permissions. Neither the published app nor its
// publish checks read this model. See concept/edit-lifecycle.md#app-drafts.
import { kindOf, type App } from "@dipper/contracts";
import { policyNamesOf } from "../access/access.ts";
import { problemsOver, withCubeProblems } from "../apps/drafts/cube-problems.ts";
import { changeAppDraft, readDraftView, type NextAppDraft } from "../apps/drafts/draft.ts";
import { changeLiveDeck, isLiveDeck } from "../apps/drafts/live-deck.ts";
import type { CubeDraftsRead, DraftView, SavedDeck } from "../apps/drafts/schema.ts";
import { mayRun } from "../calls/command.ts";
import type { Context } from "../command.ts";
import { cubeCouldNotRun } from "../cube/client.ts";
import { visibleMeta } from "../cube/request.ts";
import { CommandError, ifRefused } from "../errors.ts";
import { overlaidModel } from "../model/cube-draft.ts";
import { modelFiles, modelVersion } from "../model/model.ts";
import { offers } from "../surface.ts";
import { draftsBehind, draftsNeeded } from "./app-cube-sources.ts";
import { allOpenCubeDrafts, layFitting, overlayOf, type OpenCubeDraft } from "./draft-overlay.ts";
import { draftQuery } from "./draft-query.ts";
import { FOR_AUTHORS } from "./roles.ts";

interface OverCubeDrafts {
  readonly context: Context;
  readonly cubeDrafts?: CubeDraftsRead;
}

// Cube retries a failed compile on every read. Spare it the editor's five-second refreshes and
// each card's query until a file changes. Keep only the refusal, never data, for this audience.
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
  const over = await overlaidModel(context, edits);
  await checkModel(over, version);
  return over;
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

/** Notebooks keep their rows, and custom apps their checks, for publishing. Neither reads drafts. */
export async function overCubeDrafts(context: Context, app: App): Promise<OverCubeDrafts> {
  if (
    context.cubeDrafts === undefined ||
    ["notebook", "custom", "spreadsheet"].includes(kindOf(app)) ||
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
  return behind.length === 0 ? { context } : preview(context, behind, seen, modelVersion(live));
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
  return publishedCubes ? withCubeProblems(context, view) : withPreview(context, view);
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

/**
 * Saves the change where the app's changes go: straight to a slide deck, which has no draft, and
 * to the draft of any other app, or of a deck whose draft was open before decks saved live.
 */
export async function saveChange(
  context: Context,
  id: string,
  next: NextAppDraft,
  expected?: number,
): Promise<DraftView | SavedDeck> {
  if (!(await isLiveDeck(context, id))) {
    return editAndPreview(context, id, next, expected);
  }
  if (expected !== undefined && expected !== 0) {
    throw new CommandError(
      "conflict",
      `${id} is a slide deck with no draft now: its changes are saved live. Read it with app.get, then make your change without a version.`,
    );
  }
  return changeLiveDeck(context, id, next);
}

async function withPreview(context: Context, view: DraftView): Promise<DraftView> {
  if (view.app === null) {
    return view;
  }
  const [checked, { cubeDrafts }] = await Promise.all([
    withCubeProblems(context, view),
    overCubeDrafts(context, view.app),
  ]);
  if (cubeDrafts === undefined) {
    return checked;
  }
  const needed = checked.draws === true ? await neededBy(context, view.app) : [];
  return {
    ...checked,
    cubeDrafts: { ...cubeDrafts, ...(needed.length === 0 ? {} : { needed }) },
  };
}

/**
 * The open drafts that hold what the published model lacks for this app, with those they build on,
 * when publishing them with it is all it takes. For the people who may publish them.
 */
async function neededBy(context: Context, app: App): Promise<CubeDraftsRead["drafts"]> {
  if (!mayRun(context.person, FOR_AUTHORS)) {
    return [];
  }
  const [live, open] = await Promise.all([
    modelFiles(context.repoDir, "model"),
    allOpenCubeDrafts(context),
  ]);
  const holding = draftsNeeded(app, live, open);
  if (holding.length === 0) {
    return [];
  }
  try {
    const { edits, drafts } = await overlayOf(context, holding);
    const problems = await problemsOver(await overlaidModel(context, edits), app);
    return problems.length === 0 ? drafts : [];
  } catch (error) {
    return ifRefused<CubeDraftsRead["drafts"]>(
      [],
      "conflict",
      "invalid_input",
      "invalid_file",
    )(error);
  }
}
