// A project the operator has already reviewed and committed on a local branch. It isn't a
// model draft. The name on its dbt_check runs can't be the name of a dbt model.
import { hasRole } from "../access/access.ts";
import type { Context } from "../command.ts";
import { isAncestor, revParseAtRoot } from "../repo/git.ts";

export const projectTag = (commit: string): string => `project/${commit}`;

/** Only a project staged explicitly for review, never a draft, an arbitrary ref or HEAD. */
export async function preparedProject(context: Context): Promise<string | undefined> {
  if (context.dbtChecks === undefined || !hasRole(context.person, "developer")) {
    return undefined;
  }
  const [commit] =
    (await revParseAtRoot(context.repoDir, [
      "--verify",
      "refs/heads/dipper/project-check^{commit}",
    ])) ?? [];
  return commit !== undefined && !(await isAncestor(context.repoDir, commit, "HEAD"))
    ? commit
    : undefined;
}

/** The latest full check must have built this exact commit. A later retry supersedes it. */
export async function projectCheck(context: Context, commit: string): Promise<string | undefined> {
  const check = await context.dbtChecks?.latest(projectTag(commit), context.signal);
  if (
    check?.commit !== commit ||
    check.run.status !== "succeeded" ||
    check.failed !== 0 ||
    check.problems.length !== 0
  ) {
    return undefined;
  }
  return check.run.id;
}
