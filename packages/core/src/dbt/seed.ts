// What dbt.seed.draft takes (concept/data-stack.md#seeds): one of the client's dbt seeds, a small
// table someone hands Dipper as CSV to keep as given. It is the CSV, header row first, pasted or
// from a file attached in the chat, and a type, a description, and a pii decision for each of its
// columns.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { draftBody } from "../drafts/schemas.ts";
import { FILE_ID } from "../chat/attached-files.ts";
import { MODEL_NAME } from "../model/names.ts";
import { COLUMN_TYPE, ColumnName } from "./draft.ts";
import { PASTE_CAP, SEED_FILE_CAP } from "./seed-csv.ts";

/** A seed's name, which is its table's name, its files', and its draft's. */
export const SeedName = Type.String({
  pattern: MODEL_NAME,
  maxLength: 60,
  description: "The seed's name, which is its table's name, such as region_targets.",
});

const SeedColumn = Type.Object(
  {
    name: ColumnName,
    type: Type.String({
      pattern: COLUMN_TYPE,
      maxLength: 40,
      description:
        "The column's type in the warehouse, such as varchar, bigint, date, or decimal(12,2).",
    }),
    description: Type.String({ minLength: 1, description: "What the column holds." }),
    pii: Type.Boolean({
      description:
        "Whether the column holds personal data, such as a name or an email. Every column needs the decision.",
    }),
  },
  { additionalProperties: false },
);
export type SeedColumn = Static<typeof SeedColumn>;

const SeedDefinition = Type.Object(
  {
    seed: SeedName,
    description: Type.String({
      minLength: 1,
      maxLength: 1000,
      description: "What one row of the table is, such as one region's sales target for a month.",
    }),
    csv: Type.String({
      minLength: 1,
      maxLength: SEED_FILE_CAP,
      description: `The table as CSV text, header row first: at most ${PASTE_CAP.toLocaleString("en-US")} characters from an AI model, or ${SEED_FILE_CAP.toLocaleString("en-US")} bytes from the CLI, where --input-file reads it from a file. For a CSV file the person attached, give file instead. Changing a published seed replaces its whole table.`,
    }),
    file: Type.Optional(
      Type.String({
        pattern: FILE_ID,
        description: `The ID of a CSV file the person attached to a message in this conversation, as the attached-file note names it, in place of csv. The file holds up to ${SEED_FILE_CAP.toLocaleString("en-US")} bytes, and its rows never pass through you. Only the person who attached it may use it, in that conversation.`,
      }),
    ),
    columns: Type.Array(SeedColumn, {
      minItems: 1,
      maxItems: 300,
      description: "One for each name in the CSV's header row, in the same order.",
    }),
    key: Type.Optional(
      Type.Array(ColumnName, {
        minItems: 1,
        maxItems: 10,
        uniqueItems: true,
        description:
          "The columns that together name one row, if any do. dbt then tests that no two rows share them, and a preview of a change counts the rows it changes by them.",
      }),
    ),
  },
  { additionalProperties: false },
);
export const SeedDraft = Type.Object(
  {
    ...SeedDefinition.properties,
    rowEdit: Type.Optional(Type.Object({ base: Type.String(), keepYaml: Type.Boolean() })),
  },
  { additionalProperties: false },
);
export type SeedDraft = Static<typeof SeedDraft>;

/**
 * What dbt.seed.draft takes: the seed with its table as csv, pasted text, or as file, an attached
 * file's ID. A draft keeps the table's text either way, with the file's ID when it came from one.
 */
export const SeedDrafted = Type.Object(
  { ...SeedDefinition.properties, csv: Type.Optional(SeedDefinition.properties.csv) },
  { additionalProperties: false },
);

/** A draft as it is stored: the seed with who last changed it and when. */
export const SeedDraftBody = draftBody(SeedDraft);
export type SeedDraftBody = Static<typeof SeedDraftBody>;

export function isSeedDraft(value: unknown): value is SeedDraftBody {
  return Value.Check(SeedDraftBody, value);
}
