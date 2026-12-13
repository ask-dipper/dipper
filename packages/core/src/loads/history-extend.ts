// Moves a configured source's first day earlier without changing its schedules or starting a run.
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { changeLoadConfiguration } from "./configuration.ts";
import { findLoad, historiesOf, loadsOf } from "./guard.ts";
import { historyGoing, type LoadHistory } from "./history.ts";
import {
  canExtend,
  checkExtension,
  historySetting,
  withHistoryStart,
  type HistorySetting,
} from "./history-settings.ts";
import type { LoadRunner } from "./runner.ts";

interface Extension extends HistorySetting {
  readonly load: string;
  readonly location: string;
  readonly from: string;
}

async function observed(context: Context, runner: LoadRunner, edit: Extension, first: string) {
  try {
    const reload = await runner.reload(
      { location: edit.location, settled: (loads) => loads.some(({ name }) => name === edit.load) },
      context.signal,
    );
    if (!reload.ok) {
      return reload;
    }
    const history = await historiesOf(context).read(edit.load, context.signal);
    return history.days?.first === first
      ? ({ ok: true, history } as const)
      : ({
          ok: false,
          reason: `Its first available day is still ${history.days?.first ?? "unknown"}, not ${first}.`,
        } as const);
  } catch (error) {
    if (error instanceof CommandError) {
      return { ok: false, reason: error.message } as const;
    }
    throw error;
  }
}

async function extend(context: Context, edit: Extension): Promise<LoadHistory> {
  const { source, first, from } = edit;
  const changed = await changeLoadConfiguration(
    context,
    (text) => ({
      text: withHistoryStart(text, source, first, from),
      message: `Extend ${source.label} history to ${from}`,
      result: {
        undo: (now) => withHistoryStart(now, source, from, first),
        message: `Put back ${source.label} history start at ${first}`,
        reload: async (runner) => observed(context, runner, edit, first),
        restored: `Dipper put back ${first} in client.yaml.`,
      },
    }),
    async (runner) => {
      const seen = await observed(context, runner, edit, from);
      return seen.ok ? { result: seen.history } : seen;
    },
    `Dagster couldn’t verify the new history start for ${source.label}`,
  );
  if (changed === undefined) {
    throw new CommandError("not_set_up", "Loads aren’t set up here. Set DIPPER_DAGSTER_URL.");
  }
  const { retainFrom } = edit;
  return {
    ...changed,
    ...(retainFrom === undefined ? {} : { retainFrom }),
    canExtend: canExtend({ first: from, retainFrom }),
  };
}

export async function extendHistory(
  context: Context,
  load: string,
  from: string,
): Promise<LoadHistory> {
  const runner = loadsOf(context);
  const history = await historiesOf(context).read(load, context.signal);
  const setting = await historySetting(context, history);
  if (setting === undefined) {
    throw new CommandError(
      "invalid_input",
      "This load’s history start can’t be extended in Dipper.",
    );
  }
  checkExtension(from, setting);
  if (history.historyLoads.some(historyGoing)) {
    throw new CommandError(
      "conflict",
      "Wait for this load’s backfill to finish before extending history.",
    );
  }
  const found = await findLoad(runner, load, context.signal);
  if (found === undefined) {
    throw new CommandError("not_found", `Dagster lists no load named ${load}.`);
  }
  return extend(context, { ...setting, load, location: found.location, from });
}
