// load.cadence.preview and load.cadence.set: how often a load's schedule runs, where client.yaml
// sets that (concept/data-stack.md#changing-how-often-a-load-runs). Dipper changes the one value,
// commits client.yaml as the person, and has Dagster load it again. If Dagster refuses the change,
// Dipper restores the old cadence and checks it with a second reload.
import Type, { type Static } from "typebox";
import { defineCommand, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import type { Load, LoadSchedule } from "../loads/runner.ts";
import { CadenceChange, CadenceSet, cadenceInWords } from "../loads/cadence.ts";
import {
  cadenceIn,
  hasSetting,
  timeIn,
  withCadence,
  withoutAuditSlot,
  withoutScheduleBlock,
  withoutTime,
  withTime,
} from "../loads/client-yaml.ts";
import { changeLoadConfiguration } from "../loads/configuration.ts";
import { readClientYaml } from "../loads/current.ts";
import { loadShown } from "../loads/shown.ts";
import { loadsOf, namedSchedule } from "../loads/guard.ts";
import { TIMED_CADENCES } from "../loads/time.ts";

const CadenceInput = Type.Object(
  {
    load: Type.String({ description: "The load's name, as load.list gives it." }),
    schedule: Type.String({
      description: "The schedule's name, as load.list gives it. Its cadence must be set.",
    }),
    cadence: Type.String({
      description: "How often it should run: one of the schedule's cadence.allowed, such as daily.",
    }),
  },
  { additionalProperties: false },
);

type CadenceInput = Static<typeof CadenceInput>;
type CadenceChange = Static<typeof CadenceChange>;

/** The schedule, by name among the load's, when client.yaml sets its cadence. */
async function timedSchedule(
  context: Context,
  { load, schedule }: CadenceInput,
): Promise<{
  readonly found: Load;
  readonly timed: LoadSchedule;
  readonly cadence: NonNullable<LoadSchedule["cadence"]>;
}> {
  const { found, named } = await namedSchedule(context, { load, schedule });
  if (named.cadence === undefined) {
    throw new CommandError(
      "invalid_input",
      `${schedule} runs at times Pipelines sets, so its cadence can't change here.`,
    );
  }
  return { found, timed: named, cadence: named.cadence };
}

/** A time of day or audit slot client.yaml gives a schedule that becomes invalid at the new cadence. */
type Dropped =
  | {
      readonly kind: "time";
      readonly settings: { readonly cadence: string; readonly time: string };
      readonly at: string;
    }
  | {
      readonly kind: "audit";
      readonly schedulePath: string;
      readonly settings: { readonly cadence: string; readonly time: string };
      readonly at: string | undefined;
    };

/** The time of day or daily audit override to remove when changing to ``to``. */
function droppedTime(
  text: string | undefined,
  { setting, timeSetting }: NonNullable<LoadSchedule["cadence"]>,
  to: string,
): Dropped | undefined {
  if (!TIMED_CADENCES.includes(to)) {
    const at = timeSetting === undefined ? undefined : timeIn(text, timeSetting);
    return timeSetting === undefined || at === undefined
      ? undefined
      : { kind: "time", settings: { cadence: setting, time: timeSetting }, at };
  }
  const schedulePath = setting.replace(/\.refresh$/u, "");
  const auditAt = `${schedulePath}.audits.daily.at`;
  const at = timeIn(text, auditAt);
  const removed = withoutAuditSlot(text, schedulePath, "daily");
  if (removed === text) {
    return undefined;
  }
  return {
    kind: "audit",
    schedulePath,
    settings: { cadence: setting, time: auditAt },
    at,
  };
}

/** What the change would be, refused before anything is written when it can't be made. */
async function planned(
  context: Context,
  input: CadenceInput,
): Promise<{
  readonly found: Load;
  readonly cron: string;
  readonly change: CadenceChange;
  readonly dropped: Dropped | undefined;
}> {
  const { found, timed, cadence } = await timedSchedule(context, input);
  const { setting, allowed } = cadence;
  if (!allowed.includes(input.cadence)) {
    throw new CommandError(
      "invalid_input",
      `${input.load} can run ${cadenceInWords(allowed[0] ?? "").toLowerCase()} at the fastest. Its schedule takes ${allowed.join(", ")}.`,
    );
  }
  const text = await readClientYaml(context);
  const from = cadenceIn(text, setting);
  if (from === undefined) {
    throw new CommandError("not_found", `client.yaml in the client repo doesn't set ${setting}.`);
  }
  const inWords = `${cadenceInWords(from)} to ${cadenceInWords(input.cadence).toLowerCase()}`;
  const change = { setting, from, to: input.cadence, inWords, allowed };
  return { found, cron: timed.cron, change, dropped: droppedTime(text, cadence, input.cadence) };
}

/**
 * The schedule's cron line in the loads Dagster lists, once Dagster shows it whole: while the load
 * is missing, or the schedule has no cadence yet just after a reload, undefined.
 */
function cronIn(loads: readonly Load[], load: string, schedule: string): string | undefined {
  const found = loads
    .find((each) => each.name === load)
    ?.schedules.find((each) => each.name === schedule);
  return found?.cadence === undefined ? undefined : found.cron;
}

/** The schedule a cadence change is made to, with its cron line before the change. */
interface Changing {
  readonly load: Load;
  readonly schedule: string;
  readonly cron: string;
}

/** Changes one cadence and checks that Dagster's cron line has moved. */
async function applied(
  context: Context,
  changing: Changing,
  change: CadenceChange,
  dropped: Dropped | undefined,
) {
  const {
    load: { name, location },
    schedule,
    cron,
  } = changing;
  const { setting, from, to } = change;
  const words = (cadence: string) => cadence.replaceAll("_", " ");
  const currentCron = (loads: readonly Load[]) => cronIn(loads, name, schedule);
  const moved = (loads: readonly Load[]) => {
    const now = currentCron(loads);
    return now !== undefined && now !== cron;
  };
  await changeLoadConfiguration(
    context,
    (before) => {
      const hadOwn = hasSetting(before, setting);
      const cleaned =
        dropped === undefined || !hadOwn
          ? before
          : dropped.kind === "time"
            ? withoutTime(before, dropped.settings.time)
            : withoutAuditSlot(before, dropped.schedulePath, "daily");
      return {
        text: withCadence(cleaned, setting, to),
        message: `Run ${name} ${words(to)}`,
        result: {
          undo: (now) => {
            if (!hadOwn) {
              return withoutScheduleBlock(now, setting);
            }
            const cadence = withCadence(now, setting, from);
            if (dropped === undefined || dropped.at === undefined) {
              return cadence;
            }
            return withTime(cadence, dropped.settings, dropped.at);
          },
          message: `Put back ${name} at ${words(from)}`,
          reload: async (runner) =>
            runner.reload(
              { location, settled: (loads) => currentCron(loads) === cron },
              context.signal,
            ),
          restored: `Dipper put back ${from} in client.yaml.`,
        },
      };
    },
    async (runner) => {
      const outcome = await runner.reload({ location, settled: moved }, context.signal);
      return outcome.ok ? { result: undefined } : outcome;
    },
    `Dagster couldn't load ${name} at ${to}`,
  );
}

export const loadCadencePreview = defineCommand({
  name: "load.cadence.preview",
  description:
    "Shows how a change to how often a load's schedule runs would look, for developers, before load.cadence.set makes it: the cadence now and after, in words, and every cadence the schedule may take. Changes nothing.",
  input: CadenceInput,
  output: CadenceChange,
  effects: "read",
  mcp: false,
  role: "developer",
  run: async (input, context) => ({ result: (await planned(context, input)).change }),
});

async function enableNewAudits(context: Context, load: Load): Promise<Load> {
  const audits = load.schedules.filter(
    (audit) => (audit.role === "daily_audit" || audit.role === "weekly_audit") && !audit.on,
  );
  let current = load;
  for (const audit of audits) {
    current = await loadsOf(context).switchSchedule(
      { load: load.name, schedule: audit.name, on: true },
      context.signal,
    );
  }
  return current;
}

export const loadCadenceSet = defineCommand({
  name: "load.cadence.set",
  description:
    "Changes how often a load's schedule runs, for developers: commits client.yaml as you, then has Dagster load it again. Only a schedule with a cadence in load.list, and only a cadence it allows. A cadence faster than daily takes out the time of day load.time.set gave it, and enables newly added audit schedules when the refresh schedule is already on. Moving to daily or weekly drops any daily audit time override. A per-tab load inherits the connection schedule until it has its own. Changing this tab leaves the other tabs alone. Whether the schedule is on stays as it was. Returns the change and the load as it now stands.",
  input: CadenceInput,
  output: CadenceSet,
  effects: "write",
  mcp: false,
  role: "developer",
  run: async (input, context) => {
    const { found, cron, change, dropped } = await planned(context, input);
    if (change.from === change.to) {
      return { result: { change, load: await loadShown(context, found) } };
    }
    const wasOn = found.schedules.some((each) => each.name === input.schedule && each.on);
    await applied(context, { load: found, schedule: input.schedule, cron }, change, dropped);
    const listed =
      (await loadsOf(context).list(context.signal)).find((each) => each.name === input.load) ??
      found;
    const now =
      wasOn && !TIMED_CADENCES.includes(change.to)
        ? await enableNewAudits(context, listed)
        : listed;
    return { result: { change, load: await loadShown(context, now) } };
  },
});
