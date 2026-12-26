// Lazy-loaded hover diagnostic card for a driver tree node: description, optional sparkline,
// prior period comparison, and honest attribution summary.
import {
  type DriverDatasetState,
  type DriverImpactUnits,
  type ResolvedDriverNode,
  driverNodeTitle,
} from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "../../../../vendor/shadcn/hover-card.tsx";
import { datesLabel } from "../../../data/periods.ts";
import { numbersOf } from "../../dataset.ts";
import { useMetrics } from "../../metric-card.tsx";
import { Sparkline } from "../../sparkline.tsx";
import { cardAmount, formatSignedDelta, formatWithFormat, resolvedImpactUnits } from "./format.ts";

export interface NodeHoverCardProps {
  readonly node: ResolvedDriverNode;
  readonly parent?: ResolvedDriverNode | undefined;
  readonly root: ResolvedDriverNode;
  readonly impactUnits?: DriverImpactUnits | undefined;
  readonly suppressed?: boolean | undefined;
  readonly trigger: ReactNode;
  readonly sparkline?: DriverDatasetState | undefined;
  readonly onRequestSparkline: (dataset: string) => void;
}

const wantsTrend = (node: ResolvedDriverNode): boolean =>
  node.isSynthetic !== true && node.node.sparkline === true;

function SparklineSection({
  field,
  sparkline,
}: {
  readonly field: string;
  readonly sparkline: DriverDatasetState | undefined;
}): ReactNode {
  if (sparkline === undefined || sparkline.status === "loading") {
    return (
      <div className="flex h-11 items-center rounded-chip bg-sunken px-2.5 text-caption text-fg-3">
        Loading trend…
      </div>
    );
  }
  if (sparkline.status === "error") {
    return <p className="text-caption text-fg-3">{sparkline.message}</p>;
  }
  const { current, comparison } = sparkline.result;
  const now = numbersOf(current.rows, field);
  if (now.length < 2) {
    return <p className="text-caption text-fg-3">Not enough buckets for a trend line.</p>;
  }
  const previous = numbersOf(comparison?.rows ?? [], field);
  return (
    <div className="pt-0.5">
      <div data-slot="sparkline" className="h-11 w-full">
        <Sparkline current={now} previous={previous} className="h-11" />
      </div>
      <div className="mt-1 flex items-center justify-between text-caption text-fg-3 tabular-nums">
        <span>{datesLabel(current.dates)}</span>
        {previous.length > 0 ? <span>Dashed: prior period</span> : null}
      </div>
    </div>
  );
}

function directionalSummary(node: ResolvedDriverNode, parent: ResolvedDriverNode): string {
  const own =
    node.delta === null
      ? ""
      : ` Its own change: ${formatSignedDelta(node.delta, node.column, node.format)}.`;
  return `Related to ${driverNodeTitle(parent)}, with no arithmetic between them, so it has no contribution amount.${own}`;
}

function rootImpactSummary(
  parent: ResolvedDriverNode,
  root: ResolvedDriverNode,
  delta: number,
  rootDelta: number,
): string {
  const rootImpact = formatSignedDelta(rootDelta, root.column, root.format);
  const parentImpact = formatSignedDelta(delta, parent.column, parent.format);
  return `Contributed ${rootImpact} toward ${driverNodeTitle(root)} (${parentImpact} toward ${driverNodeTitle(parent)}).`;
}

function rootDeltaForSummary(
  node: ResolvedDriverNode,
  root: ResolvedDriverNode,
  impactUnits: DriverImpactUnits | undefined,
): number | undefined {
  const rootDelta = node.attribution?.rootDelta;
  if (
    node.depth <= 1 ||
    rootDelta === null ||
    rootDelta === undefined ||
    resolvedImpactUnits(root, impactUnits) !== "root"
  ) {
    return undefined;
  }
  return rootDelta;
}

function missingContribution(parent: ResolvedDriverNode): string {
  if (parent.prior === null) {
    return "Turn period comparison on to see variance attribution.";
  }
  const title = driverNodeTitle(parent);
  return parent.reconciliation?.status === "unreconciled"
    ? `The drivers don't match ${title} in one or both periods.`
    : `Dipper needs values for every driver in both periods to explain the change in ${title}.`;
}

function attributionSummary(
  node: ResolvedDriverNode,
  parent: ResolvedDriverNode | undefined,
  root: ResolvedDriverNode,
  impactUnits: DriverImpactUnits | undefined,
): string {
  if (node.depth === 0) {
    return node.delta === null
      ? "Comparison is off; each card shows its current share of its parent."
      : `Net period change: ${formatSignedDelta(node.delta, node.column, node.format)} vs prior period.`;
  }
  const attr = node.attribution;
  if (attr === undefined || parent === undefined) {
    return "Selected node in this decomposition.";
  }
  if (attr.mode === "directional") {
    return directionalSummary(node, parent);
  }
  if (attr.delta === null) {
    return missingContribution(parent);
  }
  const rootDelta = rootDeltaForSummary(node, root, impactUnits);
  if (rootDelta !== undefined) {
    return rootImpactSummary(parent, root, attr.delta, rootDelta);
  }
  return `Contributed ${formatSignedDelta(attr.delta, parent.column, parent.format)} toward ${driverNodeTitle(parent)}.`;
}

function HoverCardBody({
  node,
  parent,
  root,
  impactUnits,
  sparkline,
}: Pick<NodeHoverCardProps, "node" | "parent" | "root" | "impactUnits" | "sparkline">): ReactNode {
  const metric = useMetrics().get(node.node.field);
  const title = driverNodeTitle(node);
  const description = metric?.description ?? node.node.subtitle;
  const exactCurrent = cardAmount(node, node.current)?.exact;
  return (
    <div className="flex flex-col gap-2.5 text-label">
      <div className="flex items-baseline justify-between gap-2">
        <p className="font-semibold text-foreground">{title}</p>
        {node.isSynthetic !== true ? (
          <span className="shrink-0 truncate text-caption text-fg-3">{node.node.field}</span>
        ) : null}
      </div>
      {description !== undefined ? (
        <p className="text-caption leading-snug text-fg-2">{description}</p>
      ) : null}
      {wantsTrend(node) ? <SparklineSection field={node.node.field} sparkline={sparkline} /> : null}
      <div className="flex flex-col gap-1 border-t border-border pt-2 text-caption">
        {exactCurrent !== undefined ? (
          <div className="flex items-center justify-between text-fg-2 tabular-nums">
            <span>Current period</span>
            <span className="font-medium text-foreground">{exactCurrent}</span>
          </div>
        ) : null}
        {node.prior !== null ? (
          <div className="flex items-center justify-between text-fg-2 tabular-nums">
            <span>Prior period</span>
            <span className="font-medium text-foreground">
              {formatWithFormat(node.prior, node.column, node.format)}
            </span>
          </div>
        ) : null}
        <p className="text-caption text-fg-2 tabular-nums">
          {attributionSummary(node, parent, root, impactUnits)}
        </p>
      </div>
    </div>
  );
}

export function NodeHoverCard(props: NodeHoverCardProps): ReactNode {
  const { node, parent, root, impactUnits, suppressed, trigger, sparkline, onRequestSparkline } =
    props;
  const [open, setOpen] = useState(false);

  if (suppressed === true && open) {
    setOpen(false);
  }

  const handleOpenChange = (nextOpen: boolean): void => {
    if (nextOpen && suppressed === true) {
      return;
    }
    setOpen(nextOpen);
    if (nextOpen && wantsTrend(node)) {
      onRequestSparkline(node.node.dataset);
    }
  };

  return (
    <HoverCard
      open={suppressed !== true && open}
      openDelay={300}
      closeDelay={80}
      onOpenChange={handleOpenChange}
    >
      <HoverCardTrigger asChild>{trigger}</HoverCardTrigger>
      <HoverCardContent
        side="top"
        align="start"
        sideOffset={10}
        className="z-50 w-80 rounded-control border border-border bg-popover p-3.5 text-popover-foreground shadow-pop"
      >
        <HoverCardBody
          node={node}
          parent={parent}
          root={root}
          impactUnits={impactUnits}
          sparkline={sparkline}
        />
      </HoverCardContent>
    </HoverCard>
  );
}
