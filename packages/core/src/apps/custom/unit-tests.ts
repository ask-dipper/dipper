// Runs a custom app's small tests (concept/custom-apps.md#testing-a-custom-app). Test code is as
// untrusted as the app's, so it runs in Chromium's sandbox with no data, credentials or network,
// never in Dipper's process.
import Type from "typebox";
import { Value } from "typebox/value";
import { CommandError } from "../../errors.ts";
import { runTestPage, type Capture } from "../render.ts";

/** How long one test file may take once its page is open. */
const FILE_TIMEOUT = 15_000;
const MAX_PROBLEMS = 8;
const MAX_PROBLEM = 300;

/** What the test document writes (packages/server/src/custom-test-kit.ts). */
const Report = Type.Array(
  Type.Object({ name: Type.String(), problem: Type.Optional(Type.String()) }),
);

function problemsIn(report: string): string[] {
  let results: unknown;
  try {
    results = JSON.parse(report);
  } catch (error) {
    if (!(error instanceof SyntaxError)) {
      throw error;
    }
    return ["The tests reported a result Dipper couldn't read."];
  }
  if (!Value.Check(Report, results)) {
    return ["The tests reported a result Dipper couldn't read."];
  }
  if (results.length === 0) {
    return ["The file has no tests."];
  }
  return results.flatMap(({ name, problem }) =>
    problem === undefined ? [] : [`${name}: ${problem}`],
  );
}

/** Why the file's tests fail, or nothing when all pass. Throws when they couldn't run. */
export async function unitTestProblems(
  target: Pick<Capture, "url" | "renderToken" | "signal">,
): Promise<string[]> {
  const { status, refusal, report } = await runTestPage(target, FILE_TIMEOUT);
  if (status === 400) {
    // The server answers 400 when the test file or the app code it imports doesn't compile.
    return [(refusal ?? "").slice(0, MAX_PROBLEM)];
  }
  if (refusal !== undefined) {
    throw new CommandError("upstream", "Dipper's web server didn't send the tests.");
  }
  if (report === undefined) {
    return [`The tests didn't finish within ${String(FILE_TIMEOUT / 1000)} seconds.`];
  }
  return problemsIn(report)
    .slice(0, MAX_PROBLEMS)
    .map((problem) => problem.slice(0, MAX_PROBLEM));
}
