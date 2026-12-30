// Runs a notebook's steps (concept/notebooks.md#running-steps), as the person, and keeps what each
// returned. A step reads the rows the steps above it returned, not their queries again, so what it
// was worked out from is what the page shows.
import {
  isDerived,
  comparesItself,
  datasetsRead,
  type DatasetResult,
  type WarehouseDataset,
} from "@dipper/contracts";
import type { Ran } from "../derived-run.ts";
import { derivedRunner, runCube } from "../run.ts";
import { findDataset } from "../run-find.ts";
import type { Context } from "../../command.ts";
import { ROW_LIMIT } from "../../cube/schema.ts";
import { CommandError } from "../../errors.ts";
import { requireCubeDrafts } from "../../model/cube-draft.ts";
import { queryWarehouse } from "../../warehouse/query.ts";
import { keepResult, keptRows, runsOf, type Analysis } from "./kept.ts";
import { warehouseTable } from "./warehouse-table.ts";

/**
 * The steps to run, in order: every one, or this one after those it reads that changed. A draft
 * works on the person's own rows, so a step above that has only the published ones runs too.
 */
async function toRun(
  context: Context,
  analysis: Analysis,
  step: string | undefined,
): Promise<string[]> {
  const datasets = analysis.app.datasets ?? {};
  const names = Object.keys(datasets);
  if (step === undefined) {
    return names;
  }
  findDataset(analysis.app, step);
  const { changed, scope } = await runsOf(context, analysis, [step]);
  const stale = (name: string): boolean =>
    changed(name) || (analysis.draft === true && scope(name) === "live");
  return [...datasetsRead(datasets, step).filter(stale), step];
}

async function runWarehouse(
  context: Context,
  { sql, how }: WarehouseDataset,
): Promise<DatasetResult> {
  requireCubeDrafts(context, "Querying the warehouse");
  // The steps below work on these rows, so text cut short would give them wrong joins and counts.
  const { rows, truncated } = await queryWarehouse(context, sql, { most: ROW_LIMIT, whole: true });
  const table = warehouseTable(rows);
  return {
    columns: table.columns,
    current: { dates: null, rows: table.rows, truncated },
    comparison: null,
    note: null,
    ungoverned: { ...(how === undefined ? {} : { how: [how] }), warnings: [] },
  };
}

/** Runs one step, given how to read the rows of those above it. */
function stepRunner(context: Context, analysis: Analysis) {
  const request = { ...analysis, inputs: {} };
  const derived = derivedRunner(context, request);
  return async (name: string, above: (name: string) => Promise<Ran>): Promise<DatasetResult> => {
    const dataset = findDataset(analysis.app, name);
    if (dataset.source === "warehouse") {
      return runWarehouse(context, dataset);
    }
    const ran = isDerived(dataset)
      ? await derived(name, dataset, above)
      : await runCube(
          context,
          { ...request, dataset: name },
          dataset,
          "page",
          comparesItself(dataset),
        );
    return ran.result;
  };
}

/** Why a step stopped, naming it, since a run of one step may run others first. */
function named(name: string, error: unknown): unknown {
  return error instanceof CommandError
    ? new CommandError(error.code, `Step ${name}: ${error.message}`)
    : error;
}

/**
 * Runs the notebook's steps in order, or one step after the changed ones it reads. Returns those it
 * ran. The first that fails stops the run, and those before it keep what they returned.
 */
export async function runAnalysis(
  context: Context,
  analysis: Analysis,
  step?: string,
): Promise<string[]> {
  const names = await toRun(context, analysis, step);
  const run = stepRunner(context, analysis);
  const returned = new Map<string, DatasetResult>();
  const above = async (name: string): Promise<Ran> => {
    const result = returned.get(name) ?? (await keptRows(context, analysis, name));
    if (result === undefined) {
      throw new CommandError("conflict", `Step ${name} has no rows yet. Run it first.`);
    }
    return { result };
  };
  for (const name of names) {
    const at = context.now().toISOString();
    try {
      const result = await run(name, above);
      await keepResult(context, analysis, { name, at, result });
      returned.set(name, result);
    } catch (error) {
      throw named(name, error);
    }
  }
  return names;
}
