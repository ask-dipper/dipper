// Source configuration and run reports shared by history reads and trim commands.
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { trimRule, type TrimRule } from "../sources/library.ts";
import type { Placement } from "../sources/placement.ts";
import { withHistoryFloor } from "./client-yaml.ts";
import { changeLoadConfiguration } from "./configuration.ts";
import { TRIM_JOB, TRIM_REPORT_STEP } from "./drop-runner.ts";
import { historiesOf, loadsOf } from "./guard.ts";
import type { LoadHistory } from "./history.ts";
import type { OneRun } from "./run-reader.ts";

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

export async function checkedRun(context: Context, id: string, job: string): Promise<OneRun> {
  const run = await context.runs?.get(id, context.signal);
  if (run?.job !== job) {
    throw new CommandError("not_found", `Dagster has no ${job} run with that ID.`);
  }
  return run;
}

export function report(run: OneRun, step: string): Readonly<Record<string, string>> {
  return run.reported?.find((each) => each.step === step)?.details ?? {};
}

export async function trimActivity(
  context: Context,
  source: string,
  cutoff: string,
): Promise<Pick<LoadHistory, "trimPending" | "trimRun">> {
  const trimRun = await context.drops?.latestTrim?.(source, cutoff, context.signal);
  if (trimRun === undefined) {
    return { trimPending: true };
  }
  if (trimRun.status === "succeeded") {
    const fields = report(await checkedRun(context, trimRun.id, TRIM_JOB), TRIM_REPORT_STEP);
    if (
      fields["receipt_run"] !== undefined &&
      fields["source"] === source &&
      fields["cutoff"] === cutoff
    ) {
      return { trimRun };
    }
  }
  return { trimPending: true, trimRun };
}

export async function configureTrim(
  context: Context,
  load: string,
  confirm: { readonly source: Placement; readonly cutoff: string },
  first: string,
): Promise<boolean | undefined> {
  const runner = loadsOf(context);
  const found = (await runner.list(context.signal)).find(({ name }) => name === load);
  if (found === undefined) {
    throw new CommandError("not_found", `Dagster has no load named ${load}.`);
  }
  const reload = async () =>
    runner.reload(
      { location: found.location, settled: (loads) => loads.some(({ name }) => name === load) },
      context.signal,
    );
  const { source, cutoff } = confirm;
  return changeLoadConfiguration(
    context,
    (before) => {
      const changed = withHistoryFloor(before, source, first, cutoff);
      return {
        text: changed.text,
        message: `Keep ${source.label} history from ${cutoff}`,
        result: {
          undo: () => {
            throw new CommandError(
              "conflict",
              "The cutoff edit changed during reload; Dipper did not overwrite it.",
            );
          },
          message: `Restore ${source.label} history settings`,
          reload,
          restored: "Dipper restored the previous history settings.",
        },
      };
    },
    async () => {
      try {
        const result = await reload();
        if (!result.ok) {
          return result;
        }
        const read = await historiesOf(context).read(load, context.signal);
        return read.days?.first === (first > cutoff ? first : cutoff)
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
