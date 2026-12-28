// Builds Dipper's end-to-end lineage graph by combining Dagster assets/loads (when connected),
// Dipper Connectors staging tables, client dbt models, Cube models/views/coverage, drafts, and consumers.
import type { Context } from "../command.ts";
import type { Meta } from "../cube/client.ts";
import { visibleMeta } from "../cube/request.ts";
import { freshnessOf, type SourceCoverage } from "../query/coverage.ts";
import { cubesByMart } from "../model/reads.ts";
import type { DraftBodies } from "../drafts/stores.ts";
import { CommandError, ifRefused } from "../errors.ts";
import { DBT_BUILD_JOB } from "../toolkit/connector-jobs.ts";
import { readClientYaml } from "../loads/current.ts";
import { readMartCatalog, type Mart } from "../marts/dbt.ts";
import { feedsOf, type Feeds } from "../marts/feeds.ts";
import type { Located } from "../model/model.ts";
import { memberDrafts } from "../model/open-drafts.ts";
import { readModelWithReach, type ModelReach } from "../model/view-reach.ts";
import { clientBlocks } from "../toolkit/client-yaml.ts";
import { readStaging, type Staging } from "../toolkit/library.ts";
import { buildConsumers } from "./consumers.ts";
import {
  assetLeaf,
  buildRawNode,
  dagsterMetaOf,
  healthAmong,
  inferAssetLayer,
  isRawAsset,
  loadOfAsset,
  readDagsterSnapshot,
  titleWords,
  type DagsterSnapshot,
} from "./dagster.ts";
import { LINEAGE_LAYER_ORDER, rawTableKey } from "./graph.ts";
import type {
  LineageEdge,
  LineageEdgeOrigin,
  LineageFreshness,
  LineageGraph,
  LineageLayer,
  LineageNode,
} from "./schema.ts";

const DBT_DRAFT_KINDS = [
  "dbt",
  "dbt.snapshot",
  "dbt.seed",
] as const satisfies readonly (keyof DraftBodies)[];
const CUBE_DRAFT_KINDS = [
  "cube",
  "cube.access",
  "cube.edit",
  "cube.review",
  "cube.view",
  "cube.view.edit",
] as const;

interface DraftMarks {
  readonly models: ReadonlySet<string>;
  readonly cubes: ReadonlySet<string>;
}

async function listKindNames(context: Context, kind: keyof DraftBodies): Promise<string[]> {
  const store = context.draftStores?.[kind];
  if (store === undefined) {
    return [];
  }
  const rows = await store.list();
  return rows.map(({ name }) => name);
}

async function readDraftMarks(context: Context): Promise<DraftMarks> {
  const [dbtLists, cubeLists, members] = await Promise.all([
    Promise.all(DBT_DRAFT_KINDS.map(async (kind) => listKindNames(context, kind))),
    Promise.all(CUBE_DRAFT_KINDS.map(async (kind) => listKindNames(context, kind))),
    memberDrafts(context),
  ]);
  return {
    models: new Set(dbtLists.flat()),
    cubes: new Set([...cubeLists.flat(), ...members.map(({ cube }) => cube)]),
  };
}

interface StagingRead {
  readonly staging?: Staging;
  /** Why the contract couldn't be read, such as a toolkit too old for Dipper. */
  readonly warning?: string;
}

async function readConnectorStaging(context: Context): Promise<StagingRead> {
  if (context.sources === undefined) {
    return {};
  }
  try {
    return { staging: await readStaging(context.sources) };
  } catch (error) {
    if (
      error instanceof CommandError &&
      (error.code === "not_set_up" || error.code === "upstream")
    ) {
      return { warning: error.message };
    }
    throw error;
  }
}

function addEdge(
  edges: Map<string, LineageEdge>,
  nodes: ReadonlyMap<string, LineageNode>,
  edge: Omit<LineageEdge, "id">,
): void {
  if (edge.from === edge.to || !nodes.has(edge.from) || !nodes.has(edge.to)) {
    return;
  }
  const id = `${edge.from}->${edge.to}`;
  if (!edges.has(id)) {
    edges.set(id, { id, ...edge });
  }
}

function dbtLayerOf(layer: Mart["layer"]): LineageLayer {
  if (layer === "mart") {
    return "model";
  }
  return layer;
}

function addDbtNodes(
  nodes: Map<string, LineageNode>,
  relations: readonly Mart[],
  drafts: DraftMarks,
): void {
  for (const mart of relations) {
    const layer = dbtLayerOf(mart.layer);
    const group = layer === "intermediate" ? "Intermediate" : "Built for your workspace";
    const href =
      layer === "model"
        ? `/data/models/${encodeURIComponent(mart.name)}`
        : `/data/staging/${encodeURIComponent(mart.name)}`;
    nodes.set(`model:${mart.name}`, {
      id: `model:${mart.name}`,
      name: mart.name,
      title: mart.name,
      layer,
      group,
      ...(mart.description === undefined ? {} : { description: mart.description }),
      href,
      columnCount: mart.columns.length,
      ...(drafts.models.has(mart.name) ? { hasDraft: true } : {}),
      ...(mart.resource === undefined ? {} : { resource: mart.resource }),
    });
  }
}

function referencedTableNames(
  feeds: ReadonlyMap<string, Feeds>,
  dagster: DagsterSnapshot,
): Set<string> {
  const names = new Set<string>();
  for (const feed of feeds.values()) {
    for (const sourceRef of feed.sources) {
      names.add(sourceRef.slice(sourceRef.lastIndexOf(".") + 1));
    }
  }
  for (const asset of dagster.assets) {
    names.add(assetLeaf(asset.key));
    for (const dep of asset.dependsOn) {
      names.add(assetLeaf(dep));
    }
  }
  return names;
}

function addStagingNodes(
  nodes: Map<string, LineageNode>,
  staging: Staging | undefined,
  clientYaml: string | undefined,
  referenced: ReadonlySet<string>,
): void {
  if (staging === undefined) {
    return;
  }
  const blocks = clientBlocks(clientYaml);
  for (const [source, tables] of Object.entries(staging.by_source)) {
    const added = blocks.has(["sources", source]);
    const names = Object.keys(tables);
    if (!added && !names.some((name) => referenced.has(name))) {
      continue;
    }
    const group = titleWords(source, "Source");
    for (const [name, columns] of Object.entries(tables)) {
      const id = `model:${name}`;
      if (nodes.has(id)) {
        continue;
      }
      nodes.set(id, {
        id,
        name,
        title: name,
        layer: "staging",
        group,
        description: `${group} data, cleaned up after each load.`,
        href: `/data/staging/${encodeURIComponent(name)}`,
        columnCount: columns.length,
      });
    }
  }
}

/** The node of a model only Dagster knows, once something connects it to the rest. */
function unlistedModel(
  asset: DagsterSnapshot["assets"][number],
  dependedOn: ReadonlySet<string>,
): LineageNode | undefined {
  const connected =
    asset.dependsOn.length > 0 || dependedOn.has(asset.key) || asset.jobs.includes(DBT_BUILD_JOB);
  const leaf = assetLeaf(asset.key);
  return connected
    ? {
        id: `model:${leaf}`,
        name: leaf,
        title: leaf,
        layer: inferAssetLayer(asset),
        group: titleWords(asset.group ?? "Models", "Source"),
      }
    : undefined;
}

function mergeNonRawAsset(
  nodes: Map<string, LineageNode>,
  asset: DagsterSnapshot["assets"][number],
  dependedOn: ReadonlySet<string>,
  context: { readonly dagster: DagsterSnapshot; readonly now: Date },
): void {
  const node = nodes.get(`model:${assetLeaf(asset.key)}`) ?? unlistedModel(asset, dependedOn);
  if (node === undefined) {
    return;
  }
  const freshness = healthAmong(context.dagster.loadsByName, asset, context.now);
  const description = node.description ?? asset.description;
  nodes.set(node.id, {
    ...node,
    ...(description === undefined ? {} : { description }),
    dagster: dagsterMetaOf(asset),
    ...(freshness === undefined ? {} : { freshness }),
  });
}

function mergeDagsterNodes(
  nodes: Map<string, LineageNode>,
  dagster: DagsterSnapshot,
  now: Date,
): ReadonlyMap<string, string> {
  const rawTables = new Map<string, string>();
  const dependedOn = new Set(dagster.assets.flatMap((asset) => asset.dependsOn));

  for (const asset of dagster.assets) {
    const load = loadOfAsset(asset, dagster.loadsByName);
    if (isRawAsset(asset, load)) {
      const node = buildRawNode(asset, dagster.loadsByName, now);
      nodes.set(node.id, node);
      // A dbt source names a table without a Dagster path. Keep the first match as before.
      const table = rawTableKey(node.name);
      if (!rawTables.has(table)) {
        rawTables.set(table, node.id);
      }
    }
  }

  for (const asset of dagster.assets) {
    if (!nodes.has(`raw:${asset.key}`)) {
      mergeNonRawAsset(nodes, asset, dependedOn, { dagster, now });
    }
  }

  return rawTables;
}

function coverageByCube(freshness: readonly SourceCoverage[]): Map<string, LineageFreshness> {
  const times = new Map<string, (string | undefined)[]>();
  for (const entry of freshness) {
    for (const cube of entry.cubes) {
      const bucket = times.get(cube) ?? [];
      bucket.push(entry.completeUntil);
      times.set(cube, bucket);
    }
  }
  const result = new Map<string, LineageFreshness>();
  for (const [cube, list] of times) {
    if (list.length > 0 && list.every((value): value is string => typeof value === "string")) {
      const [oldest] = list.toSorted();
      if (oldest !== undefined) {
        result.set(cube, { status: "fresh", at: oldest });
      }
    }
  }
  return result;
}

interface CubeBuildInput {
  readonly meta: Meta;
  readonly reach: ModelReach;
  readonly drafts: DraftMarks;
  readonly coverage: ReadonlyMap<string, LineageFreshness>;
  readonly consumerCubes: ReadonlySet<string>;
}

const isSystemCube = (name: string): boolean => name === "calendar" || name === "coverage";

function cubeNodeOf(cube: Meta["cubes"][number], input: CubeBuildInput): LineageNode | undefined {
  const columnCount = cube.dimensions.length + cube.measures.length;
  if (columnCount === 0 || (isSystemCube(cube.name) && !input.consumerCubes.has(cube.name))) {
    return undefined;
  }
  const isView = input.reach.views.has(cube.name);
  const freshness = input.coverage.get(cube.name);
  return {
    id: `cube:${cube.name}`,
    name: cube.name,
    title: cube.title ?? cube.name,
    layer: "cube",
    group: isView ? "Views" : "Cubes",
    ...(cube.description === undefined ? {} : { description: cube.description }),
    href: `/data/${encodeURIComponent(cube.name)}`,
    columnCount,
    ...(input.drafts.cubes.has(cube.name) ? { hasDraft: true } : {}),
    ...(isView ? { resource: "view" } : {}),
    ...(freshness === undefined ? {} : { freshness }),
  };
}

function addCubeNodes(nodes: Map<string, LineageNode>, input: CubeBuildInput): void {
  for (const cube of input.meta.cubes) {
    const node = cubeNodeOf(cube, input);
    if (node !== undefined) {
      nodes.set(node.id, node);
    }
  }
}

/** The node a source() reads: a cleaned table, else a raw one, else a staging node added for it. */
function sourceNodeId(
  nodes: Map<string, LineageNode>,
  rawTables: ReadonlyMap<string, string>,
  sourceRef: string,
): string {
  const [schema = "", table = ""] = sourceRef.split(".");
  const id = `model:${table}`;
  if (nodes.has(id)) {
    return id;
  }
  const raw = rawTables.get(rawTableKey(table));
  if (raw !== undefined) {
    return raw;
  }
  const group = titleWords(schema, "Source");
  nodes.set(id, { id, name: table, title: table, layer: "staging", group });
  return id;
}

function addDbtEdges(
  edges: Map<string, LineageEdge>,
  nodes: Map<string, LineageNode>,
  feeds: ReadonlyMap<string, Feeds>,
  rawTables: ReadonlyMap<string, string>,
): void {
  for (const modelId of [...nodes.keys()]) {
    if (!modelId.startsWith("model:")) {
      continue;
    }
    const modelName = modelId.slice("model:".length);
    const feed = feedsOf(feeds, modelName);
    for (const upstream of feed.models) {
      addEdge(edges, nodes, { from: `model:${upstream}`, to: modelId, origin: "dbt" });
    }
    for (const sourceRef of feed.sources) {
      addEdge(edges, nodes, {
        from: sourceNodeId(nodes, rawTables, sourceRef),
        to: modelId,
        origin: "dbt",
      });
    }
  }
}

function addDagsterEdges(
  edges: Map<string, LineageEdge>,
  nodes: ReadonlyMap<string, LineageNode>,
  dagster: DagsterSnapshot,
): void {
  const resolve = (key: string): string =>
    nodes.has(`raw:${key}`) ? `raw:${key}` : `model:${assetLeaf(key)}`;
  for (const asset of dagster.assets) {
    const to = resolve(asset.key);
    for (const dep of asset.dependsOn) {
      addEdge(edges, nodes, { from: resolve(dep), to, origin: "dagster" });
    }
  }
}

const isModelLayer = (layer: LineageLayer): boolean =>
  layer === "staging" || layer === "intermediate" || layer === "model";

function connectCubeMarts(
  edges: Map<string, LineageEdge>,
  nodes: ReadonlyMap<string, LineageNode>,
  located: readonly Located[],
): Map<string, Set<string>> {
  const origin: LineageEdgeOrigin = "cube";
  const martsOf = new Map<string, Set<string>>();
  const models = [...nodes.values()].filter((node) => isModelLayer(node.layer));
  const readers = cubesByMart(
    located,
    models.map(({ name }) => name),
  );
  for (const node of models) {
    for (const cube of readers.get(node.name) ?? []) {
      addEdge(edges, nodes, { from: node.id, to: `cube:${cube.name}`, origin });
      const set = martsOf.get(cube.name) ?? new Set<string>();
      set.add(node.name);
      martsOf.set(cube.name, set);
    }
  }
  return martsOf;
}

function addCubeEdges(
  edges: Map<string, LineageEdge>,
  nodes: ReadonlyMap<string, LineageNode>,
  located: readonly Located[],
  reach: ModelReach,
): void {
  const origin: LineageEdgeOrigin = "cube";
  const martsOf = connectCubeMarts(edges, nodes, located);
  for (const [viewName, viewReach] of reach.views) {
    const to = `cube:${viewName}`;
    for (const sourceCube of viewReach.sourceCubes) {
      for (const mart of martsOf.get(sourceCube) ?? []) {
        addEdge(edges, nodes, { from: `model:${mart}`, to, origin });
      }
    }
  }
}

function sortNodes(nodes: Iterable<LineageNode>): LineageNode[] {
  return [...nodes].toSorted((a, b) => {
    const layerDiff = LINEAGE_LAYER_ORDER.indexOf(a.layer) - LINEAGE_LAYER_ORDER.indexOf(b.layer);
    if (layerDiff !== 0) {
      return layerDiff;
    }
    const groupDiff = a.group.localeCompare(b.group);
    return groupDiff !== 0 ? groupDiff : a.title.localeCompare(b.title);
  });
}

/** Derive edges, consumers and freshness from one reading of the caller's catalog. */
async function cubeLineage(context: Context) {
  const [meta, { model, reach }] = await Promise.all([
    visibleMeta(context),
    readModelWithReach(context.repoDir),
  ]);
  const [consumers, freshness] = await Promise.all([
    buildConsumers(context, meta, model),
    freshnessOf(context, { meta, model }).catch(() => []),
  ]);
  return { meta, model, reach, consumers, coverage: coverageByCube(freshness) };
}

/** Builds the caller-scoped end-to-end workspace lineage graph. */
export async function buildLineage(context: Context): Promise<LineageGraph> {
  const [
    { relations, feeds },
    connectors,
    clientYaml,
    { meta, model, reach, consumers, coverage },
    dagster,
    drafts,
  ] = await Promise.all([
    readMartCatalog(context.repoDir).catch(
      ifRefused({ relations: [], feeds: new Map<string, Feeds>() }, "not_found"),
    ),
    readConnectorStaging(context),
    readClientYaml(context),
    cubeLineage(context),
    readDagsterSnapshot(context),
    readDraftMarks(context),
  ]);

  const consumerCubes = new Set(consumers.edges.map((edge) => edge.from.slice("cube:".length)));
  const nodes = new Map<string, LineageNode>();
  const edges = new Map<string, LineageEdge>();

  addDbtNodes(nodes, relations, drafts);
  addStagingNodes(nodes, connectors.staging, clientYaml, referencedTableNames(feeds, dagster));
  const rawTables = mergeDagsterNodes(nodes, dagster, context.now());
  addCubeNodes(nodes, {
    meta,
    reach,
    drafts,
    coverage,
    consumerCubes,
  });
  for (const node of consumers.nodes) {
    nodes.set(node.id, node);
  }

  addDagsterEdges(edges, nodes, dagster);
  addDbtEdges(edges, nodes, feeds, rawTables);
  addCubeEdges(edges, nodes, model, reach);
  for (const edge of consumers.edges) {
    addEdge(edges, nodes, { from: edge.from, to: edge.to, origin: edge.origin });
  }

  return {
    nodes: sortNodes(nodes.values()),
    edges: [...edges.values()].toSorted((a, b) => a.id.localeCompare(b.id)),
    dagsterConnected: dagster.connected,
    ...(dagster.warning === undefined ? {} : { dagsterWarning: dagster.warning }),
    ...(connectors.warning === undefined ? {} : { stagingWarning: connectors.warning }),
  };
}
