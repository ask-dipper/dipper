// What dbt.edit takes and stores (concept/data-stack.md#changing-dbt-models): exact-match
// replacements on an existing model's SQL and YAML files (or an open dbt draft), stored under the
// unified 'dbt' draft kind. Kept free of Node built-ins so browser code can import KeptModelDraft.
import Type, { type Static } from "typebox";
import { Replacement } from "../drafts/replacement.ts";
import { ReadVersion, Version } from "../drafts/schemas.ts";
import { MODEL_NAME } from "../model/names.ts";

/** These drafts travel together, without adding a dependency to the SQL. */
export const IncludedDrafts = Type.Optional(
  Type.Array(
    Type.Object(
      {
        model: Type.String({ pattern: MODEL_NAME, maxLength: 60 }),
        version: Version,
      },
      { additionalProperties: false },
    ),
    {
      maxItems: 49,
      description:
        "Other open dbt model drafts to check, preview and publish together, at the versions you read. Omit to keep the group. Pass [] to remove it.",
    },
  ),
);

/** What dbt.edit takes for a model: its name and exact-match replacements for its SQL and/or YAML files. */
export const DbtEdit = Type.Object(
  {
    kind: Type.Literal("dbt"),
    name: Type.String({
      pattern: MODEL_NAME,
      maxLength: 60,
      description: "The model's name, which is its table's name, such as fct_orders.",
    }),
    sql: Type.Optional(
      Type.Array(Replacement, {
        minItems: 1,
        maxItems: 50,
        description: "Exact-match replacements to apply to the model's SQL file, in order.",
      }),
    ),
    yaml: Type.Optional(
      Type.Array(Replacement, {
        minItems: 1,
        maxItems: 50,
        description: "Exact-match replacements to apply to the model's YAML file, in order.",
      }),
    ),
    version: ReadVersion,
    include: IncludedDrafts,
  },
  { additionalProperties: false },
);
export type DbtEdit = Static<typeof DbtEdit>;

/** A file-based dbt model draft: the full SQL and YAML texts and hashes of their published bases. */
export const DbtEditDraft = Type.Object(
  {
    edit: Type.Literal(true),
    include: IncludedDrafts,
    model: Type.String(),
    description: Type.String({
      description: "The model's description from its YAML entry, or its name when none is set.",
    }),
    sqlFile: Type.String({ description: "The model's SQL file in the client repo." }),
    sql: Type.String({ description: "The SQL file's whole text as the draft has it." }),
    sqlBase: Type.Optional(
      Type.String({ description: "A hash of the published SQL file the draft started from." }),
    ),
    yamlFile: Type.Optional(
      Type.String({ description: "The model's YAML file in the client repo, where it has one." }),
    ),
    yaml: Type.Optional(
      Type.String({ description: "The YAML file's whole text as the draft has it." }),
    ),
    yamlBase: Type.Optional(
      Type.String({ description: "A hash of the published YAML file the draft started from." }),
    ),
  },
  { additionalProperties: false },
);
export type DbtEditDraft = Static<typeof DbtEditDraft>;

/** True when a stored dbt model draft is file-based (saved by dbt.edit). */
export function isDbtEditDraft(draft: {
  readonly model: string;
  readonly edit?: true;
}): draft is DbtEditDraft {
  return draft.edit === true;
}
