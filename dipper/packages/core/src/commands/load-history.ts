// load.history, load.history.start, and load.history.cancel: a load's past days, loading the ones
// it is missing, and stopping that (concept/data-stack.md#history). Turning a source on and loading
// its history stay separate steps.
import Type from "typebox";
import { hasRole } from "../access/access.ts";
import { defineCommand, type Context } from "../command.ts";
import { Day } from "../dates/calendar.ts";
import { CommandError } from "../errors.ts";
import {
  HistoryCanceled,
  HistoryPreview,
  HistoryStarted,
  LoadHistory,
  type HistoryDays,
  type HistorySpan,
} from "../loads/history.ts";
import { firstHistorySpan, historyPlan } from "../loads/history-plan.ts";
import { actor, historiesOf, namedLoad, NO_TRIMS } from "../loads/guard.ts";
import { canExtend, historySetting, type HistorySetting } from "../loads/history-settings.ts";
import { canAdopt } from "../loads/history-adopt-ask.ts";
import { trimSupport } from "../loads/history-trim-configuration.ts";
import { trimActivity } from "../loads/history-trim-report.ts";
import { historyReader } from "../toolkit/library.ts";
import { FOR_DEVELOPERS } from "./roles.ts";

const LoadName = Type.String({ description: "The load's name, as load.list gives it." });

async function configuredHistory(context: Context, raw: LoadHistory): Promise<LoadHistory> {
  const developer = hasRole(context.person, "developer");
  const read = historyReader(context.sources);
  const adoptable = developer && (await canAdopt(context, raw, read));
  const history = adoptable ? { ...raw, canAdopt: true as const } : raw;
  try {
    const setting = await historySetting(context, history, read);
    const saved = await savedTrim(context, setting, developer);
    if (!developer) {
      return { ...history, ...saved };
    }
    const trim = trimAvailability(context, history, setting);
    const extension =
      setting === undefined ? {} : { canExtend: saved.trimPending !== true && canExtend(setting) };
    return { ...history, ...saved, ...trim, ...extension };
  } catch (error) {
    // Dagster can still report history when the local source configuration isn't readable.
    if (error instanceof CommandError) {
      return developer ? { ...history, trimBlocked: error.message } : history;
    }
    throw error;
  }
}

async function savedTrim(
  context: Context,
  setting: HistorySetting | undefined,
  developer: boolean,
): Promise<Pick<LoadHistory, "retainFrom" | "trimPending" | "trimRun">> {
  if (setting?.retainFrom === undefined) {
    return {};
  }
  const retainFrom = setting.retainFrom;
  const activity = await trimActivity(context, setting.source.label, retainFrom);
  return developer
    ? { retainFrom, ...activity }
    : {
        retainFrom,
        ...(activity.trimPending === undefined ? {} : { trimPending: activity.trimPending }),
      };
}

function trimAvailability(
  context: Context,
  history: LoadHistory,
  setting: HistorySetting | undefined,
): Pick<LoadHistory, "canTrim" | "trimBlocked"> {
  const support = trimSupport(history, setting);
  if (support.reason !== undefined) {
    return { trimBlocked: support.reason };
  }
  return context.trims === undefined ? { trimBlocked: NO_TRIMS } : { canTrim: true };
}

export const loadHistory = defineCommand({
  name: "load.history",
  description:
    "Shows a load's past days: its first and last day, how many are loaded, the spans that are missing, and its newest history loads with how far each got. Pass id to read one history load by its id. A day is loaded when every table the load keeps by day has it. A load that reads its source whole each run has no days, and load.start brings it up to date.",
  input: Type.Object(
    {
      load: LoadName,
      id: Type.Optional(
        Type.String({
          description:
            "A history load's id, to read that one directly instead of the load's days and newest 5.",
        }),
      ),
    },
    { additionalProperties: false },
  ),
  output: LoadHistory,
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  run: async ({ load, id }, context) => {
    const { title } = await namedLoad(context, load);
    if (id !== undefined) {
      return {
        result: { load, title, historyLoads: [await historiesOf(context).get(id, context.signal)] },
      };
    }
    const history = await historiesOf(context).read(load, context.signal);
    return { result: { ...(await configuredHistory(context, history)), title } };
  },
});

/** The days a history load is asked for, before anything starts. */
const HistoryRequest = Type.Object(
  {
    load: LoadName,
    from: Type.Optional({
      ...Day,
      description: "The first day to load. Unset, the load's first.",
    }),
    to: Type.Optional({ ...Day, description: "The last day to load. Unset, the load's last." }),
    reload: Type.Optional(
      Type.Boolean({ description: "true loads days already loaded again. Unset, false." }),
    ),
  },
  { additionalProperties: false },
);

/** The span asked for, refused where load.history.start refuses it. */
function spanOf(load: string, days: HistoryDays, asked: Partial<HistorySpan>): HistorySpan {
  const { from = days.first, to = days.last } = asked;
  if (from > to) {
    throw new CommandError("invalid_input", `from, ${from}, is after to, ${to}.`);
  }
  const outside = [from, to].find((day) => day < days.first || day > days.last);
  if (outside !== undefined) {
    throw new CommandError(
      "invalid_input",
      `${outside} isn't a day of ${load}. Its days run from ${days.first} to ${days.last}.`,
    );
  }
  return { from, to };
}

export const loadHistoryPreview = defineCommand({
  name: "load.history.preview",
  description:
    "Says what load.history.start would do with the same input, without starting anything: how many days it would load, in how many runs, and how many it would leave out or load again.",
  guidance:
    "Run it before asking about load.history.start, and give its days and runs in the question.",
  example: { load: "shopify", from: "2026-01-01", to: "2026-03-31" },
  input: HistoryRequest,
  output: HistoryPreview,
  effects: "read",
  role: "viewer",
  mcp: "developer",
  run: async ({ load, from, to, reload = false }, context) => {
    await namedLoad(context, load);
    const { days, blockedBy } = await historiesOf(context).plan(load, context.signal);
    if (days === undefined) {
      throw new CommandError(
        "invalid_input",
        `${load} has no past days to load: it reads its source whole each run, so load.start brings it up to date.`,
      );
    }
    const span = spanOf(load, days, {
      ...(from === undefined ? {} : { from }),
      ...(to === undefined ? {} : { to }),
    });
    const plan = historyPlan(days, span, reload);
    return {
      result: {
        load,
        ...span,
        suggested: firstHistorySpan(days),
        days: plan.days,
        runs: plan.runs,
        perRun: days.perRun,
        ...(reload || plan.skipped === undefined ? {} : { skipped: plan.skipped }),
        ...(!reload || plan.again === undefined ? {} : { again: plan.again }),
        approximate: plan.approximate,
        ...(blockedBy === undefined ? {} : { blockedBy }),
      },
    };
  },
});

export const loadHistoryStart = defineCommand({
  name: "load.history.start",
  description:
    "Loads a load's past days, for developers: from and to, or every day it has. Days already loaded are left out unless reload is true. Returns the history load, how many days it left out, and how many runs Dagster will make. Each run loads up to the load's days per run from load.history, and waits its turn like any run, so a long history takes hours. While it runs, the load's schedule skips its refreshes. load.history shows how far it got, and load.history.cancel stops it. Refused while another history load of the same load runs.",
  guidance:
    "Read load.history first, then load.history.preview for the size. When you ask, name the days, how many runs, and that the schedule's refreshes wait until it ends. For a partial copy, load the recorded dates separately from other gaps: a connector skips a table only if it has every requested day. With reload it reads all tables kept by day.",
  input: HistoryRequest,
  output: HistoryStarted,
  effects: "write",
  starts: "run",
  ...FOR_DEVELOPERS,
  run: async ({ load, from, to, reload = false }, context) => {
    await namedLoad(context, load);
    const start = { load, from, to, reload, tags: actor(context) };
    return { result: await historiesOf(context).start(start, context.signal) };
  },
});

export const loadHistoryCancel = defineCommand({
  name: "load.history.cancel",
  description:
    "Stops a history load, for developers: it starts no more runs, and its queued and running runs stop. Days it already loaded stay loaded. Returns the history load as it then stands, which reads canceling until its last run stops. One that has ended is refused.",
  input: Type.Object(
    {
      id: Type.String({ description: "The history load's id, as load.history gives it." }),
    },
    { additionalProperties: false },
  ),
  output: HistoryCanceled,
  effects: "write",
  ...FOR_DEVELOPERS,
  run: async ({ id }, context) => ({
    result: { historyLoad: await historiesOf(context).cancel(id, context.signal) },
  }),
});
