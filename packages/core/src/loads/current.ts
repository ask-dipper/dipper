// Each schedule's cadence and time of day as client.yaml in the client repo gives them now, beside
// where Dagster says they are set (concept/data-stack.md#changing-how-often-a-load-runs).
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Context } from "../command.ts";
import { ifMissing } from "../repo/files.ts";
import type { Load } from "./runner.ts";
import { CLIENT_YAML, cadenceIn, timeIn } from "./client-yaml.ts";

/** client.yaml as it is in the client repo, or undefined when it has none. */
export async function readClientYaml(
  context: Pick<Context, "repoDir">,
): Promise<string | undefined> {
  return readFile(join(context.repoDir, CLIENT_YAML), "utf8").catch(ifMissing(undefined));
}

function withCurrent(load: Load, text: string | undefined): Load {
  const schedules = load.schedules.map((schedule) => {
    const { cadence, timeSetting } = schedule;
    if (cadence !== undefined) {
      const current = cadenceIn(text, cadence.setting);
      if (current === undefined) {
        return schedule;
      }
      const at = cadence.timeSetting === undefined ? undefined : timeIn(text, cadence.timeSetting);
      return { ...schedule, cadence: { ...cadence, current, ...(at === undefined ? {} : { at }) } };
    }
    if (timeSetting !== undefined) {
      const at = timeIn(text, timeSetting);
      return at === undefined ? schedule : { ...schedule, at };
    }
    return schedule;
  });
  return { ...load, schedules };
}

/** The loads, each schedule that client.yaml times with the cadence it gives now. */
export async function withCurrentCadences(
  context: Pick<Context, "repoDir">,
  loads: readonly Load[],
): Promise<Load[]> {
  const timed = loads.some((load) =>
    load.schedules.some(
      ({ cadence, timeSetting }) => cadence !== undefined || timeSetting !== undefined,
    ),
  );
  const text = timed ? await readClientYaml(context) : undefined;
  return loads.map((load) => withCurrent(load, text));
}

/** One load, as withCurrentCadences gives it. */
export async function withCurrentCadence(
  context: Pick<Context, "repoDir">,
  load: Load,
): Promise<Load> {
  return withCurrent(load, await readClientYaml(context));
}
