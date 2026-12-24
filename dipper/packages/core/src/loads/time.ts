// The time of day a daily or weekly load's schedule starts, as load.time.set describes a change to
// it (concept/data-stack.md#changing-when-a-load-runs). The web app reads these too.
import Type, { type Static } from "typebox";
import { Load } from "./runner.ts";

/** The cadences that start once a day or less, and so take a time of day. */
export const TIMED_CADENCES: readonly string[] = ["daily", "weekly"];

export const TimeChange = Type.Object({
  setting: Type.String({ description: "Where client.yaml sets it." }),
  from: Type.Optional(
    Type.String({
      description: "The time client.yaml gives it now. Unset, Dipper Connectors picks it.",
    }),
  ),
  to: Type.String({ description: "The time of day it starts after the change, HH:MM." }),
  before: Type.String({ description: "When it ran before, in words, such as Daily at 6:11 AM." }),
  after: Type.String({ description: "When it runs after, in words, such as Daily at 12:00 AM." }),
  timeZone: Type.Optional(Type.String({ description: "The time zone both times are read in." })),
});

export type TimeChange = Static<typeof TimeChange>;

/** What load.time.set answers: the change, and the load as Dagster now has it. */
export const TimeSet = Type.Object({ change: TimeChange, load: Load });

/** What load.time.set takes. */
export const TimeInput = Type.Object(
  {
    load: Type.String({ description: "The load's name, as load.list gives it." }),
    schedule: Type.String({
      description:
        "The schedule's name, as load.list gives it. Its cadence.timeSetting or timeSetting must be set.",
    }),
    at: Type.String({
      pattern: "^([01][0-9]|2[0-3]):[0-5][0-9]$",
      description:
        "The time of day it should start, HH:MM on the 24-hour clock, such as 00:00 for midnight, in the schedule's timeZone from load.list. Convert a time the person gives in another zone first, and say so.",
    }),
  },
  { additionalProperties: false },
);
export type TimeInput = Static<typeof TimeInput>;
