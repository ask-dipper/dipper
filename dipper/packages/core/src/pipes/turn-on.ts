// Turning a published pipe's load on (concept/connectors.md#preview-and-publish). Dipper Connectors loads
// the client's own pipes that client.yaml lists under pipes (Dipper Connectors' ADR 0050), so publishing
// lists the pipe there, committed as the person, and has Dagster load the code location again
// until the pipe's load shows. If Dagster refuses the change, Dipper takes out a listing this
// publish added and checks whether Dagster can reload. Dagster reads the pipe's file as it loads: the
// file says which tables the load has and which days. So a pipe published again is read again too.
import type { Context } from "../command.ts";
import { withInstallation } from "../sources/subjects.ts";
import type { Load } from "../loads/runner.ts";
import { changeLoadConfiguration } from "../loads/configuration.ts";
import { readClientYaml } from "../loads/current.ts";
import { loadReadAgain, reloadUntilGone } from "../loads/reload.ts";
import { clientBlocks, withoutSource } from "../toolkit/client-yaml.ts";
import { FIRST_CADENCE } from "../loads/pipe-checks.ts";
import type { PipeDraft } from "./schema.ts";
import { mustHaveKeyFor } from "./keys.ts";

/** The pipe's load in Dagster, as Dipper Connectors names it. */
export const pipeLoad = (pipe: string): string => `pipe_${pipe}_load`;

/** What publishing leaves of the pipe's load: the load once Dagster lists it, and what is next. */
export interface TurnedOn {
  readonly load?: Load;
  readonly next: string;
}

const NEXT =
  "Next: a staging model for its tables in the client's own dbt project (dbt.draft), then a cube.";

/** How the load runs first. */
function firstRun({ name, byDay, schedules }: Load): string {
  const run =
    byDay === true
      ? "load.history.start loads its past days first, then load.start keeps it up to date"
      : "load.start runs it";
  return schedules.length > 0
    ? `Its load is ${name}, and its schedule is off: ${run}, and load.schedule switches the schedule on.`
    : `Its load is ${name}, which runs by hand: ${run}.`;
}

/**
 * Lists the published pipe in client.yaml and has Dagster load it. A pipe that is listed already,
 * as when a new version is published, leaves client.yaml alone, and Dagster reads its file again.
 */
export async function turnOnPipe(context: Context, draft: PipeDraft): Promise<TurnedOn> {
  const { pipe } = draft;
  if ((await readClientYaml(context)) === undefined) {
    return {
      next: `The client repo has no client.yaml, so Dipper Connectors doesn't load it yet. ${NEXT}`,
    };
  }
  const path = ["pipes", pipe];
  const find = (loads: readonly Load[]) => loads.find((each) => each.name === pipeLoad(pipe));
  const load = await changeLoadConfiguration(
    context,
    async (before) => {
      await mustHaveKeyFor(context, draft);
      if (clientBlocks(before).has(path)) {
        return { text: before, message: "", result: undefined };
      }
      const block = { schedule: { refresh: FIRST_CADENCE } };
      return {
        text: withInstallation(before, path, block),
        message: `Load pipe ${pipe} ${FIRST_CADENCE}`,
        result: {
          undo: (now) => withoutSource(now, path),
          message: `Take pipe ${pipe}'s load back out: Dagster couldn't load it`,
          reload: async (runner) => reloadUntilGone(runner, find),
          restored: "Dipper removed the new listing from client.yaml.",
        },
      };
    },
    async (runner) => loadReadAgain(runner, find),
    `The pipe's file is committed and its draft is still available to publish again. Dagster couldn't load pipe ${pipe}`,
  );
  if (load === undefined) {
    return {
      next: `Dagster isn't set up here, so it lists the pipe's load when it next starts. ${NEXT}`,
    };
  }
  return { load, next: `${firstRun(load)} ${NEXT}` };
}
