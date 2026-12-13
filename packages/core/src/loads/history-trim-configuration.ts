// Which source settings allow trimming, and how to save the confirmed cutoff.
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { trimRule, type TrimRule } from "../sources/library.ts";
import { changeLoadConfiguration } from "./configuration.ts";
import { TRIM_JOB } from "./drop-runner.ts";
import { findLoad, historiesOf, loadsOf } from "./guard.ts";
import type { LoadHistory } from "./history.ts";
import type { TrimEdit } from "./history-settings.ts";

export async function trimSupport(
  context: Context,
  history: LoadHistory,
  source?: string,
): Promise<
  | { reason: string; rule?: never }
  | { rule: TrimRule & { warnings: readonly string[] }; reason?: never }
> {
  if (history.days === undefined) {
    return { reason: "A load that reads the whole source has no day-by-day history to trim." };
  }
  if (source === undefined || context.sources === undefined) {
    return { reason: "This load has no matching source settings for its history days." };
  }
  const rule = await trimRule(context.sources, TRIM_JOB, source);
  if (rule === undefined) {
    return { reason: "This Pipelines release has no date-cutoff rule for this source." };
  }
  return rule.warnings === undefined
    ? {
        reason:
          "Upgrade Pipelines before trimming. This release does not publish trim warnings for this source.",
      }
    : { rule: { ...rule, warnings: rule.warnings } };
}

export async function configureTrim(
  context: Context,
  load: string,
  edit: TrimEdit,
): Promise<boolean | undefined> {
  const runner = loadsOf(context);
  const found = await findLoad(runner, load, context.signal);
  if (found === undefined) {
    throw new CommandError("not_found", `Dagster has no load named ${load}.`);
  }
  const reload = async () =>
    runner.reload(
      { location: found.location, settled: (loads) => loads.some(({ name }) => name === load) },
      context.signal,
    );
  return changeLoadConfiguration(
    context,
    (before) => ({
      text: edit.apply(before),
      message: `Keep ${edit.label} history from ${edit.cutoff}`,
      result: {
        undo: () => {
          throw new CommandError(
            "conflict",
            "The cutoff edit changed during reload; Dipper did not overwrite it.",
          );
        },
        message: `Restore ${edit.label} history settings`,
        reload,
        restored: "Dipper restored the previous history settings.",
      },
    }),
    async () => {
      try {
        const result = await reload();
        if (!result.ok) {
          return result;
        }
        const read = await historiesOf(context).read(load, context.signal);
        return read.days?.first === edit.first
          ? { result: true }
          : { reason: "Dagster did not expose the reviewed first day." };
      } catch (error) {
        if (error instanceof CommandError) {
          return { reason: error.message };
        }
        throw error;
      }
    },
    "Dipper could not verify the history cutoff",
  );
}
