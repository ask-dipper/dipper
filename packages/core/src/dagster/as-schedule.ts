// Starting the run one of a load's schedules would start now (concept/data-stack.md#loading). A
// load's schedules differ in what their runs do, such as a refresh and a nightly catch-up, and
// only Pipelines knows each one's settings. Dagster works them out without starting anything, and
// the run then starts with them, tagged with the schedule as its own runs are.
import Type, { type Static } from "typebox";
import { CommandError } from "../errors.ts";
import type { Ask } from "./ask.ts";
import type { Startable } from "./jobs.ts";
import { DRY_RUN } from "./queries.ts";
import { Tags } from "./schedules.ts";

const Request = Type.Object({
  runConfigYaml: Type.String(),
  tags: Tags,
  assetSelection: Type.Optional(
    Type.Union([Type.Null(), Type.Array(Type.Object({ path: Type.Array(Type.String()) }))]),
  ),
});

const DryRun = Type.Object({
  data: Type.Object({
    scheduleDryRun: Type.Object({
      __typename: Type.String(),
      message: Type.Optional(Type.String()),
      evaluationResult: Type.Optional(
        Type.Union([
          Type.Null(),
          Type.Object({
            skipReason: Type.Optional(Type.Union([Type.String(), Type.Null()])),
            error: Type.Optional(
              Type.Union([Type.Null(), Type.Object({ message: Type.String() })]),
            ),
            runRequests: Type.Optional(Type.Union([Type.Null(), Type.Array(Request)])),
          }),
        ]),
      ),
    }),
  }),
});

/** Refuses a schedule the load doesn't have, naming the ones it has. Answers with its state's id. */
export function scheduleIdOf({ load, scheduleIds }: Startable, schedule: string): string {
  const id = scheduleIds.get(schedule);
  if (id !== undefined) {
    return id;
  }
  const names = [...scheduleIds.keys()];
  throw new CommandError(
    "not_found",
    names.length === 0
      ? `${load.name} has no schedules.`
      : `${load.name} has no schedule named ${schedule}. Its schedules are ${names.join(", ")}.`,
  );
}

/** The run the load's schedule would start now, worked out by Dagster with nothing started. */
export async function scheduledStart(
  ask: Ask,
  job: Startable,
  schedule: string,
  signal: AbortSignal | undefined,
): Promise<Static<typeof Request>> {
  scheduleIdOf(job, schedule);
  const { repositoryLocationName, repositoryName } = job.selector;
  const variables = {
    selector: { repositoryLocationName, repositoryName, scheduleName: schedule },
    at: Date.now() / 1000,
  };
  const { scheduleDryRun: dry } = (await ask({ query: DRY_RUN, variables, signal }, DryRun)).data;
  if (dry.__typename === "UnauthorizedError") {
    throw new CommandError(
      "forbidden",
      `Dagster did not allow working out what ${schedule} would start. Start the load without naming a schedule.`,
    );
  }
  const result = dry.evaluationResult;
  if (result === undefined || result === null || typeof result.error?.message === "string") {
    throw new CommandError(
      "upstream",
      `Dagster couldn't work out what ${schedule} would start (${dry.__typename}).`,
    );
  }
  const [request, another] = result.runRequests ?? [];
  if (another !== undefined) {
    throw new CommandError(
      "conflict",
      `${schedule} returned multiple runs. Run now needs one regular run. Nothing started.`,
    );
  }
  if (request === undefined) {
    const why = typeof result.skipReason === "string" ? `: ${result.skipReason}` : ".";
    throw new CommandError("conflict", `${schedule} would start no run now${why}`);
  }
  return request;
}
