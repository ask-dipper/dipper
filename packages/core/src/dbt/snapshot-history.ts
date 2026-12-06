// What removing a dbt snapshot deletes, in Dipper's own words, for the question the chat asks
// first (concept/data-stack.md#snapshots): when its history starts and how many rows it holds,
// read from the warehouse through Cube. Its table is named as a new cube's would be, from where
// the model's other cubes put the schema (cubes/table.ts), in the snapshot's own schema.
import Type from "typebox";
import { Value } from "typebox/value";
import type { Context } from "../command.ts";
import { tablesOf } from "../model/reads.ts";
import { tableOf } from "../cubes/table.ts";
import { SNAPSHOT_SCHEMA } from "./snapshot-files.ts";
import { CommandError } from "../errors.ts";
import { readMarts, readSchemas } from "../marts/dbt.ts";
import { readModel } from "../model/model.ts";
import { queryWarehouse } from "../warehouse/query.ts";
import { checkSelect } from "../warehouse/select.ts";

const Read = Type.Object({ since: Type.Union([Type.String(), Type.Null()]), rows: Type.Number() });

/** The snapshot's table as Cube reads it, such as lake.acme_snapshots.dim_products_history. */
async function tableIn(repoDir: string, name: string): Promise<string> {
  const [model, marts, schemas] = await Promise.all([
    readModel(repoDir),
    readMarts(repoDir),
    readSchemas(repoDir),
  ]);
  const known = {
    tables: model.flatMap(({ cube }) => tablesOf(cube)),
    marts: [...marts, { name }],
    schemas: new Map([...schemas, [name, SNAPSHOT_SCHEMA]]),
  };
  return tableOf(known, { mart: name });
}

/** When the history starts and how many rows it holds. Throws CommandError when it can't be read. */
async function historyOf(context: Context, name: string) {
  const table = await tableIn(context.repoDir, name);
  const select = await checkSelect(
    `select cast(cast(min(dbt_valid_from) as date) as varchar) as since, count(*) as rows from ${table}`,
  );
  const [row] = (await queryWarehouse(context, select)).rows;
  if (!Value.Check(Read, row)) {
    throw new CommandError("upstream", "The warehouse sent no count.");
  }
  return row;
}

/** What removing the snapshot deletes, for the question the person answers before it goes. */
export async function snapshotRemoveSummary(context: Context, name: string): Promise<string> {
  try {
    const { since, rows } = await historyOf(context, name);
    const held =
      rows === 0 || since === null
        ? "It holds no rows yet."
        : `It holds ${rows.toLocaleString("en-US")} rows, recorded since ${since}.`;
    return `Removing ${name} deletes its history, which exists nowhere else. ${held}`;
  } catch (error) {
    if (error instanceof CommandError) {
      return `Dipper couldn't read ${name}'s history or count its rows. Its history exists nowhere else, so removing it deletes it for good.`;
    }
    throw error;
  }
}
