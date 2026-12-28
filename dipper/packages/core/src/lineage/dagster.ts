// Reads Dagster assets and startable loads (when Dagster is configured and reachable) to enrich
// Dipper lineage with raw -> staging/model edges, build times, row counts, and load health.
import type { Context } from "../command.ts";
import type { DagsterAsset } from "../dagster/reads.ts";
import { CommandError } from "../errors.ts";
import { isScheduled, type Load } from "../loads/runner.ts";
import { loadsShown } from "../loads/shown.ts";
import { DBT_BUILD_JOB } from "../toolkit/connector-jobs.ts";
import { rawTableKey } from "./graph.ts";
import type { LineageDagsterMeta, LineageFreshness, LineageLayer, LineageNode } from "./schema.ts";

const STALE_AFTER_MS = 24 * 60 * 60 * 1000;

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

/** The rows the latest load wrote to the table. */
function parseRowCount(details: Readonly<Record<string, string>> | undefined): number | undefined {
  const raw = details?.["dagster/row_count"]?.trim();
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
function loadOfAsset(asset: DagsterAsset, loadsByName: LoadsByName): Load | undefined {
  for (const job of asset.jobs) {
    const load = loadsByName?.get(job);
    if (load !== undefined) {
      return load;
    }
  }
  return undefined;
}

/** Whether a Dagster asset represents a raw ingestion landing table. */
function isRawAsset(asset: DagsterAsset, load: Load | undefined): boolean {
  if (asset.key.startsWith("raw/") || asset.kinds.includes("dlt")) {
    return true;
  }
  return load?.dataset !== undefined;
}

/** Leaf name of a Dagster asset key (`raw/shopify/orders` -> `orders`). */
export const assetLeaf = (key: string): string => key.slice(key.lastIndexOf("/") + 1);

/** Infers a Dipper layer for a non-raw Dagster asset when not already declared in dbt files. */
function inferAssetLayer(asset: DagsterAsset, leaf: string): LineageLayer {
  if (asset.group === "staging" || leaf.startsWith("stg_")) {
    return "staging";
  }
  if (asset.group === "intermediate" || leaf.startsWith("int_")) {
    return "intermediate";
  }
  return "model";
}

/** Builds Dagster build metadata (`job`, `lastBuiltAt`, `lastRunId`, `rowCount`) for an asset. */
function dagsterMetaOf(asset: DagsterAsset): LineageDagsterMeta {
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

function rawTitle(asset: DagsterAsset, load: Load | undefined, name: string): string {
  const dataset = load?.dataset ?? asset.last?.details?.["dataset"];
  return dataset === undefined ? name : `${dataset}.${name}`;
}

function rawGroup(asset: DagsterAsset, load: Load | undefined): string {
  return load?.connector?.title ?? load?.title ?? titleWords(asset.group ?? "", "Raw");
}

function rawNode(asset: DagsterAsset, load: Load | undefined): LineageNode {
  const name = assetLeaf(asset.key);
  const href =
    load?.dataset === undefined
      ? undefined
      : `/data/raw/${encodeURIComponent(load.name)}/${encodeURIComponent(name)}`;
  return {
    id: `raw:${asset.key}`,
    name,
    title: rawTitle(asset, load, name),
    layer: "raw",
    group: rawGroup(asset, load),
    ...(href === undefined ? {} : { href }),
    ...(load === undefined ? {} : { load: load.name }),
  };
}

/** Prefer an existing model. Only add a Dagster-only model if it's connected. */
function modelNode(
  nodes: ReadonlyMap<string, LineageNode>,
  asset: DagsterAsset,
  dependedOn: ReadonlySet<string>,
): LineageNode | undefined {
  const name = assetLeaf(asset.key);
  const id = `model:${name}`;
  const existing = nodes.get(id);
  if (existing !== undefined) {
    return existing;
  }
  const connected =
    asset.dependsOn.length > 0 || dependedOn.has(asset.key) || asset.jobs.includes(DBT_BUILD_JOB);
  return connected
    ? {
        id,
        name,
        title: name,
        layer: inferAssetLayer(asset, name),
        group: titleWords(asset.group ?? "Models", "Source"),
      }
    : undefined;
}

/** Add raw tables and enrich models with the same build metadata and load health.
 * If the load list failed, no asset can claim to be fresh. */
export function mergeDagsterNodes(
  nodes: Map<string, LineageNode>,
  { assets, loadsByName }: DagsterSnapshot,
  now: Date,
): ReadonlyMap<string, string> {
  const rawTables = new Map<string, string>();
  const dependedOn = new Set(assets.flatMap((asset) => asset.dependsOn));

  function record(node: LineageNode, asset: DagsterAsset, load: Load | undefined): void {
    const description = node.description ?? asset.description;
    const freshness = loadsByName === undefined ? undefined : healthOfAsset(asset, load, now);
    nodes.set(node.id, {
      ...node,
      ...(description === undefined ? {} : { description }),
      dagster: dagsterMetaOf(asset),
      ...(freshness === undefined ? {} : { freshness }),
    });
  }

  // Classify by full key before merging models: a raw key must never also add a model.
  for (const asset of assets) {
    const load = loadOfAsset(asset, loadsByName);
    if (isRawAsset(asset, load)) {
      const node = rawNode(asset, load);
      record(node, asset, load);
      // A dbt source names a table without a Dagster path. Keep the first match.
      const table = rawTableKey(node.name);
      if (!rawTables.has(table)) {
        rawTables.set(table, node.id);
      }
    }
  }
  for (const asset of assets) {
    if (nodes.has(`raw:${asset.key}`)) {
      continue;
    }
    const node = modelNode(nodes, asset, dependedOn);
    if (node !== undefined) {
      record(node, asset, loadOfAsset(asset, loadsByName));
    }
  }
  return rawTables;
}
