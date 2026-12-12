// Driver tree component (concept/apps.md#driver-trees): renders a Variant B connector-attribution
// hierarchy with lazy collapsed branch reads, lazy hover sparklines, per-node isolation, and either
// full-page fill ownership or a recessed dashboard well with Expand-full-view.
import {
  allDriverExpandableIds,
  applyDriverSplits,
  defaultDriverExpandedIds,
  driverNodeId,
  driverTreeDatasets,
  resolveDriverTree,
  type DriverNodeOrigin,
  type DriverTreeComponent,
  type ResolvedDriverNode,
} from "@dipper/core/browser";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { datasetInputsKey } from "../../data/dataset-key.ts";
import { useReportDrawn } from "../../data/ready.tsx";
import { usePage } from "../../page.ts";
import { useReadingChat } from "../../page-chat.ts";
import { CardMenu } from "../edit/menu.tsx";
import { Frame } from "../frame.tsx";
import {
  DriverTreeCanvas,
  type DriverTreeCanvasProps,
  type SplitCallbacks,
} from "./driver-tree/canvas.tsx";
import { nodeTitle } from "./driver-tree/format.ts";
import { buildDriverNodeSelections } from "./driver-tree/node-selection.ts";
import { useTreeData } from "./driver-tree/use-tree-data.ts";
import { useTreeSplits } from "./driver-tree/use-tree-splits.ts";
import type { Drawing } from "./drawing.ts";

function toggleSetId(set: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(set);
  if (next.has(id)) {
    next.delete(id);
  } else {
    next.add(id);
  }
  return next;
}

function FullscreenOverlay({
  title,
  onClose,
  children,
}: {
  readonly title: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
}): ReactNode {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-4 z-50 flex flex-col overflow-hidden rounded-card border border-border bg-background shadow-pop"
    >
      <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
        <h2 className="text-[18px] font-semibold text-foreground">{title}</h2>
        <button
          type="button"
          onClick={onClose}
          className="rounded-md px-2.5 py-1 text-[13px] font-medium text-fg-2 outline-none hover:bg-hover hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring"
        >
          Close
        </button>
      </div>
      <div className="min-h-0 flex-1">{children}</div>
    </div>
  );
}

type SharedCanvasProps = Omit<
  DriverTreeCanvasProps,
  "surface" | "isFullscreen" | "onToggleFullscreen" | "className"
>;

function FullPageTree({
  id,
  title,
  canvasProps,
}: {
  readonly id: string;
  readonly title: string;
  readonly canvasProps: SharedCanvasProps;
}): ReactNode {
  return (
    <CardMenu id={id} title={title}>
      <div className="relative flex h-full min-h-[520px] w-full flex-1 flex-col overflow-hidden">
        <DriverTreeCanvas {...canvasProps} surface="page" className="h-full min-h-0 flex-1" />
      </div>
    </CardMenu>
  );
}

function EmbeddedTree({
  id,
  title,
  canvasProps,
}: {
  readonly id: string;
  readonly title: string;
  readonly canvasProps: SharedCanvasProps;
}): ReactNode {
  const [fullscreen, setFullscreen] = useState(false);
  const { onAskAboutNode } = canvasProps;

  return (
    <Frame id={id} title={title}>
      <DriverTreeCanvas
        {...canvasProps}
        surface="well"
        isFullscreen={fullscreen}
        onToggleFullscreen={() => {
          setFullscreen(true);
        }}
        className="h-full min-h-[260px] w-full"
      />
      {fullscreen ? (
        <FullscreenOverlay
          title={title}
          onClose={() => {
            setFullscreen(false);
          }}
        >
          <DriverTreeCanvas
            {...canvasProps}
            surface="page"
            isFullscreen
            onToggleFullscreen={() => {
              setFullscreen(false);
            }}
            onAskAboutNode={
              onAskAboutNode === undefined
                ? undefined
                : (nodeId) => {
                    setFullscreen(false);
                    onAskAboutNode(nodeId);
                  }
            }
            className="h-full min-h-0 flex-1"
          />
        </FullscreenOverlay>
      ) : null}
    </Frame>
  );
}

function useDriverNodeAsk(
  componentId: string,
  resolved: ResolvedDriverNode,
  datasetStates: ReturnType<typeof useTreeData>["datasetStates"],
  origins: ReadonlyMap<string, DriverNodeOrigin>,
) {
  const page = usePage();
  const askAboutNode = useReadingChat()?.askAboutNode;
  const selections = useMemo(
    () =>
      askAboutNode === undefined || page.changed !== undefined
        ? undefined
        : buildDriverNodeSelections({
            app: page.app,
            componentId,
            inputs: page.inputs,
            root: resolved,
            datasetStates,
            origins,
          }),
    [
      askAboutNode,
      componentId,
      datasetStates,
      origins,
      page.app,
      page.changed,
      page.inputs,
      resolved,
    ],
  );
  const askableNodeIds = useMemo(
    () => (selections === undefined ? undefined : new Set(selections.keys())),
    [selections],
  );
  const onAskAboutNode =
    askAboutNode === undefined || selections === undefined
      ? undefined
      : (nodeId: string) => {
          const selection = selections.get(nodeId);
          if (selection !== undefined) {
            askAboutNode(selection);
          }
        };
  return { askableNodeIds, onAskAboutNode };
}

function adHocOriginLookup(
  origins: ReadonlyMap<string, DriverNodeOrigin>,
): ReadonlyMap<string, DriverNodeOrigin> {
  const byKey = new Map<string, DriverNodeOrigin>();
  for (const [nodeId, origin] of origins) {
    if (origin.isAdHoc) {
      byKey.set(`__split__:${nodeId}`, origin);
    }
  }
  return byKey;
}

function useDriverTreeModel(component: DriverTreeComponent) {
  const page = usePage();
  const rootId = useMemo(() => driverNodeId(component.root, []), [component.root]);
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(() =>
    defaultDriverExpandedIds(component.root),
  );
  const [selectedNodeId, setSelectedNodeId] = useState<string | undefined>(undefined);
  const { id: appId, datasets } = page.app;
  const { inputs } = page;
  const requestKey = useMemo(
    () => `${appId}::${datasetInputsKey(datasets, driverTreeDatasets(component), inputs)}`,
    [appId, component, datasets, inputs],
  );
  const splitControl = useTreeSplits(requestKey);
  const treeData = useTreeData(component, expandedIds, requestKey);
  useReportDrawn(component.id, treeData.settled);

  const effective = useMemo(
    () => applyDriverSplits(component.root, treeData.datasetStates, splitControl.splits),
    [component.root, treeData.datasetStates, splitControl.splits],
  );
  const adHocOrigins = useMemo(() => adHocOriginLookup(effective.origins), [effective.origins]);
  const allExpandable = useMemo(() => allDriverExpandableIds(effective.root), [effective.root]);
  const resolved = useMemo(
    () => resolveDriverTree(effective.root, effective.datasetStates, expandedIds, component.format),
    [component.format, effective.datasetStates, effective.root, expandedIds],
  );
  const ask = useDriverNodeAsk(component.id, resolved, effective.datasetStates, effective.origins);
  const splitCallbacks: SplitCallbacks = {
    app: page.app,
    canSplitApi: page.api.listSplitDimensions !== undefined,
    origins: effective.origins,
    splits: splitControl.splits,
    dimensionsFor: splitControl.dimensionsFor,
    onOpenDimensions: splitControl.loadDimensions,
    onSelectSplit: (nodeId, spec, origin) => {
      setExpandedIds((prev) => (prev.has(nodeId) ? prev : new Set([...prev, nodeId])));
      splitControl.splitNode(nodeId, spec, origin);
    },
    onClearSplit: splitControl.clearSplit,
    onRetrySplit: splitControl.retrySplit,
  };
  return {
    isFill: !Array.isArray(page.app.layout),
    rootId,
    expandedIds,
    setExpandedIds,
    selectedNodeId,
    setSelectedNodeId,
    allExpandable,
    resolved,
    adHocOrigins,
    splitControl,
    treeData,
    ask,
    splitCallbacks,
  };
}

function DriverTreeView({ component }: { readonly component: DriverTreeComponent }): ReactNode {
  const m = useDriverTreeModel(component);
  const allExpanded = m.allExpandable.size > 0 && m.expandedIds.size >= m.allExpandable.size;
  const collapseBase = new Set([m.rootId, ...m.splitControl.splits.keys()]);
  const collapsedTarget = m.allExpandable.size <= 1 ? new Set<string>() : collapseBase;
  const canvasProps: SharedCanvasProps = {
    root: m.resolved,
    impactUnits: component.impactUnits,
    expandedIds: m.expandedIds,
    allExpanded,
    selectedNodeId: m.selectedNodeId,
    sparklines: m.treeData.sparklines,
    askableNodeIds: m.ask.askableNodeIds,
    onAskAboutNode: m.ask.onAskAboutNode,
    splitCallbacks: m.splitCallbacks,
    onSelectNode: m.setSelectedNodeId,
    onToggleExpand: (id) => {
      m.setExpandedIds((prev) => toggleSetId(prev, id));
    },
    onToggleExpandAll: () => {
      m.setExpandedIds(allExpanded ? collapsedTarget : m.allExpandable);
    },
    onRetryDataset: m.treeData.retryDataset,
    onRequestSparkline: (datasetKey) => {
      m.treeData.requestSparkline(datasetKey, m.adHocOrigins.get(datasetKey));
    },
  };
  const title = component.title ?? nodeTitle(m.resolved);
  return m.isFill ? (
    <FullPageTree id={component.id} title={title} canvasProps={canvasProps} />
  ) : (
    <EmbeddedTree id={component.id} title={title} canvasProps={canvasProps} />
  );
}

export function drawDriverTree(component: DriverTreeComponent): Drawing {
  return {
    view: <DriverTreeView component={component} />,
  };
}
