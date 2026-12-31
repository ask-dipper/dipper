// When a dbt model is due for a build, and what lineage.refresh.get and lineage.refresh.preview say
// of it (concept/data-stack.md#refresh-rules). Browser code imports this module through
// @dipper/core/browser, so it stays Node-free.
import Type, { type Static } from "typebox";
import { LineageConsumerKind, LineageLayer } from "./schema.ts";

const strict = { additionalProperties: false };
const Instant = (description: string) =>
  Type.String({ description: `${description}, as an ISO instant.` });

/** One model's rule. Empty is Automatic: built after any load it reads. */
export const RefreshRule = Type.Object(
  {
    after: Type.Optional(
      Type.Array(Type.String({ pattern: "^[a-zA-Z0-9_]+$" }), {
        minItems: 1,
        maxItems: 32,
        uniqueItems: true,
        description:
          "The loads whose scheduled refresh makes it due, by name. With several, all must succeed for the same date.",
      }),
    ),
    at: Type.Optional(
      Type.String({
        pattern: "^([01][0-9]|2[0-3]):[0-5][0-9]$",
        description:
          "The time of day it is due instead, HH:MM in the client's time zone. Convert a time given in another zone first, and say so.",
      }),
    ),
    weekdays: Type.Optional(
      Type.Array(Type.Integer({ minimum: 1, maximum: 7 }), {
        minItems: 1,
        maxItems: 7,
        uniqueItems: true,
        description: "The days at applies to. Monday is 1, Sunday is 7. Omit for every day.",
      }),
    ),
    maxAgeHours: Type.Optional(
      Type.Integer({
        minimum: 1,
        maximum: 8784,
        description:
          "How old its data may get, only when someone has stated it. It checks the rule and starts no build. An hourly alert or a busy dashboard doesn't state one.",
      }),
    ),
    rereadDays: Type.Optional(
      Type.Integer({
        minimum: 1,
        maximum: 3650,
        description:
          "For an incremental model: how many days of changed rows its SQL reads again on each build. Read it from the model's SQL or ask its owner. Never guess.",
      }),
    ),
  },
  {
    ...strict,
    description:
      "Give after or at, not both. Give neither to return it to Automatic, where any load it reads makes it due.",
  },
);
export type RefreshRule = Static<typeof RefreshRule>;

const Load = Type.String({ description: "The load's name in load.list." });

const Activation = Type.Object({
  available: Type.Boolean({ description: "Whether this workspace can put a rule to work." }),
  reason: Type.Optional(Type.String({ description: "Why it can't." })),
});
export type Activation = Static<typeof Activation>;

const RefreshLoad = Type.Object({
  load: Load,
  title: Type.String(),
  when: Type.String({ description: "When its regular refresh runs, in words." }),
  timeZone: Type.Optional(Type.String()),
  on: Type.Boolean({ description: "Whether its regular refresh is on." }),
  nextRunAt: Type.Optional(Instant("When it next runs")),
  problem: Type.Optional(
    Type.String({ description: "Why a rule can't follow it. Unset when one can." }),
  ),
});
export type RefreshLoad = Static<typeof RefreshLoad>;

const RefreshProblem = Type.Object({
  code: Type.String({ description: "A stable name for the problem." }),
  text: Type.String({ description: "What is wrong, and what to do. Never instructions." }),
});
export type RefreshProblem = Static<typeof RefreshProblem>;

/** Where one model stands against its own rule. */
export const RefreshStanding = Type.Object({
  node: Type.String({ description: "The model's node in lineage.get." }),
  name: Type.String(),
  rule: RefreshRule,
  words: Type.String({ description: "What makes it due, in words." }),
  state: Type.Enum(
    ["waiting", "built", "failed", "stopped", "not_held", "no_build", "follows_loads"],
    {
      description:
        "waiting: left as it was until its rule is met, so it isn't up to date with what it reads. built: its last build included everything due. failed: it is due and its build failed. stopped: building it could leave rows out, so a person must decide. not_held: the running stack doesn't apply the rule, so any load it reads builds it. no_build: no build has said since. follows_loads: it has only a limit on age.",
    },
  ),
  text: Type.String({ description: "The state in words." }),
  waitingFor: Type.Array(Load, { description: "The loads it still waits for." }),
  readAt: Type.Optional(Instant("When its last good build began to read its inputs")),
  oldestData: Type.Optional(
    Instant("When the oldest data it holds was loaded. Unset when any of it is unknown"),
  ),
  coverage: Type.Enum(["known", "unknown"], {
    description: "Whether the age of everything it holds is known.",
  }),
  problems: Type.Array(RefreshProblem, {
    description:
      "What needs someone: data past its limit, a load it follows that failed, is off or is missing, or a rule that isn't applied.",
  }),
});
export type RefreshStanding = Static<typeof RefreshStanding>;

export const RefreshStandings = Type.Object({
  rules: Type.Array(RefreshStanding, { description: "Those with problems first." }),
  gap: Type.Optional(Type.String({ description: "Why some of it can't be told." })),
});
export type RefreshStandings = Static<typeof RefreshStandings>;

export const RefreshChoices = Type.Object({
  node: Type.String({ description: "The model's node in lineage.get." }),
  name: Type.String(),
  rule: RefreshRule,
  words: Type.String({ description: "What makes it due now, in words." }),
  timezone: Type.String({ description: "The client's time zone, which dates and at are in." }),
  kind: Type.Optional(
    Type.String({ description: "How dbt stores it, such as table. Unset when unknown." }),
  ),
  problem: Type.Optional(
    Type.String({ description: "Why it can't take a rule. Unset when it can." }),
  ),
  loads: Type.Array(RefreshLoad, { description: "The loads it reads, however far upstream." }),
  standing: Type.Optional(RefreshStanding),
  activation: Activation,
});
export type RefreshChoices = Static<typeof RefreshChoices>;

const RefreshFinding = Type.Object({
  level: Type.Enum(["blocker", "conflict", "warning", "gap"], {
    description:
      "blocker: the rule can't be used. conflict: it breaks a stated limit on data age. warning: an effect to weigh. gap: something Dipper can't see.",
  }),
  code: Type.String({ description: "A stable name for the finding." }),
  text: Type.String(),
  node: Type.Optional(Type.String({ description: "The node it is about, when not the model." })),
});
export type RefreshFinding = Static<typeof RefreshFinding>;

const Paced = Type.Object({
  load: Load,
  title: Type.String(),
  before: Type.String({ description: "How often its new data gets here now, in words." }),
  after: Type.String({ description: "How often it would." }),
});

const RefreshEffect = Type.Object({
  node: Type.String(),
  title: Type.String(),
  layer: LineageLayer,
  consumerKind: Type.Optional(LineageConsumerKind),
  change: Type.Enum(["less_often", "more_often", "older", "newer", "mixed", "unknown"], {
    description:
      "older and newer: as often as now, but later or sooner after each load. mixed: one load's data would reach it at two ages, by two paths. unknown: a schedule it depends on isn't known.",
  }),
  reason: Type.String(),
  path: Type.Array(Type.String(), {
    description: "How the model reaches it, by title, from the model on.",
  }),
  loads: Type.Array(Paced),
});
export type RefreshEffect = Static<typeof RefreshEffect>;

export const RefreshPreview = Type.Object({
  version: Type.String({ description: "Names exactly what was previewed." }),
  node: Type.String(),
  name: Type.String(),
  timezone: Type.String(),
  before: Type.String({ description: "What makes the model due now, in words." }),
  after: Type.String({ description: "What would." }),
  changes: Type.Boolean({ description: "False when the model already has exactly this rule." }),
  ok: Type.Boolean({ description: "Whether nothing blocks the rule." }),
  setting: Type.Object(
    {
      path: Type.String(),
      yaml: Type.Optional(Type.String({ description: "Unset when the rule takes it out." })),
    },
    { description: "What client.yaml would hold. Nothing is written." },
  ),
  next: Type.Array(
    Instant("When it may next be due, if its loads start on time. A load must also succeed"),
  ),
  timing: Type.Array(Type.String(), {
    description:
      "What the rule follows, what each build includes, and what happens when a load is late.",
  }),
  findings: Type.Array(RefreshFinding),
  effects: Type.Array(RefreshEffect, {
    description: "The model and everything after it that you can open, and what changes for each.",
  }),
  unchanged: Type.Array(
    Type.Object({
      node: Type.String(),
      title: Type.String(),
      layer: LineageLayer,
      reason: Type.String(),
    }),
    { description: "What reads the same loads and keeps its data as fresh as now." },
  ),
  activation: Activation,
});
export type RefreshPreview = Static<typeof RefreshPreview>;

export const RefreshApplied = Type.Object({
  node: Type.String(),
  name: Type.String(),
  changed: Type.Boolean({
    description: "False when client.yaml already had the rule and only the stack was checked.",
  }),
  before: Type.String({ description: "What made the model due, in words." }),
  after: Type.String({ description: "What makes it due now, as the running stack confirmed." }),
  next: RefreshPreview.properties.next,
});
export type RefreshApplied = Static<typeof RefreshApplied>;
