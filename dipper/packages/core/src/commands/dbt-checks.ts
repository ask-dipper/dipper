// dbt.check.list and dbt.check.refresh: the tables dbt drafts' checks left in the warehouse, and
// how long each stays (concept/data-stack.md#changing-dbt-models).
import Type from "typebox";
import { defineCommand, type Context } from "../command.ts";
import { required } from "../errors.ts";
import { CheckTables, type CheckTablesJob } from "../loads/check-tables.ts";
import { actor } from "../loads/guard.ts";
import { LoadRun } from "../loads/run.ts";
import { withWaiting } from "../loads/waiting.ts";
import { NOTHING } from "../strict.ts";
import { FOR_AUTHORS, ONLY } from "./roles.ts";

const jobOf = (context: Context): CheckTablesJob =>
  required(
    context.checkTables,
    "Reading the checks' tables needs Dipper Connectors' Dagster. Set DIPPER_DAGSTER_URL.",
  );

export const dbtCheckList = defineCommand({
  name: "dbt.check.list",
  description: `Lists the tables dbt drafts' checks left in the warehouse: each check's state, how and when it ended, how long its tables stay, and what they take. ${ONLY} It reads the latest report of Dipper Connectors' dbt_check_sweep, which looks every six hours, and asOf says when. It changes nothing.`,
  guidance:
    "Use for what checks take in the warehouse, or why a check's tables are still there or gone. For how one check went, use draft.check.get. To keep one longer use draft.check.keep, and to delete one discard its draft. Say how old the report is when it matters, and offer dbt.check.refresh.",
  input: NOTHING,
  output: CheckTables,
  effects: "read",
  ...FOR_AUTHORS,
  run: async (_input, context) => ({ result: await jobOf(context).latest(context.signal) }),
});

export const dbtCheckRefresh = defineCommand({
  name: "dbt.check.refresh",
  description: `Looks again at the tables dbt drafts' checks left in the warehouse, and returns the run. ${ONLY} It starts Dipper Connectors' dbt_check_sweep so that it only reports: it deletes nothing, whatever the settings say. run.wait waits for it, and dbt.check.list then shows what it found.`,
  input: NOTHING,
  output: Type.Object({ run: LoadRun }),
  effects: "write",
  starts: "run",
  unasked: true,
  ...FOR_AUTHORS,
  run: async (_input, context) => {
    const run = await jobOf(context).refresh(actor(context), context.signal);
    return { result: { run: await withWaiting(context, run) } };
  },
});
