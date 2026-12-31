// The parts of a Dipper Connectors contract.json that contract.ts and contract-reports.ts compare with the
// names in Dipper's own code.
import Type, { type Static } from "typebox";
import { RESTART_LOCATION } from "../toolkit/connector-jobs.ts";

/** A job's settings, by the step that takes them. */
export const Settings = Type.Record(
  Type.String(),
  Type.Record(Type.String(), Type.Object({ required: Type.Boolean() })),
);
export type Settings = Static<typeof Settings>;
const NamedJob = Type.Object({ name: Type.String(), settings: Settings });

/** The labels a job reports under, on its output or on its failure. */
const Labels = Type.Array(Type.String());
/** The fields of each thing in a list a job reports, by the list's label. */
const Items = Type.Record(Type.String(), Labels);

/** The parts that publish the names Dipper uses itself. */
export const Published = Type.Object({
  // Older code servers reload in place. A new server opts in through its live metadata.
  code_location_reload: Type.Optional(
    Type.Object({
      key: Type.Literal(RESTART_LOCATION.key),
      value: Type.Literal(RESTART_LOCATION.value),
    }),
  ),
  coverage: Type.Object({
    schema: Type.String(),
    relation: Type.String(),
    columns: Type.Array(Type.Object({ name: Type.String() })),
  }),
  client_yaml: Type.Object({
    cadences: Type.Array(Type.String()),
    connectors: Type.Optional(Type.Record(Type.String(), Type.String())),
  }),
  startable_jobs: Type.Object({
    tag: Type.Record(Type.String(), Type.String()),
    role_tag: Type.String(),
    dataset_tag: Type.String(),
  }),
  schedule_tags: Type.Object({
    role: Type.String(),
    // Toolkits up to 8.2.0 list neither these roles nor what a check reports.
    role_values: Type.Optional(Type.Array(Type.String())),
    setting: Type.String(),
    cadences: Type.String(),
    time_setting: Type.String(),
    calendar: Type.String(),
  }),
  dbt_jobs: Type.Object({
    scope: Type.Optional(Type.Literal("analytics/dbt-scope")),
    metadata: Type.Optional(Type.Record(Type.String(), Type.Array(Type.String()))),
    // What a build says it did to each model. Toolkits up to 11.11.0 report none.
    model_results: Type.Optional(
      Type.Object({
        label: Type.String(),
        format: Type.Integer(),
        statuses: Type.Array(Type.String()),
        stored_kinds: Type.Array(Type.String()),
      }),
    ),
    // When a model is due, with example rules, and what a build says it did about each. Toolkits up
    // to 11.11.0 have no such rules.
    model_refresh: Type.Optional(
      Type.Object({
        setting: Type.String(),
        states: Type.Array(Type.String()),
        job_metadata: Type.String(),
        entry: Type.Record(Type.String(), Type.Unknown()),
        examples: Type.Array(Type.Object({ name: Type.String(), rule: Type.Unknown() })),
      }),
    ),
    jobs: Type.Record(Type.String(), Settings),
  }),
  drop_jobs: Type.Object({
    jobs: Type.Record(
      Type.String(),
      Type.Object({
        settings: Settings,
        metadata: Type.Optional(Labels),
        failure_metadata: Type.Optional(Labels),
      }),
    ),
  }),
  // Toolkits up to 9.0.0 have none. contract-reports.ts checks what it reports.
  history_adoption: Type.Optional(
    Type.Object({
      name: Type.String(),
      settings: Settings,
      metadata: Labels,
      metadata_by_table: Labels,
    }),
  ),
  raw_look: NamedJob,
  // Each job a source offers beside its loads. Toolkits up to 8.2.0 publish the one there was, the
  // lookup of a spreadsheet's tabs, under a key of its own.
  source_jobs: Type.Optional(
    Type.Record(Type.String(), Type.Object({ settings: Settings, items: Type.Optional(Items) })),
  ),
  google_sheets_tabs: Type.Optional(NamedJob),
  client_pipes: Type.Object({
    check_job: Type.Intersect([
      NamedJob,
      Type.Object({ dataset: Type.String(), metadata: Labels, items: Type.Optional(Items) }),
    ]),
    load_job: Type.Object({ name: Type.String() }),
  }),
});
export type Published = Static<typeof Published>;
