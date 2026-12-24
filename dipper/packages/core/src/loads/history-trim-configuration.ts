// Which source settings allow trimming, and how to save the confirmed cutoff.
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { trimWarnings } from "../sources/library.ts";
import { changeLoadConfiguration, restoring } from "./configuration.ts";
import { TRIM_JOB } from "./drop-runner.ts";
import type { Load } from "./runner.ts";
import { historyReload } from "./history-reload.ts";
import type { LoadHistory } from "./history.ts";
import type { TrimEdit } from "./history-settings.ts";

export async function trimSupport(
  context: Context,
  history: LoadHistory,
  source?: string,
): Promise<{ reason: string; warnings?: never } | { warnings: readonly string[]; reason?: never }> {
  if (history.days === undefined) {
    return { reason: "A load that reads the whole source has no day-by-day history to trim." };
  }
  if (source === undefined || context.sources === undefined) {
    return { reason: "This load has no matching source settings for its history days." };
  }
  const warnings = await trimWarnings(context.sources, TRIM_JOB, source);
  return warnings === undefined
    ? { reason: "This Dipper Connectors release has no date-cutoff rule for this source." }
    : { warnings };
}

export async function configureTrim(context: Context, found: Load, edit: TrimEdit): Promise<void> {
  const { verify } = historyReload(context, found);
  const { reload } = historyReload(restoring(context), found);
  await changeLoadConfiguration(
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
    async (current) =>
      verify(current, edit.first, "Dagster did not expose the reviewed first day."),
    "Dipper could not verify the history cutoff",
  );
}
