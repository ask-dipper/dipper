// An alert (concept/alerts.md): a person's scheduled check on data. This is what the commands
// take and return, and what the store keeps.
import Type, { type Static } from "typebox";
import { AppId } from "@dipper/contracts";
import { Cell, QueryInput, QueryResult } from "../cube/schema.ts";
import { DateRangeValue } from "../dates/expression.ts";
import { PlainSchedule } from "../schedule/plain.ts";
import type { Caller } from "../kernel/types.ts";
import { SAME_AS } from "../strict.ts";
import { Preset, TRIGGERED } from "./preset.ts";

/** The most active alerts one person may have. */
export const MAX_ACTIVE = 25;

/**
 * A date filter Dipper works out again at each run, in the client's calendar, so "the last 7
 * completed days" moves with time (concept/alerts.md#from-a-component).
 */
const AlertDates = Type.Object(
  {
    dimension: Type.String({ description: "The time dimension, such as orders.ordered_at." }),
    range: DateRangeValue,
  },
  {
    additionalProperties: false,
    description:
      "A date filter worked out again at each run, such as { dimension: orders.ordered_at, range: { operator: in_last, count: 7, unit: day, completed: true } }. Use it, not a fixed dateRange, for dates that should move with time.",
  },
);

/**
 * The query a check reads: what query.run takes, without its own sql and total, plus dates.
 * command.describe points at query.run for the fields it shares (commands/describe-input.ts).
 */
export const AlertQuery = Type.Object(
  { ...Type.Omit(QueryInput, ["sql", "total"]).properties, dates: Type.Optional(AlertDates) },
  {
    additionalProperties: false,
    [SAME_AS]: "query.run",
    description:
      "The query the check reads: what query.run takes, without sql and total, plus dates.",
  },
);
export type AlertQuery = Static<typeof AlertQuery>;

/** A measure an alert can check, with its title for a person. */
const Checkable = Type.Object({ name: Type.String(), title: Type.String() });

export const AlertStart = Type.Object({ query: AlertQuery, measures: Type.Array(Checkable) });
export type AlertStart = Static<typeof AlertStart>;

/** A removed alert's ID, as alert.remove returns it. */
export const RemovedAlert = Type.Object({ id: Type.String() });

const AlertState = Type.Enum(["active", "paused", "expired"]);

/** When an alert sends beyond the turn to true (concept/alerts.md#sending). Each is off unset. */
const AlertOptions = Type.Object(
  {
    repeatEveryHours: Type.Optional(
      Type.Integer({
        minimum: 1,
        description: "Send again this often for as long as the check stays true, such as 72.",
      }),
    ),
    expireAfterSending: Type.Optional(
      Type.Boolean({ description: "Send once, then stop running until it is turned back on." }),
    ),
    notifyWhenClear: Type.Optional(
      Type.Boolean({ description: "Also send when the check turns back to false." }),
    ),
  },
  { additionalProperties: false },
);

const AlertChannel = Type.Enum(["inbox", "email", "both"]);

/** What a person sets on an alert. Its check is a preset or sql. */
export const AlertSettings = {
  channel: Type.Optional(AlertChannel),
  name: Type.Optional(
    Type.String({
      pattern: "\\S",
      maxLength: 120,
      description:
        "What the alert is about. A preset names itself when this is left out, such as Net revenue goes above 50000.",
    }),
  ),
  note: Type.Optional(
    Type.String({
      maxLength: 200,
      description: "One line sent with the alert, such as Check the Meta campaigns.",
    }),
  ),
  query: AlertQuery,
  preset: Type.Optional(Preset),
  sql: Type.Optional(
    Type.String({
      minLength: 1,
      description:
        "The check in place of a preset: one DuckDB SELECT over the query's rows, as the table result, with dots in member names as underscores. It returns exactly one row with a boolean column triggered, and any other columns the message should quote, such as value and threshold.",
    }),
  ),
  schedule: Type.Union([
    PlainSchedule,
    Type.String({
      // One minute of the hour, so no schedule runs more than once an hour.
      pattern: "^[0-5]?\\d(\\s+\\S+){4}$",
      description:
        "When the check runs: a five-field cron expression in the client's time zone, such as 0 9 * * 1-5 for weekdays at 9:00 AM. The minute is one number, so it runs once an hour at most.",
    }),
  ]),
  options: Type.Optional(AlertOptions),
  app: Type.Optional(
    Type.Unsafe<string>({ ...AppId, description: "The app the alert came from." }),
  ),
};

/** What a run of the check found, or why there was nothing to find. */
const RunOutcome = Type.Enum(["true", "false", "skipped", "failed"]);

export const Alert = Type.Object({
  id: Type.String(),
  /** The owner's email, in lowercase. */
  owner: Type.String(),
  name: Type.String(),
  note: Type.Union([Type.String(), Type.Null()]),
  query: AlertQuery,
  sql: Type.String(),
  schedule: Type.String(),
  channel: AlertChannel,
  options: AlertOptions,
  app: Type.Union([Type.String(), Type.Null()]),
  state: AlertState,
  /** Why Dipper paused it, such as failed runs. Null when a person did, or it isn't paused. */
  pausedReason: Type.Union([Type.String(), Type.Null()]),
  /** ISO 8601 instants. */
  createdAt: Type.String(),
  updatedAt: Type.String(),
  /** Its newest run, without the check's row, or null before the first. */
  lastRun: Type.Union([Type.Object({ at: Type.String(), outcome: RunOutcome }), Type.Null()]),
});
export type Alert = Static<typeof Alert>;

/** An alert as its table keeps it. Its newest run comes from the kernel's runs (history.ts). */
export const StoredAlert = Type.Omit(Alert, ["lastRun"]);
export type StoredAlert = Static<typeof StoredAlert>;

/** An alert as the commands return it, with its schedule read for a person. */
export const AlertView = Type.Object({
  ...Alert.properties,
  scheduleInWords: Type.String({
    description: "The schedule in words, in the client's time zone, such as Weekdays at 9:00 AM.",
  }),
  nextRunAt: Type.Union([Type.String(), Type.Null()], {
    description:
      "When its check next runs, as an ISO 8601 instant: its schedule's next time, or the end of the quiet period that holds it. Null for an alert that isn't active.",
  }),
});
export type AlertView = Static<typeof AlertView>;

/** One run of an alert's check. */
export const AlertRun = Type.Object({
  at: Type.String(),
  outcome: RunOutcome,
  /** The row the check returned, when it returned one. */
  row: Type.Union([Type.Record(Type.String(), Cell), Type.Null()]),
  /** How far the data was known complete when the check ran. Null when unknown, or it didn't run. */
  asOf: Type.Union([Type.String(), Type.Null()]),
  /** Why a failed run failed, or a skipped run was skipped. */
  error: Type.Union([Type.String(), Type.Null()]),
  /** Whether a message went out. */
  sent: Type.Boolean(),
});
export type AlertRun = Static<typeof AlertRun>;

/** The kernel's task that runs an alert's check. */
export const ALERT_TASK = "command:alert.run";

/** What a run of it takes. `at` is when it started. */
export const AlertWork = Type.Object(
  { alert: Type.String(), at: Type.String(), asked: Type.Optional(Type.Boolean()) },
  { additionalProperties: false },
);
export type AlertWork = Static<typeof AlertWork>;

/** What a run came to: its record, or null when the alert was paused or changed first. */
export const AlertResult = Type.Object({
  run: Type.Union([AlertRun, Type.Null()]),
  stopped: Type.Union([Type.String(), Type.Null()]),
  message: Type.Boolean(),
});
export type AlertResult = Static<typeof AlertResult>;

/** What running an alert now did, before the command says who may read it. */
export interface AlertRunNow {
  /** The run as it is kept, or undefined when the alert was paused instead of run. */
  readonly run: AlertRun | undefined;
  /** Why Dipper paused the alert instead, such as an owner who can no longer see its data. */
  readonly stopped: string | undefined;
  /** Whether the run had a message to send. `run.sent` says whether it went out. */
  readonly message: boolean;
}

/** Runs one alert outside its schedule, for alert.run. The process that opens the passes has it. */
export interface AlertRunner {
  /** Runs the alert's check now as its owner. Resolves with "running" when one is going. */
  readonly runAlert: (alert: Alert, by: Caller) => Promise<AlertRunNow | "running">;
}

/**
 * The check's values as the app writes them, each with its column's name, without the column
 * that says true or false. A missing value is a dash.
 */
export function checkValues(
  row: Readonly<Record<string, Static<typeof Cell>>>,
): [name: string, text: string][] {
  return Object.entries(row)
    .filter(([name]) => name !== TRIGGERED)
    .map(([name, value]) => {
      const written = typeof value === "number" ? value.toLocaleString("en-US") : String(value);
      return [name, value === null ? "–" : written];
    });
}

/** What a check finds on current data. */
export const CheckResult = Type.Object({
  triggered: Type.Boolean({ description: "Whether the alert's condition is met now." }),
  columns: QueryResult.properties.columns,
  /** The check's one row, with triggered and the values a message quotes. */
  row: Type.Record(Type.String(), Cell),
});
export type CheckResult = Static<typeof CheckResult>;
