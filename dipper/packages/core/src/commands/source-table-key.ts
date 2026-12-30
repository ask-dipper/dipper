// source.table.key.check: whether a table's merge key names one row, asked before the table's first
// load. A key that is too narrow merges separate rows into one, and the load still succeeds. What the
// check counted is in its run's report, which run.get reads as it does any run's.
import Type from "typebox";
import { Value } from "typebox/value";
import { checkBlock } from "../toolkit/client-yaml.ts";
import { defineCommand } from "../command.ts";
import { CommandError, required } from "../errors.ts";
import { actor } from "../loads/guard.ts";
import { Day } from "../dates/calendar.ts";
import { LoadRun } from "../loads/runner.ts";
import { withWaiting } from "../loads/waiting.ts";
import { KEY_CHECKS, keyCheckSettings } from "../sources/key-check.ts";
import { Connection } from "../sources/schemas.ts";
import { onSource } from "../sources/table-change.ts";
import { FOR_DEVELOPERS } from "./roles.ts";
import { said } from "../failure-words.ts";

const COLUMN = "^[A-Za-z_][A-Za-z0-9_]*$";

const NEXT =
  "Once the run succeeds, its report has the counts. input_rows is how many rows the days hold: with 0, the check says nothing about the key. null_key_rows must be 0. excess_rows is how many rows a merge on the key would not keep, and colliding_groups how many keys more than one row holds. An excess row may be an exact copy, which a merge is right to drop, so look at those rows at the source before choosing. Counts of 0 prove nothing about other days.";

export const sourceTableKeyCheck = defineCommand({
  name: "source.table.key.check",
  description:
    "Checks whether the columns meant as a table's primary_key name one row, for developers, before the table's first load merges on them. It starts Dipper Connectors' key check for the source, such as BigQuery's or Snowflake's, which reads the table's rows between two days at the source and reports only counts: rows, rows with an empty key column, and rows that share a key. It never reports a value, and loads and changes nothing. BigQuery or Snowflake bills the read. The connection must be on, but needn't list the table yet. Refused for a source Dipper Connectors has no key check for. run.wait waits for the run, and run.get reads what it reported.",
  guidance:
    "Offer it before source.table.add for a table with a window_column, which merges rows on its primary_key: too narrow a key merges separate rows into one and the load still succeeds. For a connection's first tables, run it after source.add and before load.start. First ask what one row of the table represents, which columns name it, and which days to read. Suggest a few days that span more than one load's window, and say the source bills the read. When the run ends, explain the counts in plain words, as next says. If rows share a key, ask the person to look at them at the source, then add the column that tells them apart, or load the table whole, without a window_column. A listed snapshot's row_filter applies automatically; never use those counts for a wider selection. An unlisted table is unfiltered. Never choose a key from the counts alone, and never call a key proven: other days can still repeat it.",
  input: Type.Object(
    {
      source: Type.String({ description: "The source's name, as source.list gives it." }),
      connection: Connection,
      table: Type.String({
        description: "The table's name at the source, lowercase, such as shipments.",
        pattern: "^[a-z_][a-z0-9_]*$",
      }),
      primary_key: Type.Array(Type.String({ pattern: COLUMN }), {
        minItems: 1,
        uniqueItems: true,
        description:
          "The columns that should name one row together, such as order_id, line_id and shipment_id.",
      }),
      window_column: Type.String({
        pattern: COLUMN,
        description: "The date or timestamp column that picks the rows, as the load will use it.",
      }),
      from: { ...Day, description: "The first day to read, in the client's reporting time zone." },
      to: { ...Day, description: "The last day to read, itself included." },
    },
    { additionalProperties: false },
  ),
  output: Type.Object({
    source: Type.String(),
    connection: Connection,
    table: Type.String(),
    run: LoadRun,
    next: Type.String({ description: "How to read what the run reports, in words." }),
  }),
  effects: "write",
  starts: "run",
  ...FOR_DEVELOPERS,
  run: async ({ source, ...asked }, context) => {
    const { connection, table, from, to } = asked;
    if (from > to) {
      throw new CommandError("invalid_input", `from, ${from}, is after to, ${to}.`);
    }
    const job = KEY_CHECKS[source];
    if (job === undefined) {
      throw new CommandError(
        "not_found",
        `Dipper Connectors has no key check for ${source}. It has one for ${Object.keys(KEY_CHECKS).join(" and ")}.`,
      );
    }
    const { tables, placement, blocks } = await onSource(context, { source, connection });
    const filtered = Value.Check(
      Type.Object({ row_filter: Type.Unknown() }),
      tables.settings(table),
    );
    if (filtered) {
      checkBlock(placement, blocks.value(placement.path));
    }
    const next = filtered
      ? `Only rows matching the configured row_filter count. These counts cannot validate an unfiltered merge. ${NEXT}`
      : NEXT;
    const port = required(context.lookups, said("noKeyCheck"));
    const started = await port.start(job, keyCheckSettings(asked), actor(context), context.signal);
    const run = await withWaiting(context, started);
    return { result: { source, connection, table, run, next } };
  },
});
