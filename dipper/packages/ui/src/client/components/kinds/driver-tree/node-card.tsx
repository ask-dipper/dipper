// Driver tree node card: title on up to two lines, optional subtitle, figure, sentiment badge
// paired with a directional arrow, the node's contribution as an amount and a bar (the root shows
// its own change instead), and a branch expand toggle.
import {
  type DriverDatasetState,
  type DriverImpactUnits,
  type ResolvedDriverNode,
  driverNodeTitle,
} from "@dipper/core/browser";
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
  cardAmount,
  cardImpact,
  type CardImpact,
  formatPctBadge,
  formatSignedDelta,
} from "./format.ts";
import { NodeHoverCard } from "./hover-card.tsx";
import type { TreeLayout } from "./layout.ts";
import { SplitNodeMenu, type SplitControl } from "./split-menu.tsx";

export type TreeSurface = "page" | "well";

/** What every card in one tree shares. */
export interface TreeCards {
  readonly root: ResolvedDriverNode;
  readonly impactUnits?: DriverImpactUnits | undefined;
  readonly suppressHover: boolean;
  readonly surface: TreeSurface;
  readonly onSelectNode: (nodeId: string) => void;
  readonly onToggleExpand: (nodeId: string) => void;
  readonly onRequestSparkline: (dataset: string) => void;
}

export interface NodeCardProps {
  readonly item: TreeLayout["nodes"][number];
  readonly tree: TreeCards;
  readonly isSelected: boolean;
  readonly isExpanded: boolean;
  readonly sparkline?: DriverDatasetState | undefined;
  readonly onRetry: () => void;
  readonly onAskAbout?: (() => void) | undefined;
  readonly splitControl?: SplitControl | undefined;
}

type ToneClasses = Readonly<Record<ResolvedDriverNode["sentiment"], string>>;

const TONE_CLASS: ToneClasses = {
  good: "bg-good-bg text-good",
  bad: "bg-bad-bg text-bad",
  neutral: "bg-neutral-bg text-neutral",
};
export const TONE_TEXT: ToneClasses = {
  good: "text-good",
  bad: "text-bad",
  neutral: "text-fg-2",
};
export const TONE_BAR: ToneClasses = {
  good: "bg-good",
  bad: "bg-bad",
  neutral: "bg-fg-3",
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
        "inline-flex h-5 shrink-0 items-center gap-0.5 rounded-full px-1.5 text-caption font-semibold tabular-nums",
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
  const title = driverNodeTitle(node);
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
          : "h-5 min-w-6 border-line-strong px-1.5 text-caption font-semibold text-fg-2 opacity-100 shadow-card hover:bg-hover hover:text-foreground",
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
  const title = driverNodeTitle(node);
  if (node.status === "loading") {
    return (
      <div className="flex h-full flex-col justify-between">
        <span className="truncate text-label font-medium text-fg-2">{title}</span>
        <div className="h-6 w-24 animate-pulse rounded-chip bg-sunken motion-reduce:animate-none" />
      </div>
    );
  }
  if (node.errorCode === "restricted") {
    return (
      <div className="flex h-full flex-col justify-between">
        <span className="truncate text-label font-medium text-fg-2">{title}</span>
        <div className="flex items-center gap-1.5 text-caption font-medium text-fg-3">
          <LockIcon className="size-3.5 shrink-0" aria-hidden="true" />
          <span>Restricted</span>
        </div>
      </div>
    );
  }
  return (
    <div className="flex h-full flex-col justify-between gap-1">
      <div className="flex items-start justify-between gap-2">
        <span className="truncate text-label font-medium text-fg-2">{title}</span>
        <button
          type="button"
          data-node-interactive="true"
          onClick={onRetry}
          className="inline-flex shrink-0 items-center gap-1 rounded-chip px-1.5 py-0.5 text-caption font-medium text-fg-2 outline-none hover:bg-hover hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring"
        >
          <RotateCwIcon className="size-3" aria-hidden="true" />
          Retry
        </button>
      </div>
      <p className="line-clamp-2 text-caption leading-snug text-bad">
        {node.errorMessage ?? "Couldn’t load branch."}
      </p>
    </div>
  );
}

function NodeTitleButton({
  node,
  onSelectNode,
}: {
  readonly node: ResolvedDriverNode;
  readonly onSelectNode: (nodeId: string) => void;
}): ReactNode {
  const title = driverNodeTitle(node);
  return (
    <button
      type="button"
      data-node-interactive="true"
      onClick={() => {
        onSelectNode(node.id);
      }}
      className="min-w-0 flex-1 cursor-pointer rounded-chip text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
    >
      <div className="flex items-center gap-1.5">
        {node.node.sign === "subtract" ? (
          <span
            title="Subtracted from parent"
            className="inline-flex size-4 shrink-0 items-center justify-center rounded-mark bg-sunken text-fg-2"
          >
            <MinusIcon className="size-2.5" strokeWidth={2.5} aria-hidden="true" />
          </span>
        ) : null}
        <span
          title={title}
          className={cn(
            "text-label leading-snug font-medium text-fg-2 group-hover/node:text-foreground",
            // The title and subtitle share two lines: a title alone may take both.
            node.node.subtitle === undefined ? "line-clamp-2" : "truncate",
          )}
        >
          {title}
        </span>
      </div>
      {node.node.subtitle !== undefined ? (
        <p
          title={node.node.subtitle}
          className="mt-0.5 truncate text-caption leading-tight text-fg-3"
        >
          {node.node.subtitle}
        </p>
      ) : null}
    </button>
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

function PriorLine({ node }: { readonly node: ResolvedDriverNode }): ReactNode {
  const prior = cardAmount(node, node.prior);
  if (prior === undefined) {
    return null;
  }
  const delta = node.depth === 0 ? cardAmount(node, node.delta, formatSignedDelta) : undefined;
  const say = (was: string, change: string | undefined): string =>
    change === undefined ? `was ${was}` : `was ${was} · ${change} vs prior period`;
  const shortened = prior.exact !== undefined || delta?.exact !== undefined;
  return (
    <div className="pt-0.5">
      <span
        title={shortened ? say(prior.exact ?? prior.text, delta?.exact) : undefined}
        className="block truncate text-caption text-fg-3 tabular-nums"
      >
        {say(prior.text, delta?.text)}
      </span>
    </div>
  );
}

/** What the node added to or took from the result, as an amount and a bar comparable across cards. */
function ImpactRow({ impact }: { readonly impact: CardImpact }): ReactNode {
  const fill = impact.share === null ? 0 : Math.max(0.02, impact.share);
  return (
    <div
      data-slot="driver-node-impact"
      className="mt-1.5 flex items-center gap-2.5 border-t border-border pt-1.5"
    >
      <span className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-sunken">
        <span
          className={cn("block h-full rounded-full", TONE_BAR[impact.sentiment])}
          style={{ width: `${String(Math.round(fill * 100))}%` }}
        />
      </span>
      <span
        className={cn(
          "shrink-0 text-caption tabular-nums",
          impact.emphasized ? "font-semibold" : "font-medium",
          TONE_TEXT[impact.sentiment],
        )}
      >
        {impact.label}
      </span>
    </div>
  );
}

type CardContentProps = NodeCardProps & { readonly impact?: CardImpact | undefined };

function ReadyCardBody(props: CardContentProps): ReactNode {
  const { impact, isSelected, onAskAbout, splitControl } = props;
  const { node } = props.item;
  const title = driverNodeTitle(node);
  const amount = cardAmount(node, node.current);
  const displayValue = amount?.text ?? "–";
  return (
    <>
      <div className="flex items-start justify-between gap-1.5">
        <NodeTitleButton node={node} onSelectNode={props.tree.onSelectNode} />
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
          title={amount?.exact}
          className="flex-1 text-headline leading-none font-bold tracking-tight text-foreground tabular-nums"
        >
          {displayValue}
        </FitValue>
        <ChangeBadge node={node} />
      </div>

      <PriorLine node={node} />
      {impact === undefined ? null : <ImpactRow impact={impact} />}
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
      className="absolute -bottom-2.5 left-3 z-10 inline-flex h-5 max-w-[calc(100%-24px)] items-center gap-1 rounded-full border border-line-strong bg-card px-2 text-caption font-medium text-fg-2 shadow-card"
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

function CardContent(props: CardContentProps): ReactNode {
  const { node } = props.item;
  return node.status === "ready" ? (
    <ReadyCardBody {...props} />
  ) : (
    <NonReadyBody node={node} onRetry={props.onRetry} />
  );
}

export function NodeCard(props: NodeCardProps): ReactNode {
  const { item, tree, isSelected, isExpanded, sparkline, splitControl } = props;
  const { node, parent, width, height } = item;
  const impact =
    parent === undefined || node.status !== "ready" ? undefined : cardImpact(parent, node, tree);
  const stepsBack = impact?.negligible === true && !isSelected;
  const cardSurface = (
    <div
      data-slot="driver-node-card"
      data-negligible={stepsBack ? "true" : undefined}
      className={cn(
        "relative flex h-full w-full flex-col justify-between overflow-hidden rounded-card px-3.5 py-2.5 transition-[box-shadow,border-color,opacity] duration-150 motion-reduce:transition-none",
        surfaceClass(tree.surface, isSelected),
        stepsBack
          ? "opacity-60 group-hover/node:opacity-100 group-focus-within/node:opacity-100"
          : "",
      )}
    >
      <CardContent {...props} impact={impact} />
    </div>
  );

  return (
    <div className="group/node relative select-none rounded-card" style={{ width, height }}>
      {node.status === "ready" ? (
        <NodeHoverCard
          node={node}
          parent={parent}
          root={tree.root}
          impactUnits={tree.impactUnits}
          suppressed={tree.suppressHover}
          sparkline={sparkline}
          onRequestSparkline={tree.onRequestSparkline}
          trigger={cardSurface}
        />
      ) : (
        cardSurface
      )}

      {splitControl?.active !== undefined ? (
        <ActiveSplitBadge
          title={driverNodeTitle(node)}
          dimensionTitle={splitControl.active.dimensionTitle}
          onClear={splitControl.onClearSplit}
        />
      ) : null}
      <BranchToggle node={node} isExpanded={isExpanded} onToggleExpand={tree.onToggleExpand} />
    </div>
  );
}
