// Adding a table to, and taking one out of, a source that is on
// (concept/connectors.md#the-tables-of-a-connection): one of a BigQuery or Snowflake connection's
// tables, or one of a Google Sheets connection's tabs. Dipper changes the block's tables in
// client.yaml as the person and has Dagster read it again. If Dagster can't, Dipper puts
// client.yaml back as it was. A table's rows stay in the warehouse until source.table.data.remove
// (commands/source-table.ts). Nothing here names a source.
import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { isMap, isSeq, parseDocument } from "yaml";
import type { Context } from "../command.ts";
import { snapshotReasons } from "../dbt/snapshot-files.ts";
import { CommandError } from "../errors.ts";
import { changeLoadConfiguration } from "../loads/configuration.ts";
import { readClientYaml } from "../loads/current.ts";
import { reloadAll } from "../loads/reload.ts";
import type { Load, LoadRunner } from "../loads/runner.ts";
import { projectFiles } from "../marts/dbt.ts";
import { readsOf } from "../marts/feeds.ts";
import { declaredNameOf, sourceFile } from "../pipes/dbt-source.ts";
import { ifMissing } from "../repo/files.ts";
import { checkBlock, hasSource } from "./client-yaml.ts";
import { presetNamed, readLibrary } from "./library.ts";
import { hasPerTableLoads, loadNameForTable, placementOf, type Placement } from "./placement.ts";
import { ownsLoad, unchanged } from "./load-owner.ts";
import { readRawTables } from "../warehouse/tables.ts";
import { sourcesOf } from "./setup.ts";
import { mustBeAnOption } from "./look-up.ts";
import { LOOKUPS } from "./table-lookup.ts";
import {
  listedTables,
  mustListTables,
  rawTablesOf,
  tableSettings,
  tableText,
  withoutTable,
  withTable,
} from "./tables.ts";
import { blockIn, runsOf } from "./turn-off.ts";

/** Which table: the source, its connection where it has them, and the table's name. */
export interface TablePlace {
  readonly source: string;
  readonly connection?: string | undefined;
  readonly table: string;
}

/** A source, or one of its connections, that lists its tables in the client's Pipelines. */
export async function tablesPlacement(
  context: Context,
  { source, connection }: Omit<TablePlace, "table">,
): Promise<Placement> {
  const presets = await readLibrary(sourcesOf(context));
  const placement = placementOf(presetNamed(presets, source), connection);
  mustListTables(placement);
  return placement;
}

/** A source that is on: where it is in client.yaml, and its load's name. */
export interface OnSource {
  readonly placement: Placement;
  /** Its load, such as google_sheets_catalog_load. */
  readonly load: string;
  /** client.yaml as it stands. */
  readonly text: string;
}

/** The source as client.yaml turns it on, or a refusal that says how to turn it on. */
export async function onSource(
  context: Context,
  place: Omit<TablePlace, "table">,
): Promise<OnSource> {
  const placement = await tablesPlacement(context, place);
  const text = await readClientYaml(context);
  if (text === undefined || !hasSource(text, placement.path)) {
    throw new CommandError(
      "not_found",
      `${placement.label} isn't on: client.yaml has no ${placement.path.join(".")}. source.add turns it on with its first tables, once its key is set.`,
    );
  }
  const [load] = placement.loads;
  if (load === undefined) {
    throw new CommandError("upstream", `Pipelines' contract names no load for ${placement.label}.`);
  }
  return { placement, load, text };
}

const find = (loads: readonly Load[], load: string): Load | undefined =>
  loads.find(({ name }) => name === load);

/** Has every code location read client.yaml again, and gives the load as Dagster lists it after. */
async function reloaded(
  runner: LoadRunner,
  name: string,
  signal: AbortSignal | undefined,
): Promise<{ result: Load } | { reason: string }> {
  const outcome = await reloadAll(runner, (now) => find(now, name) !== undefined, signal);
  if (!outcome.ok) {
    return { reason: outcome.reason };
  }
  const load = find(await runner.list(signal), name);
  return load === undefined
    ? { reason: `Dagster reloaded but no longer lists ${name}.` }
    : { result: load };
}

/**
 * The dataset the connection's loads write. Prefer metadata from any owned load, and refuse
 * conflicting metadata before a table guard can read the wrong dataset.
 */
async function datasetOf(context: Context, { load, placement, text }: OnSource): Promise<string> {
  const loads = context.loads === undefined ? [] : await context.loads.list(context.signal);
  const owns = ownsLoad(placement, text);
  const datasets = [
    ...new Set(
      loads.flatMap(({ name, dataset }) => (owns(name) && dataset !== undefined ? [dataset] : [])),
    ),
  ];
  if (datasets.length > 1) {
    throw new CommandError(
      "conflict",
      `Dagster lists more than one dataset for ${placement.label}: ${datasets.toSorted().join(", ")}. Resolve which dataset its loads own before changing its tables.`,
    );
  }
  const [dataset] = datasets;
  if (dataset !== undefined) {
    return dataset;
  }
  if (placement.connection === undefined) {
    throw new CommandError(
      "not_set_up",
      `Dagster doesn't say which dataset ${load} writes, so Dipper can't check what holds or reads ${placement.label}'s tables. Set DIPPER_DAGSTER_URL, or upgrade Pipelines where its loads carry no dataset.`,
    );
  }
  return `raw_${placement.connection}`;
}

/** Refuses a table the block lists, or whose rows its dataset holds from an earlier listing. */
async function mustBeNewTable(context: Context, on: OnSource, table: string): Promise<void> {
  const { placement, text } = on;
  if (listedTables(text, placement)?.includes(table) === true) {
    throw new CommandError(
      "conflict",
      `client.yaml lists ${table} under ${placement.label} already.`,
    );
  }
  const dataset = await datasetOf(context, on);
  if (context.cubeDrafts === undefined) {
    throw new CommandError(
      "not_set_up",
      "Checking the table is new needs a folder Cube reads drafts from. Set DIPPER_DATA_DIR and have Cube mount its cube-drafts folder.",
    );
  }
  const held = await readRawTables(context, dataset);
  if (held.some(({ name }) => name.toLowerCase() === table.toLowerCase())) {
    throw new CommandError(
      "conflict",
      `${dataset} holds a table named ${table} already, from an earlier listing. Delete it first with source.table.data.remove, so new rows don't mix with its rows, or where the source lets you name the table, choose a new name.`,
    );
  }
}

/** What a change to a block's tables returns, besides the table. */
interface Changed {
  readonly source: string;
  readonly connection?: string;
  readonly table: string;
  readonly load?: Load;
  readonly next: string;
}

const named = ({ preset, connection }: Placement, table: string) => ({
  source: preset.source,
  ...(connection === undefined ? {} : { connection }),
  table,
});

/** What source.table.add returns. */
export interface AddedTable extends Changed {
  readonly wrote: string;
}

const afterAdd = (load: string, table: string, perTable: boolean): string =>
  `load.start runs ${load}, which loads ${perTable ? "this tab" : "every table it lists"}. Where Pipelines cleans none of them, source.declare declares ${table} after its first load, with its pii decisions, so a dbt model can read it without re-declaring existing tables.`;

/** Adds the table to the block's tables and has Dagster read it. */
export async function addTable(
  context: Context,
  place: TablePlace,
  settings: Readonly<Record<string, unknown>> | null,
): Promise<AddedTable> {
  const { table } = place;
  const on = await onSource(context, place);
  const { placement } = on;
  const perTable = hasPerTableLoads(placement);
  const targetLoad = loadNameForTable(placement, table) ?? on.load;
  const added = withTable(on.text, placement, { table, settings });
  ownsLoad(placement, added);
  await mustBeNewTable(context, on, table);
  checkBlock(placement, blockIn(added, placement.path));
  await mustBeAnOption(context, LOOKUPS[placement.preset.source], {
    connection: placement.connection ?? "",
    settings: settings ?? {},
  });
  const load = await changeLoadConfiguration(
    context,
    (before) => {
      unchanged(before, on.text);
      const text = added;
      checkBlock(placement, blockIn(text, placement.path));
      return {
        text,
        message: `Add the table ${table} to ${placement.label}`,
        result: {
          undo: (now) => withoutTable(now, placement, table),
          message: `Take the table ${table} back out of ${placement.label}: Dagster couldn't load it`,
          reload: async (runner) =>
            reloadAll(
              runner,
              (now) =>
                perTable
                  ? find(now, targetLoad) === undefined
                  : find(now, targetLoad) !== undefined,
              context.signal,
            ),
          restored: "Dipper took the table back out of client.yaml.",
        },
      };
    },
    async (runner) => reloaded(runner, targetLoad, context.signal),
    `Dagster couldn't load the table ${table}`,
  );
  const base = { ...named(placement, table), wrote: tableText(table, settings) };
  const next = afterAdd(targetLoad, table, perTable);
  return load === undefined
    ? {
        ...base,
        next: `Dagster isn't set up here, so it reads the change when it next starts. ${next}`,
      }
    : { ...base, load, next };
}

/** The client's dbt models that read the raw table with source(), by name. */
async function modelsReading(repoDir: string, read: string): Promise<string[]> {
  const { files } = await projectFiles(repoDir);
  const found = await Promise.all(
    files
      .filter((file) => file.endsWith(".sql"))
      .map(async (file) => {
        const { sources } = readsOf(await readFile(join(repoDir, file), "utf8"));
        return sources.some((each) => each.toLowerCase() === read) ? [basename(file, ".sql")] : [];
      }),
  );
  return found.flat();
}

/** What still needs the raw tables, each as a sentence, or nothing. */
async function needs(
  context: Context,
  load: string,
  { source, raw }: { readonly source: string; readonly raw: readonly string[] },
): Promise<string[]> {
  const [models, snapshots, runs] = await Promise.all([
    Promise.all(
      raw.map(async (each) => modelsReading(context.repoDir, `${source}.${each}`.toLowerCase())),
    ),
    snapshotReasons(
      context.repoDir,
      raw.map((table) => ({ source, table })),
    ),
    runsOf(context, (job) => job === load),
  ]);
  const reading = models.flat().toSorted();
  return [
    ...(reading.length === 0
      ? []
      : [
          `These dbt models read it with source(), and dbt refuses a model whose source table is gone: ${reading.join(", ")}. dbt.remove takes each out first, after anything that reads it.`,
        ]),
    ...snapshots,
    ...(runs.length === 0
      ? []
      : [
          `Runs of its load are queued or running: ${runs.join(", ")}. run.cancel stops them, or they end by themselves.`,
        ]),
  ];
}

/** The sources file without the raw tables, or undefined once it declares no table at all. */
function withoutDeclared(text: string, raw: readonly string[]): string | undefined {
  const gone = new Set(raw.map((each) => each.toLowerCase()));
  const doc = parseDocument(text);
  const sources: unknown = doc.get("sources", true);
  let left = 0;
  for (const source of isSeq(sources) ? sources.items : []) {
    const tables: unknown = isMap(source) ? source.get("tables", true) : undefined;
    if (isSeq(tables)) {
      tables.items = tables.items.filter(
        (each) => !(isMap(each) && gone.has(String(each.get("name")).toLowerCase())),
      );
      left += tables.items.length;
    }
  }
  return left === 0 ? undefined : doc.toString({ lineWidth: 100 });
}

/** The dbt source file source.declare wrote for the load's tables, where it declares one of them. */
async function declaredWith(context: Context, source: string, raw: readonly string[]) {
  const file = await sourceFile(context.repoDir, source);
  const text =
    file === undefined
      ? undefined
      : await readFile(join(context.repoDir, file), "utf8").catch(ifMissing(undefined));
  if (file === undefined || text === undefined) {
    return undefined;
  }
  const after = withoutDeclared(text, raw);
  return after === text ? undefined : { file, text, after };
}

/** What source.table.remove returns. */
export interface RemovedTable extends Changed {
  readonly removed: string;
  /** The dbt source file the same commit took the table out of. */
  readonly declared?: string;
}

/** The table's settings, refused when the block doesn't list it or it is the only one. */
function leaving({ text, placement }: OnSource, table: string): { settings: unknown } {
  const tables = listedTables(text, placement) ?? [];
  const entry = tableSettings(text, placement, table);
  if (entry === undefined) {
    throw new CommandError(
      "not_found",
      `client.yaml lists no table ${table} under ${placement.label}. It lists ${tables.join(", ")}.`,
    );
  }
  if (tables.length === 1) {
    const which =
      placement.connection === undefined ? "" : ` with the connection ${placement.connection}`;
    throw new CommandError(
      "conflict",
      `${table} is the only table ${placement.label} loads, and it needs one. source.remove${which} turns it off instead.`,
    );
  }
  return entry;
}

/** Takes the table out of the block's tables and out of the declared dbt source. */
export async function removeTable(context: Context, place: TablePlace): Promise<RemovedTable> {
  const { table } = place;
  const on = await onSource(context, place);
  const { placement } = on;
  const perTable = hasPerTableLoads(placement);
  const targetLoad = loadNameForTable(placement, table) ?? on.load;
  const owns = ownsLoad(placement, on.text);
  const { settings } = leaving(on, table);
  const source = declaredNameOf(await datasetOf(context, on));
  const raw = rawTablesOf(table, listedTables(on.text, placement) ?? []);
  const reasons = await needs(context, targetLoad, { source, raw });
  if (reasons.length > 0) {
    throw new CommandError("conflict", `The table ${table} stays. ${reasons.join(" ")}`);
  }
  const declared = await declaredWith(context, source, raw);
  const settledAfter = (now: readonly Load[]) =>
    perTable ? find(now, targetLoad) === undefined : find(now, targetLoad) !== undefined;
  const settledUndo = (now: readonly Load[]) => find(now, targetLoad) !== undefined;
  const load = await changeLoadConfiguration(
    context,
    (before) => ({
      text: withoutTable(unchanged(before, on.text), placement, table),
      message: `Remove the table ${table} from ${placement.label}`,
      ...(declared === undefined ? {} : { also: [{ file: declared.file, text: declared.after }] }),
      result: {
        undo: (now) => withTable(now, placement, { table, settings }),
        message: `Put the table ${table} back in ${placement.label}: Dagster couldn't load the client without it`,
        reload: async (runner) => reloadAll(runner, settledUndo, context.signal),
        restored: "Dipper put the table back in client.yaml.",
        ...(declared === undefined ? {} : { also: [{ file: declared.file, text: declared.text }] }),
      },
    }),
    async (runner) => {
      if (!perTable) {
        return reloaded(runner, targetLoad, context.signal);
      }
      const outcome = await reloadAll(runner, settledAfter, context.signal);
      return outcome.ok
        ? {
            result: (await runner.list(context.signal)).find((each) => owns(each.name)),
          }
        : { reason: outcome.reason };
    },
    `Dagster couldn't load the client without the table ${table}`,
  );
  const stays = `Its rows stay in the warehouse, and no load changes them again, until source.table.data.remove deletes them. Until then the table can't be listed again.`;
  const base = {
    ...named(placement, table),
    removed: tableText(table, settings),
    ...(declared === undefined ? {} : { declared: declared.file }),
  };
  return load === undefined
    ? {
        ...base,
        next: `Dagster isn't set up here, so it stops loading the table when it next starts. ${stays}`,
      }
    : { ...base, load, next: `${targetLoad} no longer loads the table. ${stays}` };
}
