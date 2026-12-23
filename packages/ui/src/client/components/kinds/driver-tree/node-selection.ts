// Builds frozen chat selection metadata for published, ready driver-tree nodes.
import type { DriverNodeSelection } from "@dipper/agent/browser";
import {
  type App,
  type DatasetResult,
  type DriverDatasetState,
  type DriverNodeOrigin,
  type ResolvedDriverNode,
  driverNodeTitle,
} from "@dipper/core/browser";
import type { Inputs } from "../../../api.ts";
import { datesLabel } from "../../../data/periods.ts";
import { chartCanSelect } from "../bar-selection.ts";

export interface DriverNodeSelectionContext {
  readonly app: App;
  readonly componentId: string;
  readonly inputs: Inputs;
  readonly root: ResolvedDriverNode;
  readonly datasetStates: ReadonlyMap<string, DriverDatasetState>;
  readonly origins?: ReadonlyMap<string, DriverNodeOrigin> | undefined;
}

type AuthoredDataset = NonNullable<App["datasets"]>[string];
type ReadyDatasetState = Extract<DriverDatasetState, { readonly status: "ready" }>;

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

function selectableDataset(
  authored: AuthoredDataset | undefined,
  dsState: DriverDatasetState | undefined,
): dsState is ReadyDatasetState {
  if (authored === undefined || dsState?.status !== "ready") {
    return false;
  }
  return authored.source === "derived" || chartCanSelect(authored);
}

function createSelection(
  node: ResolvedDriverNode,
  ancestry: Ancestry,
  resolved: { readonly authored: AuthoredDataset; readonly result: DatasetResult },
  context: DriverNodeSelectionContext,
): DriverNodeSelection {
  const { authored, result } = resolved;
  const title = driverNodeTitle(node);
  const subtitle = node.node.subtitle;
  const parent = parentMeta(node, ancestry.parent);
  const dateMember = authored.source === "derived" ? undefined : authored.timeDimension?.dimension;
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
  const isAdHoc = context.origins?.get(node.id)?.isAdHoc === true;
  if (!isAdHoc && node.status === "ready" && node.isSynthetic !== true) {
    const authored = context.app.datasets?.[node.node.dataset];
    const dsState = context.datasetStates.get(node.node.dataset);
    if (authored !== undefined && selectableDataset(authored, dsState)) {
      out.set(
        node.id,
        createSelection(
          node,
          { parent: ancestry.parent, pathLabels },
          { authored, result: dsState.result },
          context,
        ),
      );
    }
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
