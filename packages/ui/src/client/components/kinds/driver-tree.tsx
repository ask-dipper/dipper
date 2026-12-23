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
import { Dialog } from "radix-ui";
import { useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { datasetInputsKey } from "../../data/dataset-key.ts";
import { useReportDrawn } from "../../data/ready.tsx";
import { usePage } from "../../page.ts";
import { useReadingChat } from "../../page-chat.ts";
import { focusBack } from "../action-dialog.tsx";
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
  returnFocusTo,
  onClose,
  children,
}: {
  readonly title: string;
  readonly returnFocusTo: RefObject<HTMLElement | null>;
  readonly onClose: () => void;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <Dialog.Root open onOpenChange={onClose}>
      <Dialog.Portal>
        {/* No zoom as it opens: the tree measures itself to fit. */}
        <Dialog.Content
          aria-describedby={undefined}
          onCloseAutoFocus={focusBack(returnFocusTo)}
          onPointerDownOutside={(event) => {
            event.preventDefault();
          }}
          className="fixed inset-4 z-50 flex flex-col overflow-hidden rounded-card border border-border bg-background text-card-foreground shadow-pop outline-none"
        >
          <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
            <Dialog.Title className="text-[18px] font-semibold text-foreground">
              {title}
            </Dialog.Title>
            <Dialog.Close className="rounded-md px-2.5 py-1 text-[13px] font-medium text-fg-2 outline-none hover:bg-hover hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring">
              Close
            </Dialog.Close>
          </div>
          <div className="min-h-0 flex-1">{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

type SharedCanvasProps = Omit<
  DriverTreeCanvasProps,
  "surface" | "isFullscreen" | "onToggleFullscreen" | "className"
>;

interface TreeFrameProps {
  readonly id: string;
  readonly title: string;
  readonly canvasProps: SharedCanvasProps;
}

function FullPageTree({ id, title, canvasProps }: TreeFrameProps): ReactNode {
  return (
    <CardMenu id={id} title={title}>
      <div className="relative flex h-full min-h-[520px] w-full flex-1 flex-col overflow-hidden">
        <DriverTreeCanvas {...canvasProps} surface="page" className="h-full min-h-0 flex-1" />
      </div>
    </CardMenu>
  );
}

function EmbeddedTree({ id, title, canvasProps }: TreeFrameProps): ReactNode {
  const [fullscreen, setFullscreen] = useState(false);
  const opener = useRef<HTMLElement>(null);
  const { onAskAboutNode } = canvasProps;

  return (
    <Frame id={id} title={title}>
      <DriverTreeCanvas
        {...canvasProps}
        surface="well"
        isFullscreen={fullscreen}
        onToggleFullscreen={(button) => {
          opener.current = button;
          setFullscreen(true);
        }}
        className="h-full min-h-[260px] w-full"
      />
      {fullscreen ? (
        <FullscreenOverlay
          title={title}
          returnFocusTo={opener}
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
                    // The chat takes the focus instead.
                    opener.current = null;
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
  const askAbout = useReadingChat()?.askAbout;
  const selections = useMemo(
    () =>
      askAbout === undefined || page.changed !== undefined
        ? undefined
        : buildDriverNodeSelections({
            app: page.app,
            componentId,
            inputs: page.inputs,
            root: resolved,
            datasetStates,
            origins,
          }),
    [askAbout, componentId, datasetStates, origins, page.app, page.changed, page.inputs, resolved],
  );
  const askableNodeIds = useMemo(
    () => (selections === undefined ? undefined : new Set(selections.keys())),
    [selections],
  );
  const onAskAboutNode =
    askAbout === undefined || selections === undefined
      ? undefined
      : (nodeId: string) => {
          const selection = selections.get(nodeId);
          if (selection !== undefined) {
            askAbout({ node: selection });
          }
        };
  return { askableNodeIds, onAskAboutNode };
}

/** The branches Overview leaves open: the root and each split, or none when there is only one. */
function overviewIds(
  { root }: DriverTreeComponent,
  allExpandable: ReadonlySet<string>,
  splits: ReadonlyMap<string, unknown>,
): ReadonlySet<string> {
  return new Set(allExpandable.size <= 1 ? [] : [driverNodeId(root, []), ...splits.keys()]);
}

function useCanvasProps(component: DriverTreeComponent): SharedCanvasProps {
  const { app, api, inputs } = usePage();
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(() =>
    defaultDriverExpandedIds(component.root),
  );
  const [selectedNodeId, setSelectedNodeId] = useState<string | undefined>(undefined);
  const requestKey = useMemo(
    () => `${app.id}::${datasetInputsKey(app, driverTreeDatasets(component), inputs)}`,
    [app, component, inputs],
  );
  const splitControl = useTreeSplits(requestKey);
  const treeData = useTreeData(component, expandedIds, requestKey);
  useReportDrawn(component.id, treeData.settled);

  const { root, datasetStates, origins } = useMemo(
    () => applyDriverSplits(component.root, treeData.datasetStates, splitControl.splits),
    [component.root, treeData.datasetStates, splitControl.splits],
  );
  const allExpandable = useMemo(() => allDriverExpandableIds(root), [root]);
  const overview = overviewIds(component, allExpandable, splitControl.splits);
  const allExpanded = allExpandable.size > 0 && expandedIds.size >= allExpandable.size;
  const resolved = useMemo(
    () => resolveDriverTree(root, datasetStates, expandedIds, component.format, app.datasets),
    [component.format, app.datasets, datasetStates, root, expandedIds],
  );
  const ask = useDriverNodeAsk(component.id, resolved, datasetStates, origins);
  const splitCallbacks: SplitCallbacks = {
    app,
    origins,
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
    root: resolved,
    impactUnits: component.impactUnits,
    expandedIds,
    allExpanded,
    selectedNodeId,
    sparklines: treeData.sparklines,
    ...ask,
    splitCallbacks: api.listSplitDimensions === undefined ? undefined : splitCallbacks,
    onSelectNode: setSelectedNodeId,
    onToggleExpand: (id) => {
      setExpandedIds((prev) => toggleSetId(prev, id));
    },
    onToggleExpandAll: () => {
      setExpandedIds(allExpanded ? overview : allExpandable);
    },
    onRetryDataset: treeData.retryDataset,
    onRequestSparkline: (dataset) => {
      // A split node reads the dataset it was split from. Its own is named after its node.
      treeData.requestSparkline(dataset, origins.get(dataset.replace(/^__split__:/, "")));
    },
  };
}

export function DriverTreeView({
  component,
}: {
  readonly component: DriverTreeComponent;
}): ReactNode {
  const canvasProps = useCanvasProps(component);
  const title = component.title ?? nodeTitle(canvasProps.root);
  const Tree = Array.isArray(usePage().app.layout) ? EmbeddedTree : FullPageTree;
  return <Tree id={component.id} title={title} canvasProps={canvasProps} />;
}
