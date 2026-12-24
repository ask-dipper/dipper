import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import type { LoadRunner, Reloaded } from "./runner.ts";
import { changeRepoFile, type Edited } from "../change-repo.ts";
import { CLIENT_YAML } from "./client-yaml.ts";

interface Recovery {
  readonly undo: (before: string | undefined) => string | undefined;
  readonly message: string;
  /** Runs without the caller's signal, as `restoring` says. */
  readonly reload: (runner: LoadRunner) => Promise<Reloaded>;
  readonly restored: string;
  /** Other files the change wrote, each with the text to put back, or undefined to remove it. */
  readonly also?: Edited<undefined>["also"];
}

type ConfigurationEdit = Edited<Recovery | undefined>;

/** The context to restore a file with: it goes back even if the caller has stopped waiting. */
export function restoring(context: Context): Context {
  const { signal: _signal, ...kept } = context;
  return kept;
}

/** What stopped a reload that threw, such as a timeout. Anything but a CommandError is a bug. */
function reasonFor(error: unknown): string {
  if (error instanceof CommandError) {
    return error.message;
  }
  throw error;
}

/** Check prerequisites under the write lock, commit the edit and recover if Dagster refuses it. */
export async function changeLoadConfiguration<T>(
  context: Context,
  edit: (before: string | undefined) => ConfigurationEdit | Promise<ConfigurationEdit>,
  observe: (runner: LoadRunner) => Promise<{ result: T } | { reason: string }>,
  refused: string,
): Promise<T | undefined> {
  const recovery = await changeRepoFile(context, CLIENT_YAML, async (before) => {
    const { text, message, result: planned, also } = await edit(before);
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
    return undefined;
  }
  const outcome = await observe(runner).catch((error: unknown) => ({ stopped: reasonFor(error) }));
  if ("result" in outcome) {
    return outcome.result;
  }
  const reason = "stopped" in outcome ? outcome.stopped : `Dagster reported ${outcome.reason}`;
  const recovered =
    recovery === undefined
      ? "Dipper left client.yaml as it was."
      : await recoverConfiguration(context, runner, recovery);
  throw new CommandError("upstream", `${refused}. ${reason}\n${recovered}`);
}

async function recoverConfiguration(
  context: Context,
  runner: LoadRunner,
  { undo, message, reload, restored, also }: Recovery,
): Promise<string> {
  try {
    await changeRepoFile(restoring(context), CLIENT_YAML, (before) => ({
      text: undo(before),
      message,
      result: undefined,
      ...(also === undefined ? {} : { also }),
    }));
  } catch (error) {
    return `Dipper couldn't restore client.yaml. ${reasonFor(error)} The recovery reload was skipped.`;
  }
  const recovery = await reload(runner).catch((error: unknown): Reloaded => ({
    ok: false,
    reason: reasonFor(error),
  }));
  const status = recovery.ok
    ? "Dagster reloaded the restored configuration."
    : `Recovery reload failed. ${recovery.reason}`;
  return `${restored} ${status}`;
}
