// Schemas and types for end-to-end lineage across raw tables, staging, dbt models, cubes, and
// consumers. Browser code imports this module through @dipper/core/browser, so it stays Node-free.
import Type, { type Static } from "typebox";

export const LineageLayer = Type.Union([
  Type.Literal("raw"),
  Type.Literal("staging"),
  Type.Literal("intermediate"),
  Type.Literal("model"),
  Type.Literal("cube"),
  Type.Literal("consumer"),
]);
export type LineageLayer = Static<typeof LineageLayer>;

export const LineageConsumerKind = Type.Union([
  Type.Literal("app"),
  Type.Literal("routine"),
  Type.Literal("home"),
]);
export type LineageConsumerKind = Static<typeof LineageConsumerKind>;

export const LineageEdgeOrigin = Type.Union([
  Type.Literal("dagster"),
  Type.Literal("dbt"),
  Type.Literal("cube"),
  Type.Literal("consumer"),
]);
export type LineageEdgeOrigin = Static<typeof LineageEdgeOrigin>;

const LineageFreshnessStatus = Type.Union([
  Type.Literal("fresh"),
  Type.Literal("stale"),
  Type.Literal("failed"),
]);

const LineageResource = Type.Union([
  Type.Literal("seed"),
  Type.Literal("snapshot"),
  Type.Literal("view"),
]);

export const LineageDagsterMeta = Type.Object({
  key: Type.String({ description: "Dagster asset key, joined with /." }),
  job: Type.Optional(Type.String({ description: "Primary Dagster job that builds this asset." })),
  lastBuiltAt: Type.Optional(
    Type.String({ description: "Latest materialization time as an ISO instant." }),
  ),
  lastRunId: Type.Optional(Type.String({ description: "Run ID of the latest materialization." })),
  rowCount: Type.Optional(
    Type.Integer({
      description:
        "Rows the latest build reported. For a raw table, the rows that load wrote, not the table's size.",
    }),
  ),
});
export type LineageDagsterMeta = Static<typeof LineageDagsterMeta>;

export const LineageFreshness = Type.Object({
  status: LineageFreshnessStatus,
  at: Type.Optional(
    Type.String({ description: "Latest build or coverage time as an ISO instant." }),
  ),
  note: Type.Optional(Type.String({ description: "Plain-English reason for stale/failed state." })),
});
export type LineageFreshness = Static<typeof LineageFreshness>;

export const LineageRefresh = Type.Object(
  {
    rule: Type.Enum(["schedule", "automatic", "own_rule", "by_hand"], {
      description:
        "schedule: a load's own schedules start it. automatic: built after the loads it reads. own_rule: a model that waits for the loads or time client.yaml names. by_hand: nothing starts it.",
    }),
    on: Type.Boolean({ description: "Whether the rule starts it now. False while switched off." }),
    when: Type.Array(Type.String(), {
      description:
        "When a load's schedules run, in words, those that are on or else all of them. For own_rule, what makes the model due.",
    }),
  },
  { description: "What is set to refresh it, not what has. Unset when unknown." },
);
export type LineageRefresh = Static<typeof LineageRefresh>;

export const LineageNode = Type.Object({
  id: Type.String(),
  name: Type.String(),
  title: Type.String(),
  layer: LineageLayer,
  group: Type.String(),
  description: Type.Optional(Type.String()),
  href: Type.Optional(Type.String()),
  columnCount: Type.Optional(Type.Integer()),
  hasDraft: Type.Optional(Type.Boolean()),
  resource: Type.Optional(LineageResource),
  consumerKind: Type.Optional(LineageConsumerKind),
  load: Type.Optional(Type.String()),
  dagster: Type.Optional(LineageDagsterMeta),
  freshness: Type.Optional(LineageFreshness),
  refresh: Type.Optional(LineageRefresh),
  runsEvery: Type.Optional(
    Type.Number({
      description:
        "For a routine that is on: the shortest time between its runs, in minutes. How often it runs doesn't say how fresh its data must be.",
    }),
  ),
  affected: Type.Optional(
    Type.Literal(true, {
      description: "It is a stale or failed source, or data from one reaches it.",
    }),
  ),
});
export type LineageNode = Static<typeof LineageNode>;

export const LineageEdge = Type.Object({
  id: Type.String(),
  from: Type.String(),
  to: Type.String(),
  origin: LineageEdgeOrigin,
});
export type LineageEdge = Static<typeof LineageEdge>;

export const LineageGraph = Type.Object({
  nodes: Type.Array(LineageNode),
  edges: Type.Array(LineageEdge),
  dagsterConnected: Type.Boolean(),
  dagsterWarning: Type.Optional(Type.String()),
  stagingWarning: Type.Optional(
    Type.String({ description: "Why Dipper Connectors' staging tables couldn't be read." }),
  ),
});
export type LineageGraph = Static<typeof LineageGraph>;
