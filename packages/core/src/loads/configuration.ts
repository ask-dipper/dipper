import { changeConnectors, watched, changedSources } from "../notes/connector-change.ts";
import type { Preset } from "../sources/library.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import type { LoadRunner, Reloaded } from "./runner.ts";
import { changeRepoFile, type Edited } from "../change-repo.ts";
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

/** Check prerequisites under the write lock, commit the edit and recover if Dagster refuses it. */
export async function changeLoadConfiguration<T>(
  context: Context,
  edit: (before: string | undefined) => ConfigurationEdit | Promise<ConfigurationEdit>,
  observe: (runner: LoadRunner) => Promise<{ result: T } | { reason: string }>,
  refused: string,
): Promise<T | undefined> {
  const presets = await watched(context);
  let changed: readonly Preset[] = [];
  const recovery = await changeRepoFile(context, CLIENT_YAML, async (before) => {
    const { text, message, result: planned, also } = await edit(before);
    changed = changedSources(presets, before, text);
    const others = also === undefined ? {} : { also };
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
  const runner = context.loads;
  if (runner === undefined) {
    changeConnectors(context, changed);
    return undefined;
  }
  const outcome = await observe(runner);
  if ("result" in outcome) {
    changeConnectors(context, changed);
    return outcome.result;
  }
  const failure = `${refused}. Dagster reported ${outcome.reason}`;
  const recovered =
    recovery === undefined
      ? "Dipper left client.yaml as it was."
      : await recoverConfiguration(context, runner, recovery);
  throw new CommandError("upstream", `${failure}\n${recovered}`);
}

async function recoverConfiguration(
  context: Context,
  runner: LoadRunner,
  { undo, message, reload, restored, also }: Recovery,
): Promise<string> {
  try {
    await changeRepoFile(context, CLIENT_YAML, (before) => ({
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
