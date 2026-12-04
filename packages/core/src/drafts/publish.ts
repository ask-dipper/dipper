// Publish (concept/edit-lifecycle.md): validates the whole draft, writes the app file, and commits
// it as the person with a message made from the changes, without pushing. The draft goes once it
// is published (release.ts).
import { accessNames } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { appFile } from "../apps/files.ts";
import type { App } from "../apps/schema.ts";
import { finishSketch } from "../apps/sketch.ts";
import { appCubeProblems } from "../apps/validate.ts";
import type { Context } from "../command.ts";
import { publishMessage } from "./message.ts";
import { draftIn, draftsOf, openHeld } from "./open.ts";
import { publishWith, type Ready } from "./release.ts";
import type { DraftBody } from "./schema.ts";
import { titlesIn } from "./state.ts";
import { mustBeRead } from "./store.ts";
import { stateOf } from "./view.ts";

/**
 * What publish did: the app as published, and the commit message it wrote. A warning says the
 * draft couldn't be cleared; it clears itself the next time it opens.
 */
export interface Published {
  readonly app: App;
  readonly message: string;
  readonly warning?: string;
}

/** The problems only Cube can show, such as a member the model lacks. */
async function cubeProblems(context: Context, app: App): Promise<string[]> {
  const access = await readAccessFile(context.repoDir);
  const { repoDir, cube, weekStart } = context;
  return appCubeProblems(app, { repoDir, cube, weekStart, ...accessNames(access) });
}

/** The app's draft, opened to publish. A draft that changed since `expected` isn't published. */
async function ready(
  context: Context,
  id: string,
  expected: number | undefined,
): Promise<Ready<DraftBody, App>> {
  const opened = await openHeld(context, id, { change: true });
  mustBeRead(opened.stored, { id, expected, get: "app.draft.get" });
  const draft = draftIn(opened);
  const state = stateOf(context, opened, draft);
  // Cube is asked only about a draft with no problems of its own.
  const doc = state.doc.clone();
  const made = state.app === undefined ? undefined : finishSketch(doc, state.app);
  const ownProblems = made === undefined || state.problems.length > 0;
  return {
    store: draftsOf(context),
    id,
    file: appFile(id),
    version: opened.stored.version,
    draft,
    before: opened.text,
    made,
    problems: ownProblems ? state.problems : await cubeProblems(context, made),
    text: () => doc.toString(),
    message: (app) =>
      publishMessage(
        app.title,
        draft.entries,
        titlesIn(state.published, app),
        opened.text === undefined,
      ),
  };
}

/**
 * Publishes the app's draft. With `expected`, the draft's version the caller read, a draft that
 * changed since is a conflict.
 */
export async function publishDraft(
  context: Context,
  id: string,
  expected?: number,
): Promise<Published> {
  const { made: app, ...published } = await publishWith(context, async () =>
    ready(context, id, expected),
  );
  return { app, ...published };
}
