// load.cadence.preview and load.cadence.set: how often a load's schedule runs, where client.yaml
// sets that (concept/data-stack.md#changing-how-often-a-load-runs). Dipper changes the one value,
// commits client.yaml as the person, and has Dagster load it again. If Dagster refuses the change,
// Dipper restores the old cadence and checks it with a second reload.
import type { Static } from "typebox";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import type { Load, LoadSchedule } from "./runner.ts";
import type { CadenceChange, CadenceSet } from "./cadence.ts";
import { withOrigin } from "./origin.ts";
import { cadenceAdvice, cadenceInWords } from "./cadence.ts";
import {
  cadenceIn,
  hasSetting,
  timeIn,
  withCadence,
  withoutAuditSlot,
  withoutScheduleBlock,
  withoutTime,
  withTime,
} from "./client-yaml.ts";
import { changeLoadConfiguration } from "./configuration.ts";
import { readClientYaml } from "./current.ts";
import { loadShown } from "./shown.ts";
import { cronIn, loadsOf, namedSchedule } from "./guard.ts";
import { TIMED_CADENCES } from "./time.ts";

interface CadenceInput {
  readonly load: string;
  readonly schedule: string;
  readonly cadence: string;
}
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
  const { origin } = await withOrigin(context, found);
  const recommended = allowed.find((value) => cadenceAdvice(allowed, value) === "recommended");
  const change = {
    setting,
    from,
    to: input.cadence,
    inWords,
    allowed,
    ...(origin === "library" && recommended !== undefined
      ? {
          recommended,
          canOverlap: cadenceAdvice(allowed, input.cadence) === "can_overlap",
        }
      : {}),
  };
  return { found, cron: timed.cron, change, dropped: droppedTime(text, cadence, input.cadence) };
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
  const currentCron = (loads: readonly Load[]) =>
    cronIn(loads, name, schedule, { withCadence: true });
  const moved = (loads: readonly Load[]) => {
    const now = currentCron(loads);
    return now !== undefined && now !== cron;
  };
  return changeLoadConfiguration(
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
              { location, only: name, settled: (loads) => currentCron(loads) === cron },
              context.signal,
            ),
          restored: `Dipper put back ${from} in client.yaml.`,
        },
      };
    },
    async (runner) => {
      const outcome = await runner.reload({ location, only: name, settled: moved }, context.signal);
      return outcome.ok ? { result: outcome.load } : outcome;
    },
    `Dagster couldn't load ${name} at ${to}`,
  );
}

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

export async function previewCadence(
  context: Context,
  input: CadenceInput,
): Promise<CadenceChange> {
  return (await planned(context, input)).change;
}

export async function setCadence(
  context: Context,
  input: CadenceInput,
): Promise<Static<typeof CadenceSet>> {
  const { found, cron, change, dropped } = await planned(context, input);
  if (change.from === change.to) {
    return { change, load: await loadShown(context, found) };
  }
  const wasOn = found.schedules.some((each) => each.name === input.schedule && each.on);
  const verified = await applied(
    context,
    { load: found, schedule: input.schedule, cron },
    change,
    dropped,
  );
  const listed =
    verified ??
    (await loadsOf(context).list(context.signal, input.load)).find(
      (each) => each.name === input.load,
    ) ??
    found;
  const now =
    wasOn && !TIMED_CADENCES.includes(change.to) ? await enableNewAudits(context, listed) : listed;
  return { change, load: await loadShown(context, now) };
}
