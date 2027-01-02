// How a custom app's saved checks went on the exact version at hand, and what that means for
// publishing (concept/custom-apps.md#testing-a-custom-app).
import {
  checksToAcknowledge,
  CustomInteractionPath,
  CustomSavedPath,
  type App,
  type CustomSavedCheck,
  type CustomSavedChecks,
} from "@dipper/contracts";
import { Value } from "typebox/value";
import { personKey, personOf } from "../../access/person.ts";
import type { Context } from "../../command.ts";
import { CommandError } from "../../errors.ts";
import { listed } from "../../listed.ts";
import { packageHashOf } from "./files.ts";

export const isInteraction = (path: string): boolean => Value.Check(CustomInteractionPath, path);

export function savedPaths(files: Readonly<Record<string, string>>): string[] {
  return Object.keys(files)
    .filter((path) => Value.Check(CustomSavedPath, path))
    .toSorted();
}

/** What an interaction saw can hold data only the person it ran as may read. */
function shownTo(context: Context, by: string, check: CustomSavedCheck): CustomSavedCheck {
  return personKey(by) === personOf(context) ||
    !isInteraction(check.path) ||
    check.problems.length === 0
    ? check
    : { ...check, problems: [`Run the checks yourself to see what ${by} saw.`] };
}

/** The package's saved checks with their results on exactly this version. Unset without any. */
export async function savedChecks(
  context: Context,
  app: App,
  files: Readonly<Record<string, string>>,
): Promise<CustomSavedChecks | undefined> {
  const paths = savedPaths(files);
  if (paths.length === 0) {
    return undefined;
  }
  const run = (await context.checkRuns?.get(app.id))?.draft;
  if (run === undefined || run.packageHash !== packageHashOf(app, files)) {
    return {
      checks: paths.map((path) => ({ path, status: "not_run", live: false, problems: [] })),
    };
  }
  const { ranAt, by, checks } = run;
  return { ranAt, by, checks: checks.map((check) => shownTo(context, by, check)) };
}

/** Why the saved checks keep the draft from publishing, whatever the person accepts. */
function savedCheckProblems(saved: CustomSavedChecks | undefined): string[] {
  if (saved === undefined) {
    return [];
  }
  if (saved.checks.some(({ status }) => status === "not_run")) {
    return [
      "The saved checks haven't run on this version. Run them in Review or with app.custom.test.",
    ];
  }
  return saved.checks
    .filter(({ status, live }) => status === "failed" && !live)
    .map(({ path, problems }) => `${path} failed. ${problems.join(" ")}`.trim());
}

/** Every problem publishing meets. The saved checks can only run once the rest are fixed. */
export const withSavedProblems = (
  problems: readonly string[],
  saved: CustomSavedChecks | undefined,
): string[] => (problems.length > 0 ? [...problems] : savedCheckProblems(saved));

/** Refuses until the caller names every check that needs the person's word. */
export function mustAcknowledge(
  saved: CustomSavedChecks | undefined,
  acknowledged: readonly string[],
): void {
  const open = checksToAcknowledge(saved).filter((path) => !acknowledged.includes(path));
  if (open.length > 0) {
    throw new CommandError(
      "invalid_input",
      `These saved checks failed against live data or couldn't run: ${listed(open)}. Tell the person what happened. If they accept it, publish again with acknowledge naming each one.`,
    );
  }
}
