// What load.history.adopt.* returns: history copied from another pipeline, checked and then
// recorded as loaded by Dipper Connectors' job. Browser code imports this module too.
import Type, { type Static } from "typebox";
import { Day } from "../dates/calendar.ts";
import { LoadRun } from "./run.ts";
import { OneRun } from "./run-reader.ts";

const DaySpan = Type.Object({ from: Day, to: Day }, { additionalProperties: false });

/** The copied days and tables a person names. */
export const AdoptAsk = Type.Object(
  {
    load: Type.String({ description: "The load's name, as load.list gives it." }),
    from: { ...Day, description: "The first day the copy holds, as YYYY-MM-DD." },
    to: {
      ...Day,
      description:
        "The last day the copy holds in full, as YYYY-MM-DD in the client's reporting time zone. It must have ended before the other pipeline's last load began.",
    },
    leaveOut: Type.Optional(
      Type.Array(DaySpan, {
        description:
          "Spans of days between them that the copy doesn't hold in full. They stay unloaded, so a history load can read them.",
      }),
    ),
    tables: Type.Optional(
      Type.Array(Type.String({ pattern: "^[^,\\s]+$" }), {
        minItems: 1,
        description:
          "Only these of the source's tables that load by day. Leave it out for all of them.",
      }),
    ),
  },
  { additionalProperties: false },
);
export type AdoptAsk = Static<typeof AdoptAsk>;

/** What a person confirms they read in the preview. */
export const AdoptReviewed = Type.Object({
  preview: Type.String({ description: "The preview run's ID, from the last 15 minutes." }),
  rows: Type.Integer({
    minimum: 0,
    description: "The total load.history.adopt.status gave for that preview.",
  }),
  emptyDays: Type.Integer({
    minimum: 0,
    description: "The emptyTotal load.history.adopt.status gave for that preview.",
  }),
  unchecked: Type.Optional(
    Type.Array(Type.String(), {
      description:
        "Each table load.history.adopt.status lists under unchecked. Required when it lists any.",
    }),
  ),
  absentTables: Type.Optional(
    Type.Array(Type.String(), {
      description:
        "Each table load.history.adopt.status lists under absentTables, once the person says the other pipeline never had rows for it. Required when it lists any.",
    }),
  ),
});
export type AdoptReviewed = Static<typeof AdoptReviewed>;

export const AdoptStarted = Type.Object({
  run: LoadRun,
  source: Type.String({ description: "The source, with its connection when it has one." }),
  days: Type.Integer({ description: "How many days it checks, or records as loaded." }),
  next: Type.String({ description: "What is left to do, in words." }),
});
export type AdoptStarted = Static<typeof AdoptStarted>;

const Counts = Type.Record(Type.String(), Type.Integer({ minimum: 0 }));

/** What the job reported once it succeeded. */
export const AdoptReport = Type.Object({
  source: Type.String(),
  mode: Type.Enum(["preview", "apply"]),
  days: Type.Integer({ minimum: 0, description: "How many days were asked for." }),
  tables: Type.Array(Type.String(), { description: "The tables whose days it checked." }),
  rows: { ...Counts, description: "Every row in each copied table, nested tables included." },
  total: Type.Integer({ minimum: 0, description: "All of those rows." }),
  emptyDays: Type.Record(
    Type.String(),
    Type.Object({ count: Type.Integer({ minimum: 0 }), spans: Type.Array(DaySpan) }),
    {
      description:
        "The days asked for on which each table has no row. A quiet day is normal, and so is a day the other pipeline missed: only a person can tell.",
    },
  ),
  emptyTotal: Type.Integer({
    minimum: 0,
    description:
      "Those days added up over the tables, so one day empty in two tables counts twice.",
  }),
  unchecked: Type.Record(Type.String(), Type.Array(Type.String()), {
    description:
      "What it could not check, by table. days: its empty days are unknown. columns: its source declares no columns to compare.",
  }),
  absentTables: Type.Array(Type.String(), {
    description: "Nested tables the source declares and the copy doesn't have.",
  }),
  recorded: {
    ...Counts,
    description:
      "The days an apply recorded, by table. Days already recorded don't count. Empty for a preview.",
  },
});
export type AdoptReport = Static<typeof AdoptReport>;

export const AdoptStatus = Type.Object({
  run: Type.Omit(OneRun, ["reported", "eventsTruncated"]),
  mode: Type.Optional(
    Type.Enum(["preview", "apply"], {
      description:
        "Whether the run checked the copy or recorded its days. Unset until it has succeeded.",
    }),
  ),
  report: Type.Optional({
    ...AdoptReport,
    description: "What the job reported. Unset until it has succeeded with a whole report.",
  }),
  problem: Type.Optional(
    Type.String({
      description:
        "Why a check that succeeded has no report here. A preview without one can't be applied.",
    }),
  ),
  note: Type.Optional(
    Type.String({
      description:
        "Set when an apply succeeded but its counts can't be read. Its days are recorded: never apply them again.",
    }),
  ),
});
export type AdoptStatus = Static<typeof AdoptStatus>;
