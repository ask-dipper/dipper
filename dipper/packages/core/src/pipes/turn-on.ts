// Turning a published pipe's load on (concept/connectors.md#preview-and-publish). Dipper Connectors loads
// the client's own pipes that client.yaml lists under pipes (Dipper Connectors' ADR 0050), so publishing
// lists the pipe there, committed as the person, and has Dagster load the code location again
// until the pipe's load shows. If Dagster refuses the change, Dipper takes out a listing this
// publish added and checks whether Dagster can reload. Dipper Connectors reads the pipe's file when a load runs.
import type { Context } from "../command.ts";
import type { Load } from "../loads/runner.ts";
import { changeLoadConfiguration } from "../loads/configuration.ts";
import { readClientYaml } from "../loads/current.ts";
import { loadOnceReloaded, reloadUntilGone } from "../loads/reload.ts";
import { clientBlocks, withoutSource, withSource } from "../toolkit/client-yaml.ts";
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

/**
 * Lists the published pipe in client.yaml and has Dagster load it. A pipe that is listed and
 * loaded already, as when a new version is published, changes nothing: each run reads the file
 * as the client repo's latest commit holds it.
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
        text: withSource(before, path, block),
        message: `Load pipe ${pipe} ${FIRST_CADENCE}`,
        result: {
          undo: (now) => withoutSource(now, path),
          message: `Take pipe ${pipe}'s load back out: Dagster couldn't load it`,
          reload: async (runner) => reloadUntilGone(runner, find, context.signal),
          restored: "Dipper removed the new listing from client.yaml.",
        },
      };
    },
    async (runner) => loadOnceReloaded(runner, find, context.signal),
    `The pipe's file is committed and its draft is still available to publish again. Dagster couldn't load pipe ${pipe}`,
  );
  if (load === undefined) {
    return {
      next: `Dagster isn't set up here, so it lists the pipe's load when it next starts. ${NEXT}`,
    };
  }
  const first =
    load.schedules.length > 0
      ? `Its load is ${load.name}, and its schedule is off: load.start runs it once, and load.schedule switches the schedule on.`
      : `Its load is ${load.name}, which runs by hand: load.start runs it.`;
  return { load, next: `${first} ${NEXT}` };
}
