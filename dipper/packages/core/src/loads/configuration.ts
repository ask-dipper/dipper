import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import type { LoadRunner, Reloaded } from "./runner.ts";
import { withRepoChange, type ChangeFile, type Edited } from "../model/change-repo.ts";
import { CLIENT_YAML } from "./client-yaml.ts";

interface Recovery {
  readonly undo: (before: string | undefined) => string | undefined;
  readonly message: string;
  readonly reload: (runner: LoadRunner) => Promise<Reloaded>;
  readonly restored: string;
  /** Other files the change wrote, each with the text to put back, or undefined to remove it. */
  readonly also?: Edited<undefined>["also"];
}

type ConfigurationEdit = Edited<Recovery | undefined>;

/**
 * Hold the write lock through verification and recovery so another edit cannot
 * start a second restart. Once committed, finish even if the person leaves.
 */
export async function changeLoadConfiguration<T>(
  context: Context,
  edit: (before: string | undefined) => ConfigurationEdit | Promise<ConfigurationEdit>,
  observe: (runner: LoadRunner) => Promise<{ result: T } | { reason: string }>,
  refused: string,
): Promise<T | undefined> {
  return withRepoChange(context, async (change) => {
    const recovery = await saveConfiguration(change, edit);
    const runner = context.loads;
    if (runner === undefined) {
      return undefined;
    }
    const outcome = await observe(runner).catch((error: unknown) => {
      if (error instanceof CommandError) {
        return { reason: error.message };
      }
      throw error;
    });
    if ("result" in outcome) {
      return outcome.result;
    }
    const failure = `${refused}. Dagster reported ${outcome.reason}`;
    const recovered =
      recovery === undefined
        ? "Dipper left client.yaml as it was."
        : await recoverConfiguration(change, runner, recovery);
    throw new CommandError("upstream", `${failure}\n${recovered}`);
  });
}

async function saveConfiguration(
  change: ChangeFile,
  edit: (before: string | undefined) => ConfigurationEdit | Promise<ConfigurationEdit>,
) {
  return change(CLIENT_YAML, async (before) => {
    const { text, message, result: planned, also, requireClean = false } = await edit(before);
    const others = { requireClean, ...(also === undefined ? {} : { also }) };
    if (planned === undefined || text === before) {
      return { text, message, result: undefined, ...others };
    }
    return {
      text,
      message,
      ...others,
      result: {
        ...planned,
        // Restore the original formatting if the file still matches what we wrote.
        undo: (now: string | undefined) =>
          now === text || now === before ? before : planned.undo(now),
      },
    };
  });
}

// A caller leaving during the restart must not cancel recovery.
async function recoverConfiguration(
  change: ChangeFile,
  runner: LoadRunner,
  { undo, message, reload, restored, also }: Recovery,
): Promise<string> {
  try {
    await change(CLIENT_YAML, (before) => ({
      text: undo(before),
      message,
      result: undefined,
      ...(also === undefined ? {} : { also }),
    }));
  } catch (error) {
    if (error instanceof CommandError) {
      return `Dipper couldn't restore client.yaml. ${error.message} The recovery reload was skipped.`;
    }
    throw error;
  }
  const recovery = await reload(runner).catch((error: unknown): Reloaded => {
    if (error instanceof CommandError) {
      return { ok: false, reason: error.message };
    }
    throw error;
  });
  const status = recovery.ok
    ? "Dagster reloaded the restored configuration."
    : `Recovery reload failed. ${recovery.reason}`;
  return `${restored} ${status}`;
}
