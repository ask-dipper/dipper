// What lineage.builds answers: which models ran in a window of time, when, for how long, and why
// (concept/data-stack.md#model-builds). Browser code imports this module through
// @dipper/core/browser, so it stays Node-free.
import Type, { type Static } from "typebox";

const At = (description: string) =>
  Type.String({ description: `${description}, as an ISO instant.` });
const Seconds = (description: string) => Type.Number({ minimum: 0, description });

/** What started a project run, which is not why it built any one model. */
export const BuildCause = Type.Enum(
  ["loads", "refresh_rule", "history", "history_trim", "schedule", "rerun", "person", "unknown"],
  {
    description:
      "What started the project run: loads that finished, the time of day a model's refresh rule names, a history load that ended, a history trim, a schedule, a rerun of another run, a person in Dipper, or unknown, as when someone started it in Dagster.",
  },
);
export type BuildCause = Static<typeof BuildCause>;

export const BuildEvidence = Type.Enum(["complete", "partial", "missing", "pending"], {
  description:
    "What is known of the models: complete, partial when dbt stopped before it could say, missing when the run left no report, or pending while it is queued or running.",
});
export type BuildEvidence = Static<typeof BuildEvidence>;

const BuildCounts = Type.Object(
  {
    built: Type.Integer({ minimum: 0 }),
    failed: Type.Integer({ minimum: 0 }),
    skipped: Type.Integer({ minimum: 0 }),
    unchanged: Type.Integer({ minimum: 0 }),
  },
  {
    description: "How many models it did each to. Unset when it left no report: unknown, not zero.",
  },
);
export type BuildCounts = Static<typeof BuildCounts>;

const LoadRead = Type.Object({
  load: Type.String({ description: "The load's job, as load.list names it." }),
  run: Type.String({ description: "The load's run in Dagster." }),
  endedAt: At("When it ended"),
});
export type LoadRead = Static<typeof LoadRead>;

export const ProjectRun = Type.Object({
  id: Type.String({ description: "The run's id in Dagster, for run.get." }),
  status: Type.Enum(["queued", "running", "succeeded", "failed", "canceled"]),
  cause: BuildCause,
  loads: Type.Array(Type.String(), { description: "The loads that asked for it, by job." }),
  attempt: Type.Optional(
    Type.Object(
      { of: Type.String(), number: Type.Optional(Type.Integer({ minimum: 1 })) },
      { description: "Set when it reruns another run: that run, and which attempt this is." },
    ),
  ),
  askedAt: At("When it was asked for"),
  startedAt: Type.Optional(At("When it started")),
  endedAt: Type.Optional(At("When it ended")),
  queueSeconds: Type.Optional(Seconds("How long it waited to start.")),
  elapsedSeconds: Type.Optional(
    Seconds("How long the whole project run took on the clock, dbt's parsing and tests included."),
  ),
  modelSeconds: Type.Optional(
    Seconds(
      "The time of its models added up. Models that ran side by side each count in full, so this can exceed elapsedSeconds.",
    ),
  ),
  missingDurations: Type.Optional(
    Type.Integer({
      minimum: 0,
      description: "Its built or failed models with no recorded time. They aren't in modelSeconds.",
    }),
  ),
  evidence: BuildEvidence,
  scope: Type.Optional(
    Type.String({
      description:
        "Why it built what it did: changed_inputs built only what a load or an edit may have changed; first_of_day, manual, commit, history_refresh, and nothing_to_compare built the whole project; not_started failed before any model.",
    }),
  ),
  counts: Type.Optional(BuildCounts),
  tests: Type.Optional(
    Type.Object({
      passed: Type.Integer(),
      warned: Type.Integer(),
      failed: Type.Integer(),
      skipped: Type.Integer(),
    }),
  ),
});
export type ProjectRun = Static<typeof ProjectRun>;

export const ModelAttempt = Type.Object({
  node: Type.String({ description: "The model's node in lineage.get." }),
  run: Type.String({ description: "The project run it was part of." }),
  status: Type.Enum(["built", "failed", "skipped"], {
    description: "skipped means dbt left it out because something it reads failed.",
  }),
  startedAt: Type.Optional(At("When dbt started on it")),
  endedAt: Type.Optional(At("When dbt finished it")),
  seconds: Type.Optional(Seconds("How long it took. Unset when unknown, which is never zero.")),
  why: Type.Array(Type.String(), {
    description:
      "Why the run chose it: new_load, unknown_input (an input whose loads can't be compared), project_changed, not_built_before, always_builds, whole_project, upstream_failed, refresh_rule (its refresh rule, or that of a model it reads, made it due), or unknown.",
  }),
  rule: Type.Optional(
    Type.String({
      description:
        "For a model with a refresh rule, why the rule let this run build it: trigger_met, or an exception to the rule: not_automatic (a person or a commit asked), not_built_before, project_changed, tests_not_passed (a test of its last build didn't pass), read_stopped (a model it reads had been stopped and is built again), rule_removed, or gap_too_long (rebuilt whole, since an ordinary build would leave rows out).",
    }),
  ),
  newLoads: Type.Array(LoadRead, {
    description: "The loads whose data this build was the first of the model to include.",
  }),
  loadsKnown: Type.Boolean({
    description:
      "Whether newLoads is the whole list. False when an input's loads can't be compared, or a changed one has no recorded run.",
  }),
});
export type ModelAttempt = Static<typeof ModelAttempt>;

const RuleOutcome = Type.Object(
  {
    state: Type.Enum(["builds", "waiting", "stopped", "not_applied", "follows_loads"], {
      description:
        "waiting: left as it was until its rule is met. stopped: left, since building it could leave rows out. not_applied: built after any load, since the rule can't be kept. follows_loads: its rule only limits its age.",
    }),
    waitingFor: Type.Array(LoadRead.properties.load, { description: "The loads it waits for." }),
    readAt: Type.Optional(At("When the build whose data it holds began to read")),
    problem: Type.Optional(Type.String({ description: "What a person should look at." })),
  },
  {
    description: "For a model with a refresh rule: what the newest run in the window did about it.",
  },
);

export const ModelBuilds = Type.Object({
  node: Type.String({ description: "The model's node in lineage.get." }),
  name: Type.String(),
  kind: Type.String({
    description: "How dbt stores it: table, incremental, view, seed, snapshot.",
  }),
  stored: Type.Boolean({
    description:
      "Whether it holds rows of its own. A view's rows are read when it is, so its build says nothing of their age.",
  }),
  builds: Type.Integer({ minimum: 0, description: "Times it was built in the window." }),
  failures: Type.Integer({ minimum: 0, description: "Times building it failed." }),
  skips: Type.Integer({ minimum: 0, description: "Times dbt left it out after a failure." }),
  unchanged: Type.Integer({
    minimum: 0,
    description: "Project runs that left it as it was, since none of its inputs changed.",
  }),
  waits: Type.Integer({
    minimum: 0,
    description:
      "Project runs that left it as it was for its refresh rule. Its inputs may have newer data, so it isn't up to date.",
  }),
  rule: Type.Optional(RuleOutcome),
  latest: Type.Optional(
    Type.Enum(["built", "failed", "skipped"], {
      description: "How its newest attempt in the window went. Unset when it had none.",
    }),
  ),
  lastSuccess: Type.Optional(
    Type.Object(
      {
        at: At("When it was last built, or when the run ended if the model's own time is unknown"),
        run: Type.Optional(Type.String({ description: "Unset when before the window." })),
      },
      { description: "Its last successful build. Unset when unknown." },
    ),
  ),
  usualSeconds: Type.Optional(
    Seconds("The median time of its successful builds in the window that recorded one."),
  ),
  samples: Type.Integer({ minimum: 0, description: "How many builds usualSeconds is from." }),
  modelSeconds: Type.Optional(
    Seconds("Its successful and failed attempts' time added up. Unset when none recorded one."),
  ),
  missingDurations: Type.Integer({
    minimum: 0,
    description: "Its successful and failed attempts with no recorded time.",
  }),
});
export type ModelBuilds = Static<typeof ModelBuilds>;

const LoadInWindow = Type.Object({
  load: LoadRead.properties.load,
  run: LoadRead.properties.run,
  status: Type.Enum(["queued", "running", "succeeded", "failed", "canceled"]),
  history: Type.Optional(
    Type.Literal(true, { description: "Set for a run of a history load, which loads past days." }),
  ),
  startedAt: Type.Optional(At("When it started")),
  endedAt: Type.Optional(At("When it ended")),
});
export type LoadInWindow = Static<typeof LoadInWindow>;

export const LineageBuilds = Type.Object({
  since: At("The start of the window"),
  until: At("The end of the window"),
  timezone: Type.String({ description: "The workspace's reporting time zone." }),
  available: Type.Boolean({
    description: "Whether any project run in the window says what it did to each model.",
  }),
  gap: Type.Optional(
    Type.String({ description: "Why the answer is missing or partial, and what helps." }),
  ),
  runs: Type.Array(ProjectRun, { description: "The project's runs, newest first." }),
  models: Type.Array(ModelBuilds, { description: "Each model, the most often built first." }),
  attempts: Type.Array(ModelAttempt, {
    description:
      "What was done to one model by one run, newest first. Views are listed only when model or run is given.",
  }),
  loads: Type.Array(LoadInWindow, {
    description:
      "The loads that ran in the window, however they ended, newest first. That one ended before a build is no sign it caused it.",
  }),
  truncated: Type.Boolean({
    description:
      "True when there were more project runs than fit, so the counts and times cover only the ones listed.",
  }),
  attemptsTruncated: Type.Boolean({
    description:
      "True when there were more attempts than fit. The counts and times cover them all.",
  }),
  loadsTruncated: Type.Boolean({
    description: "True when some loads may be missing from loads.",
  }),
});
export type LineageBuilds = Static<typeof LineageBuilds>;
