// Replays every check saved with a custom app's draft and keeps the result for that exact version
// (concept/custom-apps.md#testing-a-custom-app).
import type { App, CustomSavedCheck } from "@dipper/contracts";
import type { Context } from "../../command.ts";
import { storeOf } from "../../drafts/store.ts";
import { CommandError } from "../../errors.ts";
import { withWriteLock } from "../../repo/lock.ts";
import { pageTarget } from "../capture-target.ts";
import type { Capture } from "../render.ts";
import { readCustomPackage } from "./draft.ts";
import { packageHashOf } from "./files.ts";
import { interact } from "./interact.ts";
import type { InteractionReport } from "./interaction-result.ts";
import { parseInteraction } from "./interaction.ts";
import type { CheckRun } from "./check-runs.ts";
import { isInteraction, savedPaths } from "./saved-checks.ts";
import type { CustomPackageView } from "./schema.ts";
import { unitTestProblems } from "./unit-tests.ts";

type Target = Pick<Capture, "url" | "renderToken" | "signal">;

/** Each check opens a browser of its own, so only a few run at once. */
const AT_ONCE = 3;
const MISSING = "Saved checks need Dipper's web server (DIPPER_WEB_URL).";

/** The package as it is now, refused when it isn't the draft version the caller read. */
export async function readVersion(
  context: Context,
  app: string,
  draft: boolean,
  expected?: number,
): Promise<{ pkg: CustomPackageView; version: number | undefined; packageHash: string }> {
  if (!draft && expected !== undefined) {
    throw new CommandError("invalid_input", "A version needs draft: true.");
  }
  const version = draft ? (await storeOf(context.drafts).get(app)).version : undefined;
  const pkg = await readCustomPackage(context, app, draft);
  if (expected !== undefined && version !== expected) {
    throw new CommandError(
      "conflict",
      "The draft changed. Read app.draft.get and test the new version.",
    );
  }
  return { pkg, version, packageHash: packageHashOf(pkg.app, pkg.files) };
}

/** Refuses a result when the app changed while it was tested. */
export async function verifyVersion(
  context: Context,
  app: string,
  version: number | undefined,
  packageHash: string,
): Promise<void> {
  const current = await readCustomPackage(context, app, version !== undefined);
  if (
    packageHashOf(current.app, current.files) !== packageHash ||
    (version !== undefined && (await storeOf(context.drafts).get(app)).version !== version)
  ) {
    throw new CommandError(
      "conflict",
      "The app changed during the test. Run it again against the new version.",
    );
  }
}

function testTarget(context: Context, app: App, test: string): Target {
  const target = pageTarget(app, new URLSearchParams({ draft: "1", test }), context, MISSING);
  const url = new URL(target.url);
  url.pathname = `/api/custom-apps/${app.id}/frame`;
  return { ...target, url: url.href, ...stopsWith(context) };
}

function stopsWith({ signal }: Context): Pick<Target, "signal"> {
  return signal === undefined ? {} : { signal };
}

/** Who is viewing is fixed for the run. Anything else the app reads can change on its own. */
const readLiveData = ({ initial, steps }: InteractionReport): boolean =>
  [initial, ...steps].some(({ reads }) => reads.some(({ method }) => method !== "user.current"));

async function replay(
  context: Context,
  { app, files }: CustomPackageView,
  path: string,
): Promise<CustomSavedCheck> {
  const parsed = parseInteraction(path, files[path] ?? "");
  if ("problem" in parsed) {
    return { path, status: "failed", live: false, problems: [parsed.problem] };
  }
  const target = pageTarget(app, new URLSearchParams({ customCapture: "draft" }), context, MISSING);
  const report = await interact({ ...target, ...stopsWith(context) }, parsed.steps);
  const live = readLiveData(report);
  if (report.status !== "failed") {
    return { path, status: "passed", live, problems: [] };
  }
  const last = report.steps.at(-1);
  const where =
    last === undefined
      ? "On opening"
      : `Step ${String(report.steps.length)}, ${last.action} “${last.target}”`;
  const problems = (last ?? report.initial).problems.map((problem) => `${where}: ${problem}`);
  return { path, status: "failed", live, problems };
}

async function runOne(
  context: Context,
  pkg: CustomPackageView,
  path: string,
): Promise<CustomSavedCheck> {
  try {
    if (isInteraction(path)) {
      return await replay(context, pkg, path);
    }
    const problems = await unitTestProblems(testTarget(context, pkg.app, path));
    return { path, status: problems.length === 0 ? "passed" : "failed", live: false, problems };
  } catch (error) {
    // Nothing was learned about the app, so say so instead of failing the check.
    if (!(error instanceof CommandError) || context.signal?.aborted === true) {
      throw error;
    }
    return { path, status: "unavailable", live: false, problems: [error.message] };
  }
}

async function runAll(
  context: Context,
  pkg: CustomPackageView,
  paths: readonly string[],
): Promise<CustomSavedCheck[]> {
  const done = new Map<string, CustomSavedCheck>();
  const waiting = [...paths];
  const worker = async (): Promise<void> => {
    for (let path = waiting.shift(); path !== undefined; path = waiting.shift()) {
      done.set(path, await runOne(context, pkg, path));
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  return paths.flatMap((path) => done.get(path) ?? []);
}

/** Runs the draft's saved checks as the caller and keeps the result, replacing the last run's. */
export async function runSavedChecks(
  context: Context,
  id: string,
  expected?: number,
): Promise<CheckRun & { readonly version: number }> {
  const store = storeOf(context.checkRuns);
  const { pkg, version = 0, packageHash } = await readVersion(context, id, true, expected);
  if (pkg.problems.length > 0) {
    throw new CommandError(
      "invalid_input",
      `Fix the draft before running its checks: ${pkg.problems.join(" ")}`,
    );
  }
  const paths = savedPaths(pkg.files);
  if (paths.length === 0) {
    throw new CommandError("not_found", `${pkg.app.title} has no saved checks under tests/.`);
  }
  const checks = await runAll(context, pkg, paths);
  await verifyVersion(context, id, version, packageHash);
  const run = { ranAt: context.now().toISOString(), by: context.person.email, packageHash, checks };
  await withWriteLock(
    context.repoDir,
    async () => store.update(id, (await store.get(id)).version, run),
    { signal: context.signal },
  );
  return { ...run, version };
}
