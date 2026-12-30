// A routine's check on data (concept/alerts.md): the condition that decides whether the routine does
// anything. This is what the commands take and return, and what the store keeps.
import Type, { type Static } from "typebox";
import {
  AppId,
  CubeDataset,
  FunctionDataset,
  Input,
  Name,
  SqlDataset,
  Ungoverned,
} from "@dipper/contracts";
import { Cell, QueryInput, QueryResult } from "../../cube/schema.ts";
import { DateRangeValue } from "../../dates/expression.ts";
import { Failing } from "../../schedule/failing.ts";
import { SAME_AS } from "../../strict.ts";
import { Preset } from "./preset.ts";

/**
 * A date filter Dipper works out again at each run, in the client's calendar, so "the last 7
 * completed days" moves with time (concept/alerts.md#from-a-component).
 */
const CheckDates = Type.Object(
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
export const CheckQuery = Type.Object(
  { ...Type.Omit(QueryInput, ["sql", "total"]).properties, dates: Type.Optional(CheckDates) },
  {
    additionalProperties: false,
    [SAME_AS]: "query.run",
    description:
      "The query the check reads: what query.run takes, without sql and total, plus dates.",
  },
);
export type CheckQuery = Static<typeof CheckQuery>;

/** The most datasets a check copies. An app's calculation reads a handful. */
const MOST_COPIED = 20;

/**
 * An app's dataset copied into a check, with every dataset it reads and the inputs those name, each
 * holding the value it had as its default (concept/alerts.md#from-a-component). A notebook's own
 * steps aren't among them, so a check never reads the warehouse's tables or holds Python.
 */
export const CheckData = Type.Object(
  {
    dataset: Type.Unsafe<string>({
      ...Name,
      description: "The dataset whose rows the check reads.",
    }),
    datasets: Type.Record(Type.String(), Type.Union([CubeDataset, SqlDataset, FunctionDataset]), {
      minProperties: 1,
      maxProperties: MOST_COPIED,
      description:
        "That dataset and those it reads, each declared after the ones it reads, as in an app file.",
    }),
    inputs: Type.Optional(
      Type.Record(Type.String(), Input, {
        description:
          "The inputs the datasets name, each with the value to use as its default. A relative date range moves with time.",
      }),
    ),
  },
  {
    additionalProperties: false,
    description:
      "In place of query: a copy of an app's dataset that SQL or a saved function works out, from routine.from_dataset. The condition reads its rows as the table result.",
  },
);
export type CheckData = Static<typeof CheckData>;

/** What a check reads: a Cube query, or a copied dataset. Exactly one is given. */
export const CheckReads = {
  query: Type.Optional(CheckQuery),
  data: Type.Optional(CheckData),
};
export interface CheckReads {
  readonly query?: CheckQuery | undefined;
  readonly data?: CheckData | undefined;
}

/** A measure a check can watch, with its title for a person. */
const Checkable = Type.Object({
  name: Type.String(),
  title: Type.String(),
  format: Type.Optional(
    Type.String({
      description: "Such as percent, whose values are fractions: 0.02 is 2%.",
    }),
  ),
});

/** Why nothing can go out by email, for whoever picks where messages go. */
export const EmailOff = Type.Optional(
  Type.String({
    description:
      "Why messages can only go to Inbox, where this Dipper has no email set up. Tell the person when they expect an email. Left out where email works.",
  }),
);

export const CheckStart = Type.Object({
  ...CheckReads,
  measures: Type.Array(Checkable, { description: "What a preset can watch, one row's numbers." }),
  noPreset: Type.Optional(
    Type.String({
      description: "Why a preset can't watch it, so its condition has to be written as sql.",
    }),
  ),
  emailOff: EmailOff,
});
export type CheckStart = Static<typeof CheckStart>;

/** When a check tells beyond the turn to true (concept/alerts.md#sending). Each is off unset. */
const CheckOptions = Type.Object(
  {
    repeatEveryHours: Type.Optional(
      Type.Integer({
        minimum: 1,
        description: "Tell again this often for as long as the check stays true, such as 72.",
      }),
    ),
    expireAfterSending: Type.Optional(
      Type.Boolean({ description: "Tell once, then stop running until it is turned back on." }),
    ),
    notifyWhenClear: Type.Optional(
      Type.Boolean({ description: "Also tell when the check turns back to false." }),
    ),
  },
  { additionalProperties: false },
);

export const CheckChannel = Type.Enum(["inbox", "email", "both"]);

/** The three ways to give the condition itself. Exactly one is given. */
export const CheckCondition = {
  preset: Type.Optional(Preset),
  sql: Type.Optional(
    Type.String({
      minLength: 1,
      description:
        "The check in place of a preset: one DuckDB SELECT over the rows of the query or data, as the table result, with dots in member names as underscores. It returns exactly one row with a boolean column triggered, and any other columns the message should quote, such as value and threshold.",
    }),
  ),
  newData: Type.Optional(
    Type.Literal(true, {
      description:
        "In place of a condition on the numbers: true each time new data has come in for what the query or data reads. When several sources feed it, that is once all of them have more. Refused where Dipper can't tell when the data last changed.",
    }),
  ),
};

/** What a person sets on a check. Its condition is a preset, sql or newData. */
const SETTINGS = {
  ...CheckReads,
  ...CheckCondition,
  channel: Type.Optional(CheckChannel),
  note: Type.Optional(
    Type.String({
      maxLength: 200,
      description: "One line sent with its message, such as Check the Meta campaigns.",
    }),
  ),
  options: Type.Optional(CheckOptions),
  app: Type.Optional(
    Type.Unsafe<string>({ ...AppId, description: "The app the check came from." }),
  ),
};
export const CheckInput = Type.Object(SETTINGS, {
  additionalProperties: false,
  description:
    "A condition on data, looked at on the schedule. The routine does its prompt, skill or task only when the check turns true. With none of those it is an alert: it sends you a message then, on channel, which is both Inbox and email unless set, or Inbox alone where no email is set up.",
});
export type CheckInput = Static<typeof CheckInput>;
export const CheckChanges = Type.Object(Type.Partial(CheckInput).properties, {
  additionalProperties: false,
  description: "Changes to its check. Only the settings given change.",
});
export type CheckChanges = Static<typeof CheckChanges>;

/** A check as its routine keeps it. */
export const RoutineCheck = Type.Object({
  ...CheckReads,
  sql: Type.String(),
  newData: Type.Optional(
    Type.Object(
      { since: Type.String() },
      {
        description:
          "Set on a check that is true each time new data comes in, with how far the data went when it was made.",
      },
    ),
  ),
  channel: CheckChannel,
  note: Type.Union([Type.String(), Type.Null()]),
  options: CheckOptions,
  app: Type.Union([Type.String(), Type.Null()]),
});
export type RoutineCheck = Static<typeof RoutineCheck>;

const Row = Type.Record(Type.String(), Cell);

/** One run of a check, as the kernel keeps it. */
export const CheckRun = Type.Object({
  at: Type.String(),
  /** What it found, or why there was nothing to find. */
  outcome: Type.Enum(["true", "false", "skipped", "failed"]),
  /** The row the check returned, when it returned one. */
  row: Type.Union([Row, Type.Null()]),
  /** The row's columns, with their formats. Runs kept before Dipper recorded them have none. */
  columns: Type.Optional(QueryResult.properties.columns),
  /** How far the data was known complete when the check ran. Null when unknown, or it didn't run. */
  asOf: Type.Union([Type.String(), Type.Null()]),
  /** Why a failed run failed, or a skipped run was skipped. */
  error: Type.Union([Type.String(), Type.Null()]),
  /** Whether a message went out, or the routine's own work is what tells of it. */
  sent: Type.Boolean(),
  /** Runs kept before Dipper recorded it have none. */
  unsent: Type.Optional(
    Type.String({
      description:
        "Why a message that was due didn't go out, or with sent true, which of its two channels it missed.",
    }),
  ),
});
export type CheckRun = Static<typeof CheckRun>;

/**
 * Where a check stands after its runs so far, which outlives them: they are deleted after 90 days.
 * It holds nothing the check read.
 */
export const CheckStanding = Type.Object({
  /** What it found the last time it had an answer, or null before that. */
  answer: Type.Union([Type.Enum(["true", "false"]), Type.Null()]),
  /** How far the data went then. */
  asOf: Type.Union([Type.String(), Type.Null()]),
  /** When its owner was last told of the turn to true it is still in, or null when they weren't. */
  toldAt: Type.Union([Type.String(), Type.Null()]),
  /** The failed runs in a row it is in: when the first was, and how many. */
  failing: Type.Union([Failing, Type.Null()]),
});
export type CheckStanding = Static<typeof CheckStanding>;

/**
 * Where a check stands, as its routine keeps it. A run that is done again after a failed save goes
 * by what stood before it, so it finds the same.
 */
export const SavedStanding = Type.Object({
  /** The kernel's ID of the run it was saved by. */
  run: Type.String(),
  before: CheckStanding,
  after: CheckStanding,
});
export type SavedStanding = Static<typeof SavedStanding>;

/** What routine.runs says of a run that was a check. */
export const CheckFound = Type.Object({
  triggered: Type.Union([Type.Boolean(), Type.Null()], {
    description: "Whether the check was true. Null when it had no answer.",
  }),
  ...Type.Pick(CheckRun, ["row", "columns", "asOf", "sent", "unsent"]).properties,
});

/** What a check's run came to: its record, or null when the routine was paused or changed first. */
export const CheckResult = Type.Object({
  run: Type.Union([CheckRun, Type.Null()]),
  /** Why Dipper paused the routine instead, such as an owner who can no longer see its data. */
  stopped: Type.Union([Type.String(), Type.Null()]),
  /** Whether the run had something to tell. `run.sent` says whether it went out. */
  message: Type.Boolean(),
});
export type CheckResult = Static<typeof CheckResult>;

/** What a check finds on current data. */
export const Finding = Type.Object({
  triggered: Type.Boolean({ description: "Whether the check's condition is met now." }),
  columns: QueryResult.properties.columns,
  /** The check's one row, with triggered and the values a message quotes. */
  row: Row,
  /** Set when Python worked the rows out, so a message can say the numbers aren't governed. */
  ungoverned: Type.Optional(Ungoverned),
});
export type Finding = Static<typeof Finding>;
