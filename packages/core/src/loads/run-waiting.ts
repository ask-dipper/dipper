// Why a queued run waits (concept/data-stack.md#runs): its place, the runs ahead of it, and about
// how long until it starts. A file of its own, since a load's run carries it too (loads/runner.ts).
import Type, { type Static } from "typebox";

/** What a run's tags say about it, each unset where no tag says, and whether it can be canceled. */
export const FACTS = {
  about: Type.Optional(
    Type.String({
      description:
        "What the run is for, in words: the draft it checks, its partition, and what started it.",
    }),
  ),
  startedBy: Type.Optional(
    Type.String({
      description: "Who started it from Dipper. Unset for a schedule's or Dagster's.",
    }),
  ),
  partition: Type.Optional(
    Type.String({ description: "The partition it loads, such as a week of history." }),
  ),
  schedule: Type.Optional(Type.String({ description: "The schedule that started it." })),
  sensor: Type.Optional(Type.String({ description: "The sensor that started it." })),
  backfill: Type.Optional(Type.Boolean({ description: "True for a run of a backfill." })),
  cancelable: Type.Optional(
    Type.Literal(false, {
      description:
        "Set when the connected Dagster doesn't let Dipper cancel this run, so run.cancel is refused. Unset, it may.",
    }),
  ),
};

/** A run that is ahead of a waiting one. */
export const RunAhead = Type.Object({
  id: Type.String({ description: "The run's id in Dagster, which run.cancel takes." }),
  job: Type.String({ description: "The job it runs, such as shopify_orders_history." }),
  status: Type.Enum(["queued", "running"]),
  ...FACTS,
  remainingSeconds: Type.Optional(
    Type.Integer({
      description:
        "About how long it still takes, from how long the job's last run that succeeded took. Unset where the job has never succeeded.",
    }),
  ),
});

/** Why a queued run waits, and behind what. */
export const Waiting = Type.Object(
  {
    place: Type.Integer({ description: "Its place among the waiting runs: 1 is next." }),
    why: Type.String({ description: "Why it waits, in a sentence a person can read." }),
    behind: Type.Array(RunAhead, {
      description: "The runs it waits behind, in the order Dagster takes them: running ones first.",
    }),
    startsInSeconds: Type.Optional(
      Type.Integer({
        description:
          "About how long until it starts: a rough guess from how long those jobs took last time. Unset where one of them has never succeeded.",
      }),
    ),
  },
  { description: "Set only while the run is queued behind other runs." },
);

export type RunAhead = Static<typeof RunAhead>;
export type Waiting = Static<typeof Waiting>;
