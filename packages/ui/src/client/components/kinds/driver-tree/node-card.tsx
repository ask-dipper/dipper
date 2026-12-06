// Variant B connector-attribution node card: compact title, optional subtitle, figure,
// sentiment badge paired with directional arrow, root delta at rest, and branch expand toggle.
import type { DriverDatasetState, ResolvedDriverNode } from "@dipper/core/browser";
import {
  ArrowDownIcon,
  ArrowRightIcon,
  ArrowUpIcon,
  ChevronLeftIcon,
  LockIcon,
  MessageCircleIcon,
  MinusIcon,
  RotateCwIcon,
  XIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../../../vendor/shadcn/utils.ts";
import { FitValue } from "../../fit-value.tsx";
import {
  formatNodeExactValue,
  formatNodeValue,
  formatPctBadge,
  formatRootDelta,
  formatRootExactDelta,
  nodeTitle,
} from "./format.ts";
import { NodeHoverCard } from "./hover-card.tsx";
import { SplitNodeMenu, type SplitControl } from "./split-menu.tsx";

export type TreeSurface = "page" | "well";

export interface NodeCardProps {
  readonly node: ResolvedDriverNode;
  readonly parent?: ResolvedDriverNode | undefined;
  readonly surface: TreeSurface;
  readonly width: number;
  readonly height: number;
  readonly isSelected: boolean;
  readonly isExpanded: boolean;
  readonly sparkline?: DriverDatasetState | undefined;
  readonly onSelectNode: (nodeId: string) => void;
  readonly onToggleExpand: (nodeId: string) => void;
  readonly onRetryDataset: (dataset: string) => void;
  readonly onRequestSparkline: (dataset: string) => void;
  readonly onAskAbout?: (() => void) | undefined;
  readonly splitControl?: SplitControl | undefined;
}

const TONE_CLASS: Readonly<Record<ResolvedDriverNode["sentiment"], string>> = {
  good: "bg-good-bg text-good",
  bad: "bg-bad-bg text-bad",
  neutral: "bg-neutral-bg text-neutral",
};

function surfaceClass(surface: TreeSurface, isSelected: boolean): string {
  if (surface === "page") {
    return isSelected
      ? "bg-card shadow-card ring-2 ring-line-strong"
      : "bg-card shadow-card hover:ring-1 hover:ring-line-strong";
  }
  return isSelected
    ? "bg-card border border-line-strong ring-1 ring-line-strong"
    : "bg-card border border-border hover:border-line-strong";
}

function ChangeBadge({ node }: { readonly node: ResolvedDriverNode }): ReactNode {
  if (node.pctChange === null) {
    return null;
  }
  const delta = node.delta ?? 0;
  const Arrow = Math.abs(delta) <= 1e-12 ? ArrowRightIcon : delta > 0 ? ArrowUpIcon : ArrowDownIcon;
  return (
    <span
      className={cn(
        "inline-flex h-5 shrink-0 items-center gap-0.5 rounded-full px-1.5 text-xs font-semibold tabular-nums",
        TONE_CLASS[node.sentiment],
      )}
    >
      <Arrow strokeWidth={2.75} className="size-3" aria-hidden="true" />
      {formatPctBadge(node.pctChange)}
    </span>
  );
}

function BranchToggle({
  node,
  isExpanded,
  onToggleExpand,
}: {
  readonly node: ResolvedDriverNode;
  readonly isExpanded: boolean;
  readonly onToggleExpand: (nodeId: string) => void;
}): ReactNode {
  const childCount = node.node.children?.length ?? 0;
  if (childCount === 0 || node.isSynthetic === true || node.status === "error") {
    return null;
  }
  const title = nodeTitle(node);
  return (
    <button
      type="button"
      data-node-interactive="true"
      onClick={() => {
        onToggleExpand(node.id);
      }}
      aria-label={
        isExpanded ? `Collapse ${title} branch` : `Expand ${title} (${String(childCount)} drivers)`
      }
      title={isExpanded ? "Collapse branch" : "Expand branch"}
      className={cn(
        "absolute top-1/2 -right-3 z-10 flex -translate-y-1/2 items-center justify-center rounded-full border bg-card tabular-nums outline-none transition-opacity duration-150 focus-visible:opacity-100 focus-visible:ring-[3px] focus-visible:ring-ring motion-reduce:transition-none",
        isExpanded
          ? "size-6 border-border text-fg-3 opacity-0 shadow-card group-hover/node:opacity-100 hover:bg-hover hover:text-foreground"
          : "h-5 min-w-6 border-line-strong px-1.5 text-xs font-semibold text-fg-2 opacity-100 shadow-card hover:bg-hover hover:text-foreground",
      )}
    >
      {isExpanded ? (
        <ChevronLeftIcon className="size-3.5" aria-hidden="true" />
      ) : (
        `+${String(childCount)}`
      )}
    </button>
  );
}

function NonReadyBody({
  node,
  onRetry,
}: {
  readonly node: ResolvedDriverNode;
  readonly onRetry: () => void;
}): ReactNode {
  const title = nodeTitle(node);
  if (node.status === "loading") {
    return (
      <div className="flex h-full flex-col justify-between">
        <span className="truncate text-[13px] font-medium text-fg-2">{title}</span>
        <div className="h-6 w-24 animate-pulse rounded bg-sunken motion-reduce:animate-none" />
      </div>
    );
  }
  if (node.errorCode === "restricted") {
    return (
      <div className="flex h-full flex-col justify-between">
        <span className="truncate text-[13px] font-medium text-fg-2">{title}</span>
        <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-fg-3">
          <LockIcon className="size-3.5 shrink-0" aria-hidden="true" />
          <span>Restricted</span>
        </div>
      </div>
    );
  }
  return (
    <div className="flex h-full flex-col justify-between gap-1">
      <div className="flex items-start justify-between gap-2">
        <span className="truncate text-[13px] font-medium text-fg-2">{title}</span>
        <button
          type="button"
          data-node-interactive="true"
          onClick={onRetry}
          className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium text-fg-2 outline-none hover:bg-hover hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring"
        >
          <RotateCwIcon className="size-3" aria-hidden="true" />
          Retry
        </button>
      </div>
      <p className="line-clamp-2 text-xs leading-snug text-bad">
        {node.errorMessage ?? "Couldn’t load branch."}
      </p>
    </div>
  );
}

function NodeTitleButton({
  node,
  parent,
  sparkline,
  onSelectNode,
  onRequestSparkline,
}: {
  readonly node: ResolvedDriverNode;
  readonly parent?: ResolvedDriverNode | undefined;
  readonly sparkline?: DriverDatasetState | undefined;
  readonly onSelectNode: (nodeId: string) => void;
  readonly onRequestSparkline: (dataset: string) => void;
}): ReactNode {
  const title = nodeTitle(node);
  return (
    <NodeHoverCard
      node={node}
      parent={parent}
      sparkline={sparkline}
      onRequestSparkline={onRequestSparkline}
      trigger={
        <button
          type="button"
          data-node-interactive="true"
          onClick={() => {
            onSelectNode(node.id);
          }}
          className="min-w-0 flex-1 cursor-help rounded-sm text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
        >
          <div className="flex items-center gap-1.5">
            {node.node.sign === "subtract" ? (
              <span
                title="Subtracted from parent"
                className="inline-flex size-4 shrink-0 items-center justify-center rounded bg-sunken text-fg-2"
              >
                <MinusIcon className="size-2.5" strokeWidth={2.5} aria-hidden="true" />
              </span>
            ) : null}
            <span className="truncate text-[13px] leading-snug font-medium text-fg-2 group-hover/node:text-foreground">
              {title}
            </span>
          </div>
          {node.node.subtitle !== undefined ? (
            <p className="mt-0.5 truncate text-xs leading-tight text-fg-3">{node.node.subtitle}</p>
          ) : null}
        </button>
      }
    />
  );
}

function AskNodeButton({
  title,
  isSelected,
  onAskAbout,
}: {
  readonly title: string;
  readonly isSelected: boolean;
  readonly onAskAbout: () => void;
}): ReactNode {
  return (
    <button
      type="button"
      data-node-interactive="true"
      data-export-hidden="true"
      aria-label={`Ask about ${title}`}
      title="Ask about this"
      onClick={onAskAbout}
      className={cn(
        "flex size-6 shrink-0 items-center justify-center rounded-md text-fg-3 opacity-0 outline-none transition-opacity duration-150 group-hover/node:opacity-100 group-focus-within/node:opacity-100 hover:bg-hover hover:text-foreground focus-visible:opacity-100 focus-visible:ring-[3px] focus-visible:ring-ring motion-reduce:transition-none",
        isSelected && "opacity-100",
      )}
    >
      <MessageCircleIcon className="size-3.5" aria-hidden="true" />
    </button>
  );
}

function RootDeltaLine({ node }: { readonly node: ResolvedDriverNode }): ReactNode {
  const rootDelta = node.depth === 0 ? formatRootDelta(node) : undefined;
  if (rootDelta === undefined) {
    return null;
  }
  return (
    <div className="pt-0.5">
      <span
        title={formatRootExactDelta(node)}
        className="block truncate text-xs text-fg-3 tabular-nums"
      >
        {`${rootDelta} vs prior period`}
      </span>
    </div>
  );
}

interface ReadyCardBodyProps {
  readonly node: ResolvedDriverNode;
  readonly parent?: ResolvedDriverNode | undefined;
  readonly isSelected: boolean;
  readonly sparkline?: DriverDatasetState | undefined;
  readonly onSelectNode: (nodeId: string) => void;
  readonly onRequestSparkline: (dataset: string) => void;
  readonly onAskAbout?: (() => void) | undefined;
  readonly splitControl?: SplitControl | undefined;
}

function ReadyCardBody(props: ReadyCardBodyProps): ReactNode {
  const { node, parent, isSelected, sparkline, onSelectNode, onRequestSparkline } = props;
  const { onAskAbout, splitControl } = props;
  const title = nodeTitle(node);
  const displayValue = formatNodeValue(node);
  const exactValue = formatNodeExactValue(node);
  return (
    <>
      <div className="flex items-start justify-between gap-1.5">
        <NodeTitleButton
          node={node}
          parent={parent}
          sparkline={sparkline}
          onSelectNode={onSelectNode}
          onRequestSparkline={onRequestSparkline}
        />
        {splitControl === undefined && onAskAbout === undefined ? null : (
          <div className="flex shrink-0 items-center gap-0.5">
            {splitControl === undefined ? null : (
              <SplitNodeMenu title={title} isSelected={isSelected} control={splitControl} />
            )}
            {onAskAbout === undefined ? null : (
              <AskNodeButton title={title} isSelected={isSelected} onAskAbout={onAskAbout} />
            )}
          </div>
        )}
      </div>

      <div className="flex min-w-0 items-center justify-between gap-2">
        <FitValue
          text={displayValue}
          baseSize={20}
          title={exactValue}
          className="flex-1 text-[20px] leading-none font-bold tracking-tight text-foreground tabular-nums"
        >
          {displayValue}
        </FitValue>
        <ChangeBadge node={node} />
      </div>

      <RootDeltaLine node={node} />
    </>
  );
}

function ActiveSplitBadge({
  title,
  dimensionTitle,
  onClear,
}: {
  readonly title: string;
  readonly dimensionTitle: string;
  readonly onClear: () => void;
}): ReactNode {
  return (
    <div
      data-export-hidden="true"
      data-node-interactive="true"
      className="absolute -bottom-2.5 left-3 z-10 inline-flex h-5 max-w-[calc(100%-24px)] items-center gap-1 rounded-full border border-line-strong bg-card px-2 text-xs font-medium text-fg-2 shadow-card"
    >
      <span className="truncate">{`Split: ${dimensionTitle}`}</span>
      <button
        type="button"
        aria-label={`Clear split on ${title}`}
        title="Remove split"
        onClick={onClear}
        className="flex size-3.5 shrink-0 items-center justify-center rounded-full text-fg-3 outline-none hover:bg-hover hover:text-foreground focus-visible:ring-[2px] focus-visible:ring-ring"
      >
        <XIcon className="size-2.5" aria-hidden="true" />
      </button>
    </div>
  );
}

export function NodeCard(props: NodeCardProps): ReactNode {
  const {
    node,
    parent,
    surface,
    width,
    height,
    isSelected,
    isExpanded,
    sparkline,
    onSelectNode,
    onToggleExpand,
    onRetryDataset,
    onRequestSparkline,
    onAskAbout,
    splitControl,
  } = props;

  return (
    <div className="group/node relative select-none rounded-card" style={{ width, height }}>
      <div
        className={cn(
          "relative flex h-full w-full flex-col justify-between overflow-hidden rounded-card px-3.5 py-2.5 transition-[box-shadow,border-color] duration-150 motion-reduce:transition-none",
          surfaceClass(surface, isSelected),
        )}
      >
        {node.status === "ready" ? (
          <ReadyCardBody
            node={node}
            parent={parent}
            isSelected={isSelected}
            sparkline={sparkline}
            onSelectNode={onSelectNode}
            onRequestSparkline={onRequestSparkline}
            onAskAbout={onAskAbout}
            splitControl={splitControl}
          />
        ) : (
          <NonReadyBody
            node={node}
            onRetry={() => {
              onRetryDataset(node.node.dataset);
            }}
          />
        )}
      </div>

      {splitControl?.active !== undefined ? (
        <ActiveSplitBadge
          title={nodeTitle(node)}
          dimensionTitle={splitControl.active.dimensionTitle}
          onClear={splitControl.onClearSplit}
        />
      ) : null}
      <BranchToggle node={node} isExpanded={isExpanded} onToggleExpand={onToggleExpand} />
    </div>
  );
}
