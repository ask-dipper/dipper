// Whether the connected Dagster refuses a command, read before the chat asks a person to confirm a
// change that can't happen (concept/data-stack.md#who-runs-the-stack). The command itself refuses
// too, whoever calls it.
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { mustCancelHistory, mustCancelRun, mustChangeNamed } from "./connection-allows.ts";
import { historiesOf, namedLoad } from "./guard.ts";
import { runsOf } from "./waiting.ts";

type Check = (context: Context, field: (key: string) => string) => Promise<void>;

const schedule: Check = async (context, field) => {
  mustChangeNamed(await namedLoad(context, field("load")), field("schedule"));
};

const CHECKS: ReadonlyMap<string, Check> = new Map([
  ["load.schedule", schedule],
  ["load.cadence.set", schedule],
  ["load.time.set", schedule],
  [
    "run.cancel",
    async (context, field) => {
      const { get, peek } = runsOf(context);
      const run = await (peek ?? get)(field("run"), context.signal);
      if (run !== undefined) {
        mustCancelRun(run);
      }
    },
  ],
  [
    "load.history.cancel",
    async (context, field) => {
      mustCancelHistory(await historiesOf(context).get(field("id"), context.signal));
    },
  ],
]);

/**
 * Why the connection refuses this command, if it does. Any other failure, such as a Dagster that
 * doesn't answer, is left for the command itself to report.
 */
export async function connectionRefusal(
  context: Context,
  command: string,
  input: Readonly<Record<string, unknown>>,
): Promise<string | undefined> {
  try {
    await CHECKS.get(command)?.(context, (key) => String(input[key]));
    return undefined;
  } catch (error) {
    if (error instanceof CommandError) {
      return error.code === "forbidden" ? error.message : undefined;
    }
    throw error;
  }
}
