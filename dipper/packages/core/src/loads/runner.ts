// What load.list and load.start read and start loads with (concept/data-stack.md#loading).
// Whoever builds a command's context hands one to commands, as with the issue filer. The loads are
// the Dagster jobs the stack marks as safe to start by hand (docs/dagster-conventions.md).
import Type, { type Static } from "typebox";
import { CalendarTiming } from "./calendar.ts";
import { LoadRun } from "./run.ts";

export { LoadRun } from "./run.ts";

/** What load.start returns about the run it started. */
export const LoadStarted = Type.Object({ run: LoadRun });

/** A value a load's setting takes. */
export const SettingValue = Type.Union([Type.String(), Type.Number(), Type.Boolean()]);

/** One setting a run of a load may be given. */
const LoadSetting = Type.Object({
  name: Type.String(),
  type: Type.Enum(["text", "number", "boolean"], {
    description: "The kind of value the setting takes.",
  }),
  required: Type.Boolean(),
  description: Type.Optional(Type.String({ description: "What the setting does, from Dagster." })),
});

/** What role a schedule plays for its job (Dipper Connectors ADR 0077). */
export const ScheduleRole = Type.Union(
  [Type.Literal("refresh"), Type.Literal("daily_audit"), Type.Literal("weekly_audit")],
  { description: "Role the schedule plays for its job: refresh, daily_audit, or weekly_audit." },
);

/** One schedule that starts a load (concept/data-stack.md#schedules). */
export const LoadSchedule = Type.Object({
  name: Type.String({ description: "The schedule's name, which load.schedule takes." }),
  title: Type.String({ description: "The schedule's name for people, such as Keep up to date." }),
  description: Type.Optional(
    Type.String({ description: "What the schedule's runs do, from Dagster." }),
  ),
  role: Type.Optional(ScheduleRole),
  calendar: Type.Optional(CalendarTiming),
  when: Type.String({ description: "When it runs, in words, such as Daily at 6:00 AM." }),
  cron: Type.String({ description: "When it runs, as Dagster's cron line." }),
  timeZone: Type.Optional(Type.String({ description: "The time zone the cron line is read in." })),
  on: Type.Boolean({ description: "Whether the schedule starts the load. Off, it never does." }),
  switchable: Type.Optional(
    Type.Literal(false, {
      description:
        "Set when the connected Dagster doesn't let Dipper change this schedule: not its switch, and not its timing. Unset, it may.",
    }),
  ),
  nextRunAt: Type.Optional(
    Type.String({ description: "When it next starts the load, as an ISO instant, while on." }),
  ),
  cadence: Type.Optional(
    Type.Object(
      {
        setting: Type.String({ description: "Where client.yaml sets it." }),
        allowed: Type.Array(Type.String(), {
          description: "The cadences load.schedule.apply may give it, fastest first.",
        }),
        current: Type.Optional(
          Type.String({ description: "The cadence client.yaml gives it now." }),
        ),
        timeSetting: Type.Optional(
          Type.String({
            description:
              "Where client.yaml sets its time of day, when it runs daily or weekly: load.schedule.apply changes it.",
          }),
        ),
        at: Type.Optional(
          Type.String({
            description:
              "The time of day client.yaml gives it now, HH:MM in its timeZone. Unset, Dipper Connectors picks the time.",
          }),
        ),
      },
      {
        description:
          "How often it runs, when client.yaml sets that: load.schedule.apply changes it. Unset for a schedule Dipper Connectors times itself.",
      },
    ),
  ),
  timeSetting: Type.Optional(
    Type.String({
      description:
        "Where client.yaml sets this audit schedule's time of day: load.schedule.apply changes it.",
    }),
  ),
  at: Type.Optional(
    Type.String({
      description:
        "The time of day client.yaml gives this audit schedule now, HH:MM in its timeZone. Unset, Dipper Connectors picks the time.",
    }),
  ),
  lastRun: Type.Optional(LoadRun),
  usualSeconds: Type.Optional(
    Type.Integer({
      description:
        "How long its runs take on average, in seconds, over those of its last 20 that succeeded.",
    }),
  ),
});

/** Something that starts a load when something else happens (concept/data-stack.md#schedules). */
const LoadSensor = Type.Object({
  name: Type.String({ description: "The sensor's name in Dagster." }),
  title: Type.String({ description: "The sensor's name for people, such as After loads." }),
  on: Type.Boolean({ description: "Whether it starts the load. Off, it never does." }),
});

/** A load: a job that brings one source's data into the warehouse, which Dipper can start. */
export const Load = Type.Object({
  name: Type.String({ description: "The load's name, which load.start takes." }),
  projectCheck: Type.Optional(
    Type.String({
      description:
        "Run ID of the current passing check for projectCommit. Review the results before publishing.",
    }),
  ),
  projectCommit: Type.Optional(
    Type.String({
      description:
        "On Build models, the prepared project commit a developer can check with dbt.project.check.",
    }),
  ),
  jobRole: Type.Optional(
    Type.Enum(["load", "build", "other"], {
      description:
        "The role the job declares, when present. Only source loads and builds are listed.",
    }),
  ),
  title: Type.String({ description: "The load's name for people, such as Shopify orders." }),
  description: Type.Optional(Type.String({ description: "What the load does, from Dagster." })),
  about: Type.Optional(
    Type.String({ description: "What the load does, in one plain line for people." }),
  ),
  location: Type.String({ description: "The Dagster code location that holds the load." }),
  origin: Type.Optional(
    Type.Union([Type.Literal("library"), Type.Literal("pipe")], {
      description:
        "Where the load's source comes from: library for Dipper's standard library, tested and updated with each toolkit version, or pipe for a pipe of the client's own. Unset for a job that loads no source, such as the dbt build.",
    }),
  ),
  connector: Type.Optional(
    Type.Object(
      {
        name: Type.String({ description: "The connector's name, such as shopify." }),
        title: Type.String({ description: "Its name for people, such as Shopify." }),
      },
      {
        description:
          "The outside tool a library load's source belongs to, as Dipper Connectors' contract names it. Every Shopify source's load names Shopify. Unset for a pipe.",
      },
    ),
  ),
  connection: Type.Optional(
    Type.Object(
      {
        name: Type.String({ description: "The named connection's name, such as company_inputs." }),
        title: Type.String({ description: "Its name for people, such as Company Inputs." }),
      },
      {
        description:
          "The named connection a per-table load belongs to, such as Company Inputs for Google Sheets tabs.",
      },
    ),
  ),
  dataset: Type.Optional(
    Type.String({
      description:
        "The dataset its rows land in: the schema's name in the warehouse, such as raw_klaviyo. Unset when Dagster doesn't say.",
    }),
  ),
  firstSchedule: Type.Optional(
    Type.Object(
      {
        source: Type.String(),
        connection: Type.Optional(Type.String()),
        perTable: Type.Optional(Type.Literal(true)),
        cadences: Type.Array(Type.String(), { minItems: 1 }),
      },
      {
        description:
          "This configured source can take its first schedule with source.set. For a per-table source this sets the connection default.",
      },
    ),
  ),
  byDay: Type.Optional(
    Type.Boolean({
      description:
        "True when the load keeps tables by day, so load.history can show and load its past days. Unset for a load that reads its source whole each run.",
    }),
  ),
  settings: Type.Array(LoadSetting, {
    description: "What a run may be given. A load with none takes no settings.",
  }),
  schedules: Type.Array(LoadSchedule, {
    description: "The schedules that start the load on their own. A load with none runs by hand.",
  }),
  sensors: Type.Optional(
    Type.Array(LoadSensor, {
      description:
        "What starts the load when something else happens, such as a build after loads finish. Unset when nothing does.",
    }),
  ),
  lastRun: Type.Optional(LoadRun),
  usualSeconds: Type.Optional(
    Type.Integer({
      description:
        "How long its runs take on average, in seconds, over those of its last 20 that succeeded.",
    }),
  ),
  nextRunAt: Type.Optional(
    Type.String({
      description:
        "When a schedule next starts the load, as an ISO instant. Unset when none is on.",
    }),
  ),
});

const LocationFailure = Type.Object({ location: Type.String(), message: Type.String() });
export type LocationFailure = Static<typeof LocationFailure>;

/** What load.list returns. */
export const LoadList = Type.Object({
  loads: Type.Array(Load),
  failedLocations: Type.Optional(Type.Array(LocationFailure)),
});

/** What load.schedule returns: the load as it stands once its schedule is switched. */
export const SwitchedLoad = Type.Object({ load: Load });

export type Load = Static<typeof Load>;
export type LoadList = Static<typeof LoadList>;
export type LoadSchedule = Static<typeof LoadSchedule>;

/** Whether the schedule audits the load, rather than refreshing it. */
export function isAudit({ role }: Pick<LoadSchedule, "role">): boolean {
  return role?.endsWith("_audit") === true;
}

/** Whether the schedule, among its load's, starts the load: on, and no audit waiting on its refresh. */
export function startsLoad(schedule: LoadSchedule, schedules: readonly LoadSchedule[]): boolean {
  const refreshOff = schedules.some(({ role, on }) => role === "refresh" && !on);
  return schedule.on && !(isAudit(schedule) && refreshOff);
}

/** An enabled audit waits while its refresh is off. Other schedules run independently. */
export function isScheduled({ schedules }: Load): boolean {
  return schedules.some((schedule) => startsLoad(schedule, schedules));
}

/** A raw-data load may supply a dependency even if it only runs by hand. */
export function canPrecede(load: Load): boolean {
  return (
    load.dataset !== undefined || load.schedules.some((schedule) => schedule.calendar !== undefined)
  );
}
export type SettingValue = Static<typeof SettingValue>;

/** What starts one run. */
export interface LoadStart {
  /** The load's name. */
  readonly load: string;
  /** Values by setting name. */
  readonly settings: Readonly<Record<string, SettingValue>>;
  /** Tags the run carries in Dagster, such as who started it. */
  readonly tags: Readonly<Record<string, string>>;
  /** One of the load's schedules, to start the run that schedule would start now. */
  readonly schedule?: string | undefined;
}

/** What switches one of a load's schedules on or off. */
export interface ScheduleSwitch {
  /** The load's name. */
  readonly load: string;
  /** The schedule's name, among the load's. */
  readonly schedule: string;
  readonly on: boolean;
}

/** How a reload of the code location that holds a load went. */
export type Reloaded =
  | { readonly ok: true; readonly load?: Load }
  // Another location may own the edit only when this one loaded successfully.
  | { readonly ok: false; readonly reason: string; readonly unchanged?: true };

/** Which code location to reload, and how to tell from its loads that the change took. */
export interface ReloadUntil {
  readonly location: string;
  /** When only one load can settle the change, read and return it without listing every job. */
  readonly only?: string;
  readonly settled: (loads: readonly Load[]) => boolean;
}

/** Lists and starts the stack's loads, and switches their schedules. */
export interface LoadRunner {
  readonly list: (
    signal?: AbortSignal,
    only?: string,
    failed?: (failure: LocationFailure) => void,
  ) => Promise<Load[]>;
  /**
   * Every code location in the workspace, including ones that failed to load. A
   * client's first source or pipe goes in a location that lists none until then.
   */
  readonly locations: (signal?: AbortSignal) => Promise<string[]>;
  readonly start: (start: LoadStart, signal?: AbortSignal) => Promise<LoadRun>;
  /** Switches the schedule, then answers with the load as it now stands. */
  readonly switchSchedule: (change: ScheduleSwitch, signal?: AbortSignal) => Promise<Load>;
  /**
   * Has Dagster load a code location's definitions again, as after client.yaml changed, until
   * its loads show the change. Fails with Dagster's reason when they don't load.
   */
  readonly reload: (until: ReloadUntil) => Promise<Reloaded>;
}
