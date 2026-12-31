// A reviewed import is already a Git commit, not a collection of open drafts.
// Only the commit the developer saw and checked can become live.
import Type from "typebox";
import { defineCommand } from "../command.ts";
import { checksOf, dbtScope } from "../dbt/draft-checks.ts";
import { startBuild } from "../dbt/publish.ts";
import { CommandError } from "../errors.ts";
import { CHECK_TAGS } from "../loads/dbt-checks.ts";
import { actor } from "../loads/guard.ts";
import { preparedProject, projectCheck, projectTag } from "../loads/prepared-project.ts";
import { LoadRun } from "../loads/run.ts";
import { withWaiting } from "../loads/waiting.ts";
import { withWriteLock } from "../repo/lock.ts";
import { publishProject } from "../repo/project.ts";
import { FOR_DEVELOPERS } from "./roles.ts";

const ProjectCommit = Type.String({
  pattern: "^[0-9a-f]{40}$",
  description: "The full projectCommit shown by load.list.",
});

export const dbtProjectCheck = defineCommand({
  name: "dbt.project.check",
  description:
    "Checks a prepared dbt project commit in scratch schemas without publishing it, for developers. Uses the current source settings and runs the project's model checks and tests. Returns the run, commit and scratch name.",
  guidance:
    "Use for a whole project prepared for review, not an open draft. Read projectCommit on Build models in load.list. Name that commit to the person. Follow the run with run.wait. A passing check does not publish it.",
  input: Type.Object(
    {
      commit: ProjectCommit,
    },
    { additionalProperties: false },
  ),
  output: Type.Object({ run: LoadRun, commit: Type.String(), name: Type.String() }),
  effects: "write",
  starts: "run",
  ...FOR_DEVELOPERS,
  run: async ({ commit }, context) => {
    const checks = checksOf(context);
    if ((await preparedProject(context)) !== commit) {
      throw new CommandError(
        "conflict",
        "That project is no longer ready to check. Read load.list for the current projectCommit on Build models.",
      );
    }
    const name = `project_${commit.slice(0, 20)}`;
    const tags = {
      ...actor(context),
      ...dbtScope("dbt.project"),
      [CHECK_TAGS.model]: projectTag(commit),
    };
    const started = await checks.start({ ref: commit, name, tags }, context.signal);
    const run = await withWaiting(context, started).catch(() => started);
    return { result: { run, commit, name } };
  },
});

export const dbtProjectPublish = defineCommand({
  name: "dbt.project.publish",
  description:
    "Makes the checked project commit live and requests a build of the live models. Requires a single reviewed dbt commit directly on top of main, with no local changes to the project or source settings.",
  guidance:
    "Only after the person has reviewed the scratch results and asked to publish this commit. The chat asks them to confirm. Read projectCommit and projectCheck on Build models in load.list. If either changed, show the new results first. A buildProblem means it is already live: start Build models, do not republish.",
  input: Type.Object(
    {
      commit: ProjectCommit,
      check: Type.String({
        minLength: 1,
        description: "The passing projectCheck run ID on Build models.",
      }),
    },
    { additionalProperties: false },
  ),
  output: Type.Object({
    commit: Type.String(),
    build: Type.Optional(LoadRun),
    buildProblem: Type.Optional(Type.String()),
  }),
  effects: "write",
  starts: "run",
  ...FOR_DEVELOPERS,
  run: async ({ commit, check }, context) => {
    const { repoDir, signal } = context;
    await withWriteLock(
      repoDir,
      async () => {
        if (
          (await projectCheck(context, commit)) !== check ||
          (await preparedProject(context)) !== commit
        ) {
          throw new CommandError(
            "conflict",
            "That commit no longer has the reviewed passing check. Read load.list and check the project again.",
          );
        }
        await publishProject(repoDir, commit);
      },
      { signal },
    );
    return { result: { commit, ...(await startBuild(context, {})) } };
  },
});
