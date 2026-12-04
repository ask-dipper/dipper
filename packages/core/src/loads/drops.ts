// Starts Pipelines' drop jobs (drop-runner.ts) for the commands that own them: source.data.remove, and
// the discards, publishes, and removes that leave a scratch build or a table behind.
import type { Context } from "../command.ts";
import type { Drop } from "./drop-runner.ts";
import { CommandError } from "../errors.ts";
import type { LoadRun } from "./runner.ts";

/** Starts the drop, tagged with who asked and from where. Throws when it can't. */
export async function startDrop(context: Context, drop: Drop, name: string): Promise<LoadRun> {
  if (context.drops === undefined) {
    throw new CommandError(
      "not_set_up",
      `There is no Dagster here to start ${drop.job}. Set DIPPER_DAGSTER_URL.`,
    );
  }
  const tags = {
    "dipper/started-by": context.person.email,
    "dipper/surface": context.surface.name,
  };
  return context.drops.start(drop, name, tags, context.signal);
}

/**
 * Starts the drop after a change that stands without it, such as a discard or a commit, or says
 * why it didn't start. What it would delete then stays until a drop of it runs.
 */
export async function dropAfter(
  context: Context,
  drop: Drop,
  name: string,
): Promise<{ drop: LoadRun } | { dropProblem: string }> {
  try {
    return { drop: await startDrop(context, drop, name) };
  } catch (error) {
    if (error instanceof CommandError) {
      return { dropProblem: `${drop.job} didn't start: ${error.message}` };
    }
    throw error;
  }
}
