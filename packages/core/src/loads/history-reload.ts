// A history change affects one known load. Its location must reload and the new range must be visible.
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { historiesOf } from "./guard.ts";
import type { LoadHistory } from "./history.ts";
import type { Load, LoadRunner, Reloaded } from "./runner.ts";

type Verified =
  | { readonly ok: true; readonly result: LoadHistory }
  | { readonly ok: false; readonly reason: string };

interface HistoryReload {
  readonly reload: (runner: LoadRunner) => Promise<Reloaded>;
  readonly verify: (runner: LoadRunner, first: string, mismatch?: string) => Promise<Verified>;
}

/** A cutoff rollback only reloads the restored file. An extension also verifies the original day. */
export function historyReload(
  context: Context,
  { name, location }: Pick<Load, "name" | "location">,
): HistoryReload {
  const reload = async (runner: LoadRunner): Promise<Reloaded> =>
    runner.reload(
      { location, only: name, settled: (loads) => loads.some((load) => load.name === name) },
      context.signal,
    );

  async function verify(runner: LoadRunner, first: string, mismatch?: string): Promise<Verified> {
    try {
      const outcome = await reload(runner);
      if (!outcome.ok) {
        return outcome;
      }
      const history = await historiesOf(context).read(name, context.signal);
      const actual = history.days?.first;
      if (actual !== first) {
        const reason =
          mismatch ?? `Its first available day is still ${actual ?? "unknown"}, not ${first}.`;
        return { ok: false, reason };
      }
      return { ok: true, result: history };
    } catch (error) {
      if (error instanceof CommandError) {
        return { ok: false, reason: error.message };
      }
      throw error;
    }
  }

  return { reload, verify };
}
