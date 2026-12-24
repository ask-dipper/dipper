// Reads Dagster assets and startable loads (when Dagster is configured and reachable) to enrich
// Dipper lineage with raw -> staging/model edges, build times, row counts, and load health.
import Type from "typebox";
import { Value } from "typebox/value";
import type { Context } from "../command.ts";
import type { DagsterAsset } from "../dagster/reads.ts";
import { CommandError } from "../errors.ts";
import { isScheduled, type Load } from "../loads/runner.ts";
import { loadsShown } from "../loads/shown.ts";
import type { LineageDagsterMeta, LineageFreshness, LineageLayer, LineageNode } from "./schema.ts";
import { parsedJson } from "../json.ts";

const STALE_AFTER_MS = 24 * 60 * 60 * 1000;
const StringArray = Type.Array(Type.String());

export interface DagsterSnapshot {
  readonly connected: boolean;
  readonly warning?: string;
  readonly assets: readonly DagsterAsset[];
  readonly loadsByName: LoadsByName;
}

/** Undefined when the loads couldn't be read, so nothing says whether they work. */
type LoadsByName = ReadonlyMap<string, Load> | undefined;

/** Converts `snake_case` group or source names into readable labels. A blank one is the fallback. */
export function titleWords(raw: string, fallback: string): string {
  const words = raw.replaceAll("_", " ").trim();
  return words === "" ? fallback : words.charAt(0).toUpperCase() + words.slice(1);
}

function parsePipeTables(details: Readonly<Record<string, string>> | undefined): string[] {
  const parsed = parsedJson(details?.["tables"] ?? "");
  return Value.Check(StringArray, parsed) ? parsed : [];
}

/**
 * The rows the latest load wrote: a library source reports dagster/row_count for each table, and a
 * client's pipe reports rows for the whole load.
 */
function parseRowCount(details: Readonly<Record<string, string>> | undefined): number | undefined {
  const raw = (details?.["dagster/row_count"] ?? details?.["rows"])?.trim();
  if (raw === undefined || !/^\d+$/u.test(raw)) {
    return undefined;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
}

/** The loads, or why Dipper can't list them, such as a toolkit too old for it. */
async function readLoads(
  context: Context,
): Promise<Pick<DagsterSnapshot, "loadsByName" | "warning">> {
  if (context.loads === undefined) {
    return { loadsByName: new Map() };
  }
  try {
    const loads = await loadsShown(context, await context.loads.list(context.signal));
    return { loadsByName: new Map(loads.map((load) => [load.name, load])) };
  } catch (error) {
    if (error instanceof CommandError) {
      return { loadsByName: undefined, warning: error.message };
    }
    throw error;
  }
}

/** Reads Dagster assets and loads if set up, falling back gracefully when offline or unset. */
export async function readDagsterSnapshot(context: Context): Promise<DagsterSnapshot> {
  if (context.dagster === undefined) {
    return { connected: false, assets: [], loadsByName: new Map() };
  }
  try {
    const [assets, loads] = await Promise.all([
      context.dagster.assets(context.signal),
      readLoads(context),
    ]);
    return { connected: true, assets, ...loads };
  } catch (error) {
    if (error instanceof CommandError) {
      return {
        connected: false,
        warning: error.message,
        assets: [],
        loadsByName: new Map(),
      };
    }
    throw error;
  }
}

/** Finds the primary startable load associated with an asset, if any. */
export function loadOfAsset(asset: DagsterAsset, loadsByName: LoadsByName): Load | undefined {
  for (const job of asset.jobs) {
    const load = loadsByName?.get(job);
    if (load !== undefined) {
      return load;
    }
  }
  return undefined;
}

/** Whether a Dagster asset represents a raw ingestion landing table or pipe dataset. */
export function isRawAsset(asset: DagsterAsset, load: Load | undefined): boolean {
  if (asset.key.startsWith("raw/") || asset.kinds.includes("dlt")) {
    return true;
  }
  return load?.dataset !== undefined;
}

/** Leaf name of a Dagster asset key (`raw/shopify/orders` -> `orders`). */
export const assetLeaf = (key: string): string => key.split("/").at(-1) ?? key;

/** Infers a Dipper layer for a non-raw Dagster asset when not already declared in dbt files. */
export function inferAssetLayer(asset: DagsterAsset): LineageLayer {
  const leaf = assetLeaf(asset.key);
  if (asset.group === "staging" || leaf.startsWith("stg_")) {
    return "staging";
  }
  if (asset.group === "intermediate" || leaf.startsWith("int_")) {
    return "intermediate";
  }
  return "model";
}

/** Builds Dagster build metadata (`job`, `lastBuiltAt`, `lastRunId`, `rowCount`) for an asset. */
export function dagsterMetaOf(asset: DagsterAsset): LineageDagsterMeta {
  const [job] = asset.jobs;
  const rowCount = parseRowCount(asset.last?.details);
  return {
    key: asset.key,
    ...(job === undefined ? {} : { job }),
    ...(asset.last === undefined ? {} : { lastBuiltAt: asset.last.at, lastRunId: asset.last.run }),
    ...(rowCount === undefined ? {} : { rowCount }),
  };
}

function isBuiltStale(at: string | undefined, now: Date): boolean {
  if (at === undefined) {
    return true;
  }
  const builtMs = new Date(at).getTime();
  return Number.isNaN(builtMs) || now.getTime() - builtMs > STALE_AFTER_MS;
}

function scheduleIsOff(load: Load | undefined): boolean {
  return load !== undefined && load.schedules.length > 0 && !isScheduled(load);
}

/** Derives source freshness and schedule health from a Dagster load and latest asset build. */
export function healthOfAsset(
  asset: DagsterAsset,
  load: Load | undefined,
  now: Date,
): LineageFreshness | undefined {
  const at = asset.last?.at;
  const when = at === undefined ? {} : { at };
  if (load?.lastRun?.status === "failed") {
    return { status: "failed", ...when, note: "Last load failed" };
  }
  if (scheduleIsOff(load) && isBuiltStale(at, now)) {
    return { status: "stale", ...when, note: "Schedule is off" };
  }
  return at === undefined ? undefined : { status: "fresh", at };
}

/** An asset's health, left out when the loads couldn't be read. */
export function healthAmong(
  loadsByName: LoadsByName,
  asset: DagsterAsset,
  now: Date,
): LineageFreshness | undefined {
  return loadsByName === undefined
    ? undefined
    : healthOfAsset(asset, loadOfAsset(asset, loadsByName), now);
}

function rawHref(load: Load | undefined, tables: readonly string[]): string | undefined {
  if (load?.dataset === undefined) {
    return undefined;
  }
  const base = `/data/raw/${encodeURIComponent(load.name)}`;
  return tables.length === 1 && tables[0] !== undefined
    ? `${base}/${encodeURIComponent(tables[0])}`
    : base;
}

function rawTablesFor(asset: DagsterAsset): string[] {
  const fromDetails = parsePipeTables(asset.last?.details);
  if (fromDetails.length > 0) {
    return fromDetails;
  }
  const leaf = assetLeaf(asset.key);
  return leaf.startsWith("pipe_") ? [] : [leaf];
}

function rawTitle(asset: DagsterAsset, load: Load | undefined): string {
  const leaf = assetLeaf(asset.key);
  const dataset = load?.dataset ?? asset.last?.details?.["dataset"];
  return dataset !== undefined && !leaf.startsWith("pipe_") ? `${dataset}.${leaf}` : leaf;
}

function rawGroup(asset: DagsterAsset, load: Load | undefined): string {
  return load?.connector?.title ?? load?.title ?? titleWords(asset.group ?? "", "Raw");
}

/** Converts a raw Dagster asset into a canonical `raw:<assetKey>` lineage node. */
export function buildRawNode(
  asset: DagsterAsset,
  loadsByName: LoadsByName,
  now: Date,
): LineageNode {
  const load = loadOfAsset(asset, loadsByName);
  const leaf = assetLeaf(asset.key);
  const tables = rawTablesFor(asset);
  const href = rawHref(load, tables);
  const freshness = healthAmong(loadsByName, asset, now);

  return {
    id: `raw:${asset.key}`,
    name: leaf,
    title: rawTitle(asset, load),
    layer: "raw",
    group: rawGroup(asset, load),
    ...(asset.description === undefined ? {} : { description: asset.description }),
    ...(href === undefined ? {} : { href }),
    ...(load === undefined ? {} : { load: load.name }),
    ...(tables.length === 0 ? {} : { rawTables: tables }),
    dagster: dagsterMetaOf(asset),
    ...(freshness === undefined ? {} : { freshness }),
  };
}
