// load.history, load.history.start, and load.history.cancel: a load's past days, loading the ones
// it is missing, and stopping that (concept/data-stack.md#history). Turning a source on and loading
// its history stay separate steps.
import Type from "typebox";
import { hasRole } from "../access/access.ts";
import { defineCommand, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { Day, HistoryCanceled, HistoryStarted, LoadHistory } from "../loads/history.ts";
import { historiesOf } from "../loads/guard.ts";
import { historySetting } from "../loads/history-extend.ts";
import { trimSupport } from "../loads/history-trim-configuration.ts";
import { trimActivity } from "../loads/history-trim-report.ts";

const LoadName = Type.String({ description: "The load's name, as load.list gives it." });

async function configuredHistory(context: Context, history: LoadHistory): Promise<LoadHistory> {
  const developer = hasRole(context.person, "developer");
  try {
    const setting = await historySetting(context, history);
    const saved = await savedTrim(context, setting, developer);
    if (!developer) {
      return { ...history, ...saved };
    }
    const trim = await trimAvailability(context, history, setting?.source.label);
    const extension =
      setting === undefined
        ? {}
        : { canExtend: saved.trimPending !== true && setting.first > (setting.retainFrom ?? "") };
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
  setting: Awaited<ReturnType<typeof historySetting>>,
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

async function trimAvailability(
  context: Context,
  history: LoadHistory,
  source?: string,
): Promise<{
  canTrim?: true;
  trimBlocked?: string;
}> {
  const support = await trimSupport(context, history, source);
  if (support.reason !== undefined) {
    return { trimBlocked: support.reason };
  }
  const { startTrim, trimBuild, trimRevisions } = context.drops ?? {};
  return startTrim === undefined || trimBuild === undefined || trimRevisions === undefined
    ? { trimBlocked: "Connect to a Pipelines stack that supports history trimming." }
    : { canTrim: true };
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
  role: "viewer",
  run: async ({ load, id }, context) => {
    if (id !== undefined) {
      return {
        result: { load, historyLoads: [await historiesOf(context).get(id, context.signal)] },
      };
    }
    const history = await historiesOf(context).read(load, context.signal);
    return { result: await configuredHistory(context, history) };
  },
});

export const loadHistoryStart = defineCommand({
  name: "load.history.start",
  description:
    "Loads a load's past days, for developers: from and to, or every day it has. Days already loaded are left out unless reload is true. Returns the history load, how many days it left out, and how many runs Dagster will make. Each run loads up to the load's days per run from load.history, and waits its turn like any run, so a long history takes hours. While it runs, the load's schedule skips its refreshes. load.history shows how far it got, and load.history.cancel stops it. Refused while another history load of the same load runs.",
  guidance:
    "Read load.history first. When you ask, name the days, how many runs, and that the schedule's refreshes wait until it ends.",
  input: Type.Object(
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
  ),
  output: HistoryStarted,
  effects: "write",
  starts: "run",
  role: "developer",
  mcp: "developer",
  run: async ({ load, from, to, reload = false }, context) => {
    const tags = {
      "dipper/started-by": context.person.email,
      "dipper/surface": context.surface.name,
    };
    const start = { load, from, to, reload, tags };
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
  role: "developer",
  mcp: "developer",
  run: async ({ id }, context) => ({
    result: { historyLoad: await historiesOf(context).cancel(id, context.signal) },
  }),
});
