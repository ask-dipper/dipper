// What dbt.draft takes (concept/data-stack.md#changing-dbt-models): one of the client's own dbt
// models, new or changed, as its SQL and the YAML that describes it. One select with safe dbt
// Jinja: ref(), source(), this, config(), macros, is_incremental() blocks, and comments (sql.ts).
import Type, { type Static } from "typebox";
import { draftBody, Version } from "../drafts/schemas.ts";
import { LoadRun } from "../loads/runner.ts";
import { COLUMN_NAME, MODEL_NAME } from "../model/names.ts";
import { DbtEditDraft } from "./edit-draft.ts";

/** A model's name, which is its table's name and its draft's. */
export const ModelName = Type.String({
  pattern: MODEL_NAME,
  maxLength: 60,
  description: "The model's name, which is its table's name, such as fct_refunds.",
});

/** A seed's or a snapshot's column name: lowercase, as SQL takes it with no quotes. */
export const ColumnName = Type.String({ pattern: "^[a-z_][a-z0-9_]*$", maxLength: 60 });

/**
 * A model's column name as SQL takes it with no quotes, in any case, as cube.draft takes one: a
 * Snowflake project writes ORDER_ID. Kept as written.
 */
const MODEL_COLUMN = { pattern: COLUMN_NAME, maxLength: 60 };
const ModelColumnName = Type.String(MODEL_COLUMN);

/** A warehouse type's name in any case, such as bigint, VARCHAR, or NUMBER(38,2). */
export const COLUMN_TYPE = "^[A-Za-z][A-Za-z0-9_ (),]*$";

/** What an id identifies, which Dipper Connectors' check needs on a mart's id columns. */
const Identity = Type.Union(
  [
    Type.Object(
      {
        kind: Type.Literal("source"),
        source: ModelColumnName,
      },
      {
        additionalProperties: false,
        description:
          "An id a source gave, such as Shopify's order id: its source, which the column's name starts with, as in shopify_order_id.",
      },
    ),
    Type.Object(
      {
        kind: Type.Literal("analytical"),
        meaning: Type.String({ minLength: 1, maxLength: 300 }),
      },
      {
        additionalProperties: false,
        description: "An id the model makes or passes on: what it identifies, in words.",
      },
    ),
  ],
  { description: "What an id column identifies. A mart's id and *_id columns need it." },
);

/** How a timestamp or date column tells time, which Dipper Connectors' check needs on a mart's. */
const Temporal = Type.Union(
  [
    Type.Object(
      { kind: Type.Literal("instant") },
      { additionalProperties: false, description: "A timestamp: a moment, held in UTC." },
    ),
    Type.Object(
      {
        kind: Type.Literal("local_datetime"),
        timezone: Type.String({ minLength: 1, maxLength: 60 }),
      },
      {
        additionalProperties: false,
        description:
          "A local clock reading, not a UTC instant. Give its IANA zone, such as Europe/Paris, and use a timestamp without time zone.",
      },
    ),
    Type.Object(
      { kind: Type.Literal("source_date") },
      { additionalProperties: false, description: "A date the source gave as a date." },
    ),
    Type.Object(
      {
        kind: Type.Literal("derived_date"),
        instant: ModelColumnName,
        timezone: Type.String({ minLength: 1, maxLength: 60 }),
      },
      {
        additionalProperties: false,
        description:
          "A date worked out from a timestamp column of this model, in an IANA time zone such as America/Los_Angeles.",
      },
    ),
  ],
  { description: "How a timestamp or date column tells time. A mart's need it." },
);

const Column = Type.Object(
  {
    name: ModelColumnName,
    description: Type.String({ minLength: 1, description: "What the column holds." }),
    type: Type.String({
      pattern: COLUMN_TYPE,
      maxLength: 40,
      description: "The column's type in the warehouse, such as bigint, varchar, or timestamp.",
    }),
    pii: Type.Boolean({
      description:
        "Whether the column holds personal data, such as a name or an email. Every column needs the decision.",
    }),
    unique: Type.Optional(
      Type.Literal(true, { description: "Test that no two rows share a value." }),
    ),
    notNull: Type.Optional(Type.Literal(true, { description: "Test that no row is empty." })),
    acceptedValues: Type.Optional(
      Type.Array(Type.Union([Type.String({ maxLength: 200 }), Type.Number(), Type.Boolean()]), {
        minItems: 1,
        maxItems: 200,
        uniqueItems: true,
        description:
          "Test that every value is one of these, such as [paid, refunded, cancelled] for a status. Empty rows pass; add notNull to refuse them too.",
      }),
    ),
    identity: Type.Optional(Identity),
    temporal: Type.Optional(Temporal),
    weighting: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: 300,
        description:
          "For a weighted *_count only, explain how units are shared, such as a sale split between visits. Use an exact decimal with a positive scale. Ordinary counts need integers.",
      }),
    ),
    currency: Type.Optional(
      Type.String({
        ...MODEL_COLUMN,
        description:
          "For money, the text column of this model that holds its currency code. A mart's *_amount columns need it, and an exact decimal type.",
      }),
    ),
    references: Type.Optional(
      Type.Object(
        { model: Type.String({ pattern: MODEL_NAME }), column: ModelColumnName },
        {
          additionalProperties: false,
          description: "Test that each value is found in this column of another model.",
        },
      ),
    ),
  },
  { additionalProperties: false },
);
export type DbtColumn = Static<typeof Column>;

export const DbtDraft = Type.Object(
  {
    model: ModelName,
    folder: Type.Optional(
      Type.String({
        pattern: "^[a-z0-9_]+(/[a-z0-9_]+)*$",
        maxLength: 120,
        description:
          "For a new model, the folder in the project's models it goes in, such as marts/finance. Left out, it goes in marts. A staging model, stg_<source>__<table>, goes in staging/<source>, and an intermediate one, int_, in intermediate. A model the project has keeps its own files.",
      }),
    ),
    description: Type.String({ minLength: 1, description: "What one row of the model is." }),
    owner: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: 120,
        description:
          "Who answers for the model, such as a team or a person's name, written to its meta owner. Dipper Connectors' check needs an owner on every model; left out, the model takes the one dbt_project.yml sets for its folder, and where none is set Dipper Connectors' model checks refuse the draft.",
      }),
    ),
    grain: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: 300,
        description:
          "What one row is, written to its meta grain. Left out, the description is used.",
      }),
    ),
    key: Type.Optional(
      Type.Array(ModelColumnName, {
        minItems: 1,
        maxItems: 10,
        description:
          "The columns that together name one row. Each needs notNull, and a single one needs unique. A mart needs a key or noKeyReason.",
      }),
    ),
    noKeyReason: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: 300,
        description: "Why no columns name one row, for a model with no key.",
      }),
    ),
    sql: Type.String({
      minLength: 1,
      maxLength: 50_000,
      description:
        "The model's SQL: one select with safe dbt Jinja — {{ source('source', 'table') }}, {{ ref('model') }} or {{ ref('package', 'model') }}, {{ this }}, {{ config(...) }} without SQL hooks, nested macros, checked set values, bounded list and range loops, incremental and target conditions, and {# comments #}. Where Dipper Connectors builds the project, a cleaned table is a model, read with {{ ref('stg_<source>__<table>') }}. Written in the warehouse's SQL, which warehouse.get names. Write it for a person to read: lowercase keywords, each CTE and clause on its own line, one column per line in a long select list, and indented blocks.",
    }),
    columns: Type.Array(Column, {
      minItems: 1,
      maxItems: 300,
      description: "Every column the select returns, in its order.",
    }),
  },
  { additionalProperties: false },
);
export type DbtDraft = Static<typeof DbtDraft>;

/** A stored dbt model draft: either structured (dbt.draft) or file-based (dbt.edit). */
export const StoredDbtDraft = Type.Union([DbtDraft, DbtEditDraft]);
export type StoredDbtDraft = Static<typeof StoredDbtDraft>;

/** A draft as it is stored: the model with who last changed it and when. */
export const DbtDraftBody = draftBody(StoredDbtDraft);
export type DbtDraftBody = Static<typeof DbtDraftBody>;

/** A saved dbt model draft and its version, as draft.get returns it. */
export const KeptModelDraft = Type.Object({ ...DbtDraftBody.properties, version: Version });
export type KeptModelDraft = Static<typeof KeptModelDraft>;

/** What dbt.cleanup returns about the table drop it started. */
export const ModelCleanup = Type.Object({ model: Type.String(), drop: LoadRun });
export type ModelCleanup = Static<typeof ModelCleanup>;
