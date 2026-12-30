// What only Cube can say stops an app's draft from publishing, such as a metric that a group
// the app is shared with can't see. Review and app.edit say it with the check a publish runs, so
// nobody finds out only once Publish refuses.
import type { App } from "@dipper/contracts";
import type { Context } from "../../command.ts";
import type { CubeConnection } from "../../cube/client.ts";
import { CommandError } from "../../errors.ts";
import { modelFiles, modelVersion } from "../../model/model.ts";
import { appCubeProblems, membersOf } from "../validate.ts";
import type { DraftView } from "./schema.ts";

/** An edit is saved by now, so it doesn't wait for a slow Cube. A page asks again in seconds. */
const WAIT_MS = 2000;

const UNCHECKED =
  "Dipper couldn't finish checking this draft against your data. Publishing checks it again.";

// Every open page reads its draft every five seconds, and an agent edits one many times in a row.
// Keep the member lists Cube gave until the model changes, or for half a minute, since Cube can
// take a moment to load a changed one. Each list is kept under its exact groups. A publish always
// asks Cube itself.
const KEPT_MS = 30_000;
const MAX_KEPT = 4;
type Metas = NonNullable<CubeConnection["metas"]>;
const kept = new Map<string, { readonly until: number; readonly metas: Metas }>();

async function keptMetas({ cube, repoDir }: Context): Promise<Metas> {
  const version = modelVersion(await modelFiles(repoDir, "model"));
  const key = JSON.stringify([repoDir, cube.apiUrl, version, cube.draft]);
  const found = kept.get(key);
  const now = performance.now();
  if (found !== undefined && found.until > now) {
    return found.metas;
  }
  kept.delete(key);
  const [oldest] = kept.keys();
  if (oldest !== undefined && kept.size >= MAX_KEPT) {
    kept.delete(oldest);
  }
  const metas: Metas = new Map();
  kept.set(key, { until: now + KEPT_MS, metas });
  return metas;
}

/** What a publish would refuse the app for, over the model the context reads. */
export async function problemsOver(context: Context, app: App): Promise<string[]> {
  const metas = await keptMetas(context);
  return appCubeProblems({ ...context, cube: { ...context.cube, metas } }, app);
}

/** A new app has nothing in it to ask Cube about yet. */
const isEmpty = (app: App): boolean =>
  Array.isArray(app.layout) &&
  app.layout.length === 0 &&
  Object.keys(app.datasets ?? {}).length === 0 &&
  membersOf(app).length === 0;

/** The draft with what a publish would refuse it for. One with other problems needs those fixed first. */
export async function withCubeProblems(context: Context, view: DraftView): Promise<DraftView> {
  if (view.app === null || view.problems.length > 0 || isEmpty(view.app)) {
    return view;
  }
  const late = Promise.withResolvers<undefined>();
  const timer = setTimeout(() => {
    late.resolve(undefined);
  }, WAIT_MS);
  try {
    const problems = await Promise.race([problemsOver(context, view.app), late.promise]);
    if (problems === undefined) {
      return { ...view, unchecked: UNCHECKED };
    }
    return problems.length === 0 ? view : { ...view, problems, draws: true };
  } catch (error) {
    if (error instanceof CommandError) {
      return { ...view, unchecked: UNCHECKED };
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
