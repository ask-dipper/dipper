// A driver tree as its page draws it (concept/apps.md#driver-trees), worked out without a browser:
// its open branches, the nodes a person splits by a dimension, each node's part in the change, and
// the waterfall.
import {
  allDriverExpandableIds,
  defaultDriverExpandedIds,
  driverTreeDatasets,
  driverTreeDepth,
  formatSingle,
  type DriverTreeComponent,
} from "@dipper/contracts";
import { CommandError } from "../errors.ts";
import type { Actual, Drawn, DrawnTree, TreeSplit } from "./check-result.ts";
import { problemOr, type DrawReads } from "./draw-reads.ts";
import { driverTreeNote } from "./kinds/driver-tree-hints.ts";
import {
  resolveDriverTree,
  type DriverDatasetState,
  type ResolvedDriverNode,
} from "./kinds/driver-tree-math.ts";
import {
  applyDriverSplits,
  MAX_SPLIT_DEPTH,
  type DriverNodeOrigin,
  type DriverNodeSplitState,
} from "./kinds/driver-tree-split.ts";
import { driverNodeTitle, waterfallSteps } from "./kinds/driver-tree-waterfall.ts";
import { runSparkline, runSplit } from "./run.ts";
import { listSplitDimensions } from "./split.ts";
import { treeValues } from "./verify.ts";

/** The most nodes a check writes out unless asked for detail. */
const SAMPLE_NODES = 4;

/** How to draw the trees, besides the viewer's inputs. */
export interface TreeAsks {
  /** Whether to open every collapsed branch, as the page's Expand all does. */
  readonly expand: boolean;
  readonly splits: readonly TreeSplit[];
  /** Whether to return every node's part in the change and the waterfall. */
  readonly detail: boolean;
}

interface Tree {
  readonly root: ResolvedDriverNode;
  readonly states: ReadonlyMap<string, DriverDatasetState>;
  readonly origins: ReadonlyMap<string, DriverNodeOrigin>;
  readonly expanded: ReadonlySet<string>;
}

type Splits = ReadonlyMap<string, DriverNodeSplitState>;

function nodesOf(node: ResolvedDriverNode): ResolvedDriverNode[] {
  return [node, ...node.children.flatMap(nodesOf)];
}

async function statesOf(
  component: DriverTreeComponent,
  expanded: ReadonlySet<string>,
  reads: DrawReads,
): Promise<ReadonlyMap<string, DriverDatasetState>> {
  const names = driverTreeDatasets(component, expanded);
  const entries = await Promise.all(
    names.map(async (name): Promise<readonly [string, DriverDatasetState]> => {
      const loaded = await reads.load(name);
      return "problem" in loaded
        ? [name, { status: "error", message: loaded.problem }]
        : [name, { status: "ready", result: loaded.result }];
    }),
  );
  return new Map(entries);
}

/**
 * The node's place to split, refused where the page has no Split by: a missing node, an Other, or
 * one too deep.
 */
function splittable(tree: Tree, component: string, node: string): DriverNodeOrigin {
  const shown = nodesOf(tree.root).filter(({ id }) => tree.origins.has(id));
  const found = shown.find(({ id }) => id === node);
  const origin = found === undefined ? undefined : tree.origins.get(node);
  if (origin === undefined || origin.isRolledUpOther) {
    const ids = shown.filter(({ id }) => tree.origins.get(id)?.isRolledUpOther !== true);
    throw new CommandError(
      "invalid_input",
      `${component} shows no node ${node} to split. Its nodes are: ${ids.map(({ id }) => id).join(", ")}. Set expand to open collapsed branches.`,
    );
  }
  if (found !== undefined && found.depth >= MAX_SPLIT_DEPTH) {
    throw new CommandError(
      "invalid_input",
      `Node ${node} is too deep to split: only the root and the ${String(MAX_SPLIT_DEPTH - 1)} levels under it can be.`,
    );
  }
  return origin;
}

/** Splits one node of the tree as it stands, as Split by does on the page. */
async function splitOne(
  tree: Tree,
  { component, node, dimension }: TreeSplit,
  { context, app, inputs }: DrawReads,
): Promise<DriverNodeSplitState> {
  const { dataset, slice } = splittable(tree, component, node);
  if (slice.some(({ member }) => member === dimension)) {
    throw new CommandError("invalid_input", `Node ${node} is already split by ${dimension}.`);
  }
  const { dimensions } = await listSplitDimensions(context, { app, dataset });
  const chosen = dimensions.find(({ name }) => name === dimension);
  if (chosen === undefined) {
    throw new CommandError(
      "invalid_input",
      `${dimension} can't split node ${node}. dataset.dimensions lists the dimensions that split its dataset, ${dataset}.`,
    );
  }
  const spec = { dimension, dimensionTitle: chosen.title };
  const loaded = await problemOr(async () => ({
    result: await runSplit(
      context,
      { app, dataset, inputs, ...(slice.length === 0 ? {} : { slice }) },
      dimension,
    ),
  }));
  return "problem" in loaded
    ? { status: "error", spec, message: loaded.problem }
    : { status: "ready", spec, result: loaded.result };
}

/** A new split's slices take the place of the old ones, so what split those goes with them. */
function dropSplitsUnder(node: string, active: Map<string, DriverNodeSplitState>): void {
  for (const id of active.keys()) {
    if (id.startsWith(`${node}__split__`)) {
      active.delete(id);
    }
  }
}

async function openTree(
  component: DriverTreeComponent,
  reads: DrawReads,
  { expand, splits }: TreeAsks,
): Promise<Tree> {
  const expanded = new Set(
    expand ? allDriverExpandableIds(component.root) : defaultDriverExpandedIds(component.root),
  );
  const loaded = await statesOf(component, expanded, reads);
  const resolved = (active: Splits): Tree => {
    const { root, datasetStates, origins } = applyDriverSplits(component.root, loaded, active);
    const { datasets } = reads.app;
    return {
      root: resolveDriverTree(root, datasetStates, expanded, component.format, datasets),
      states: datasetStates,
      origins,
      expanded,
    };
  };
  const active = new Map<string, DriverNodeSplitState>();
  let tree = resolved(active);
  // One at a time, in the order given: a split can name a slice an earlier one made.
  for (const split of splits.filter((each) => each.component === component.id)) {
    const state = await splitOne(tree, split, reads);
    dropSplitsUnder(split.node, active);
    active.set(split.node, state);
    expanded.add(split.node);
    tree = resolved(active);
  }
  return tree;
}

async function sparklineProblem(
  visible: readonly ResolvedDriverNode[],
  origins: Tree["origins"],
  { context, app, inputs }: DrawReads,
): Promise<string | undefined> {
  for (const { id, node, isSynthetic } of visible) {
    if (isSynthetic === true || node.sparkline !== true) {
      continue;
    }
    const { dataset = node.dataset, slice = [] } = origins.get(id) ?? {};
    const request = { app, dataset, inputs, ...(slice.length === 0 ? {} : { slice }) };
    const loaded = await problemOr(async () => ({ result: await runSparkline(context, request) }));
    if ("problem" in loaded) {
      return `Node ${id}'s sparkline can't be drawn: ${loaded.problem}`;
    }
    if (!loaded.result.columns.some((column) => column.name === node.field)) {
      return `Node ${id}'s sparkline dataset has no ${node.field}.`;
    }
  }
  return undefined;
}

function writtenNumber(node: ResolvedDriverNode, value: number | null): string {
  if (value === null) {
    return "–";
  }
  return node.column !== undefined ? formatSingle(value, node.column, node.format) : String(value);
}

function sampleRows(nodes: readonly ResolvedDriverNode[]): string[][] {
  const sample = nodes.slice(0, SAMPLE_NODES);
  const showDelta = sample.some((item) => item.delta !== null);
  const header = showDelta ? ["Node", "Value", "Change"] : ["Node", "Value"];
  const rows = sample.map((item) => {
    const label = driverNodeTitle(item);
    const value = writtenNumber(item, item.current);
    if (!showDelta) {
      return [label, value];
    }
    const prefix = item.delta !== null && item.delta > 0 ? "+" : "";
    return [label, value, `${prefix}${writtenNumber(item, item.delta)}`];
  });
  return [header, ...rows];
}

/** The fields that have a number, so a node says only what it has. */
function numbersOf<K extends string>(
  values: Readonly<Record<K, number | null | undefined>>,
): Partial<Record<K, number>> {
  const found: Partial<Record<K, number>> = {};
  for (const key in values) {
    const value = values[key];
    if (typeof value === "number") {
      found[key] = value;
    }
  }
  return found;
}

/** The node's part in the change, for a node that has one. */
function partOf({ attribution }: ResolvedDriverNode): Partial<DrawnTree["nodes"][number]> {
  if (attribution === undefined) {
    return {};
  }
  return {
    ...numbersOf({
      contribution: attribution.delta,
      shareOfChange: attribution.impactShare,
      rootContribution: attribution.rootDelta,
      shareOfParent: attribution.shareOfParent,
    }),
    effect: attribution.rootSentiment ?? attribution.sentiment,
  };
}

function nodeDetail(node: ResolvedDriverNode, parent?: ResolvedDriverNode): DrawnTree["nodes"] {
  const own: DrawnTree["nodes"][number] = {
    id: node.id,
    label: driverNodeTitle(node),
    ...(parent === undefined ? {} : { parent: parent.id }),
    value: node.current,
    ...numbersOf({
      previous: node.prior,
      change: node.delta,
      percentChange: node.pctChange,
    }),
    ...partOf(node),
    verdict: node.sentiment,
    ...(node.isPrimaryDriver ? { main: true } : {}),
    ...(node.isSynthetic === true ? { leftOver: true } : {}),
  };
  return [own, ...node.children.flatMap((child) => nodeDetail(child, node))];
}

function treeDetail({ root, expanded }: Tree): DrawnTree {
  const collapsed = nodesOf(root)
    .filter(({ id, node }) => (node.children?.length ?? 0) > 0 && !expanded.has(id))
    .map(({ id }) => id);
  const steps = waterfallSteps(root);
  return {
    nodes: nodeDetail(root),
    ...(steps === undefined
      ? {}
      : {
          waterfall: steps.map(({ label, value, start, end, kind, nodeId }) => ({
            label,
            value,
            start,
            end,
            kind,
            ...(nodeId === undefined ? {} : { node: nodeId }),
          })),
        }),
    ...(collapsed.length === 0 ? {} : { collapsed }),
  };
}

function nodeProblem(visible: readonly ResolvedDriverNode[]): string | undefined {
  const failed = visible.find((item) => item.status === "error");
  if (failed === undefined) {
    return undefined;
  }
  const detail = failed.errorMessage ?? "Unknown error";
  return failed.id === visible[0]?.id ? detail : `Node ${failed.id} failed: ${detail}`;
}

/** What the tree would show. `values` collects its unrounded numbers for a check to compare. */
export async function drawDriverTree(
  component: DriverTreeComponent,
  reads: DrawReads,
  asks: TreeAsks,
  values: Map<string, Actual[]> | undefined,
): Promise<Drawn> {
  const { id, type } = component;
  const treeDepth = driverTreeDepth(component);
  const tree = await openTree(component, reads, asks);
  const visible = nodesOf(tree.root);
  const problem = nodeProblem(visible) ?? (await sparklineProblem(visible, tree.origins, reads));
  if (problem !== undefined) {
    return { id, type, state: "failed", problem, treeDepth };
  }
  if (tree.root.current === null) {
    return { id, type, state: "empty", rows: 0, treeDepth };
  }
  values?.set(id, treeValues(visible, tree.states, tree.origins));
  const note = driverTreeNote(tree.root);
  return {
    id,
    type,
    state: "drawn",
    rows: visible.length,
    treeDepth,
    ...(note === undefined ? {} : { note }),
    shows: sampleRows(visible),
    ...(asks.detail ? { tree: treeDetail(tree) } : {}),
  };
}
