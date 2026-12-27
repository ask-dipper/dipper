// Builds frozen chat selection metadata for published, ready driver-tree nodes.
import type { DriverNodeSelection } from "@dipper/agent/browser";
import {
  type App,
  type DatasetResult,
  type DriverDatasetState,
  type DriverNodeOrigin,
  type ResolvedDriverNode,
  driverNodeTitle,
  isDerived,
} from "@dipper/core/browser";
import type { Inputs } from "../../../api.ts";
import { datesLabel } from "../../../data/periods.ts";
import { chartCanSelect } from "../selection-period.ts";

export interface DriverNodeSelectionContext {
  readonly app: App;
  readonly componentId: string;
  readonly inputs: Inputs;
  readonly root: ResolvedDriverNode;
  readonly datasetStates: ReadonlyMap<string, DriverDatasetState>;
  readonly origins: ReadonlyMap<string, DriverNodeOrigin>;
}

type AuthoredDataset = NonNullable<App["datasets"]>[string];

/** A dataset as the app defines it, with its answer. */
interface ReadyDataset {
  readonly authored: AuthoredDataset;
  readonly result: DatasetResult;
}

interface Ancestry {
  readonly parent: ResolvedDriverNode | undefined;
  readonly pathLabels: readonly string[];
}

interface VisitArgs {
  readonly node: ResolvedDriverNode;
  readonly ancestry: Ancestry;
  readonly out: Map<string, DriverNodeSelection>;
  readonly context: DriverNodeSelectionContext;
}

function buildLabel(
  title: string,
  subtitle: string | undefined,
  dates: DatasetResult["current"]["dates"],
): string {
  return [title, subtitle, datesLabel(dates)]
    .filter((part): part is string => typeof part === "string" && part !== "")
    .join(" · ");
}

function parentMeta(
  node: ResolvedDriverNode,
  parent: ResolvedDriverNode | undefined,
): DriverNodeSelection["parent"] | undefined {
  if (parent === undefined) {
    return undefined;
  }
  return {
    id: parent.id,
    label: driverNodeTitle(parent),
    relation: parent.node.relation ?? "sum",
    ...(node.node.sign === undefined ? {} : { sign: node.node.sign }),
  };
}

function readyDataset(context: DriverNodeSelectionContext, name: string): ReadyDataset | undefined {
  const authored = context.app.datasets?.[name];
  const state = context.datasetStates.get(name);
  return authored !== undefined && state?.status === "ready" && chartCanSelect(authored)
    ? { authored, result: state.result }
    : undefined;
}

function createSelection(
  node: ResolvedDriverNode,
  ancestry: Ancestry,
  { authored, result }: ReadyDataset,
  context: DriverNodeSelectionContext,
): DriverNodeSelection {
  const title = driverNodeTitle(node);
  const subtitle = node.node.subtitle;
  const parent = parentMeta(node, ancestry.parent);
  const dateMember = isDerived(authored) ? undefined : authored.timeDimension?.dimension;
  const comparisonDates = result.comparison?.dates;
  return {
    label: buildLabel(title, subtitle, result.current.dates),
    app: context.app.id,
    component: context.componentId,
    nodeId: node.id,
    nodePath: ancestry.pathLabels,
    dataset: node.node.dataset,
    metric: node.node.field,
    ...(subtitle === undefined ? {} : { subtitle }),
    ...(parent === undefined ? {} : { parent }),
    ...(dateMember === undefined ? {} : { dateMember }),
    dates: result.current.dates,
    ...(comparisonDates === undefined ? {} : { comparisonDates }),
    inputs: context.inputs,
  };
}

function visitSelections({ node, ancestry, out, context }: VisitArgs): void {
  const pathLabels = [...ancestry.pathLabels, driverNodeTitle(node)];
  const askable =
    context.origins.get(node.id)?.isAdHoc !== true &&
    node.status === "ready" &&
    node.isSynthetic !== true;
  const dataset = askable ? readyDataset(context, node.node.dataset) : undefined;
  if (dataset !== undefined) {
    out.set(
      node.id,
      createSelection(node, { parent: ancestry.parent, pathLabels }, dataset, context),
    );
  }
  for (const child of node.children) {
    visitSelections({ node: child, ancestry: { parent: node, pathLabels }, out, context });
  }
}

/** Collects frozen chat selections keyed by node ID for every askable node in the resolved tree. */
export function buildDriverNodeSelections(
  context: DriverNodeSelectionContext,
): ReadonlyMap<string, DriverNodeSelection> {
  const selections = new Map<string, DriverNodeSelection>();
  visitSelections({
    node: context.root,
    ancestry: { parent: undefined, pathLabels: [] },
    out: selections,
    context,
  });
  return selections;
}
