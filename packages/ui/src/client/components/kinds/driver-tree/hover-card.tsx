// Lazy-loaded hover diagnostic card for a driver tree node: description, optional sparkline,
// prior period comparison, and honest attribution summary.
import type {
  DatasetResult,
  DriverDatasetState,
  DriverImpactUnits,
  ResolvedDriverNode,
} from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "../../../../vendor/shadcn/hover-card.tsx";
import { datesLabel } from "../../../data/periods.ts";
import { useMetrics } from "../../metric-card.tsx";
import { Sparkline } from "../../sparkline.tsx";
import {
  formatNodeExactValue,
  formatPriorValue,
  formatSignedDelta,
  nodeTitle,
  resolvedImpactUnits,
} from "./format.ts";

export interface NodeHoverCardProps {
  readonly node: ResolvedDriverNode;
  readonly parent?: ResolvedDriverNode | undefined;
  readonly root?: ResolvedDriverNode | undefined;
  readonly impactUnits?: DriverImpactUnits | undefined;
  readonly suppressed?: boolean | undefined;
  readonly trigger: ReactNode;
  readonly sparkline?: DriverDatasetState | undefined;
  readonly onRequestSparkline: (dataset: string) => void;
}

function numericSeries(
  rows: readonly Readonly<Record<string, unknown>>[],
  field: string,
): (number | null)[] {
  return rows.map((row) => {
    const val = row[field];
    return typeof val === "number" && Number.isFinite(val) ? val : null;
  });
}

function buildSparklineSeries(
  sparkline: DriverDatasetState | undefined,
  field: string,
):
  | {
      readonly current: (number | null)[];
      readonly previous: (number | null)[];
      readonly result: DatasetResult;
    }
  | undefined {
  if (sparkline?.status !== "ready") {
    return undefined;
  }
  return {
    current: numericSeries(sparkline.result.current.rows, field),
    previous: numericSeries(sparkline.result.comparison?.rows ?? [], field),
    result: sparkline.result,
  };
}

function SparklineSection({
  field,
  sparkline,
}: {
  readonly field: string;
  readonly sparkline: DriverDatasetState | undefined;
}): ReactNode {
  const series = buildSparklineSeries(sparkline, field);

  if (sparkline === undefined || sparkline.status === "loading") {
    return (
      <div className="flex h-11 items-center rounded-sm bg-sunken px-2.5 text-xs text-fg-3">
        Loading trend…
      </div>
    );
  }
  if (sparkline.status === "error") {
    return <p className="text-xs text-fg-3">{sparkline.message}</p>;
  }
  if (series === undefined || series.current.length < 2) {
    return <p className="text-xs text-fg-3">Not enough buckets for a trend line.</p>;
  }
  return <SparklineBody field={field} series={series} />;
}

function SparklineBody({
  series,
}: {
  readonly field: string;
  readonly series: {
    readonly current: (number | null)[];
    readonly previous: (number | null)[];
    readonly result: DatasetResult;
  };
}): ReactNode {
  return (
    <div className="pt-0.5">
      <div data-slot="sparkline" className="h-11 w-full">
        <Sparkline current={series.current} previous={series.previous} className="h-11" />
      </div>
      <div className="mt-1 flex items-center justify-between text-xs text-fg-3 tabular-nums">
        <span>{datesLabel(series.result.current.dates)}</span>
        {series.previous.length > 0 ? <span>Dashed: prior period</span> : null}
      </div>
    </div>
  );
}

function directionalSummary(
  node: ResolvedDriverNode,
  parent: ResolvedDriverNode,
  delta: number,
): string {
  const attr = node.attribution;
  const parentImpact = formatSignedDelta(delta, parent.column, parent.format);
  if (attr?.isEstimated === true) {
    const own =
      node.delta === null
        ? ""
        : ` (own change: ${formatSignedDelta(node.delta, node.column, node.format)})`;
    return `Estimated impact: ${parentImpact} toward ${nodeTitle(parent)}${own}.`;
  }
  return `Directional change: ${parentImpact} (parent: ${nodeTitle(parent)}).`;
}

function rootImpactSummary(
  node: ResolvedDriverNode,
  parent: ResolvedDriverNode,
  root: ResolvedDriverNode,
  delta: number,
  rootDelta: number,
): string {
  const rootImpact = formatSignedDelta(rootDelta, root.column, root.format);
  const parentImpact = formatSignedDelta(delta, parent.column, parent.format);
  const prefix =
    node.attribution?.isRootEstimated === true
      ? `Estimated impact: ≈${rootImpact}`
      : `Contributed ${rootImpact}`;
  return `${prefix} toward ${nodeTitle(root)} (${parentImpact} toward ${nodeTitle(parent)}).`;
}

function rootDeltaForSummary(
  node: ResolvedDriverNode,
  root: ResolvedDriverNode | undefined,
  impactUnits: DriverImpactUnits | undefined,
): number | undefined {
  const rootDelta = node.attribution?.rootDelta;
  if (
    root === undefined ||
    node.depth <= 1 ||
    rootDelta === null ||
    rootDelta === undefined ||
    resolvedImpactUnits(root, impactUnits) !== "root"
  ) {
    return undefined;
  }
  return rootDelta;
}

function attributionSummary(
  node: ResolvedDriverNode,
  parent?: ResolvedDriverNode,
  root?: ResolvedDriverNode,
  impactUnits?: DriverImpactUnits,
): string {
  if (node.depth === 0) {
    return node.delta === null
      ? "Comparison is off; edge pills show current share of parent."
      : `Net period change: ${formatSignedDelta(node.delta, node.column, node.format)} vs prior period.`;
  }
  const attr = node.attribution;
  if (attr === undefined || parent === undefined) {
    return "Selected node in this decomposition.";
  }
  if (attr.delta === null) {
    return "Turn period comparison on to see variance attribution.";
  }
  const rootDelta = rootDeltaForSummary(node, root, impactUnits);
  if (rootDelta !== undefined && root !== undefined) {
    return rootImpactSummary(node, parent, root, attr.delta, rootDelta);
  }
  if (attr.mode === "directional") {
    return directionalSummary(node, parent, attr.delta);
  }
  return `Contributed ${formatSignedDelta(attr.delta, parent.column, parent.format)} toward ${nodeTitle(parent)}.`;
}

function HoverCardBody({
  node,
  parent,
  root,
  impactUnits,
  sparkline,
}: {
  readonly node: ResolvedDriverNode;
  readonly parent?: ResolvedDriverNode | undefined;
  readonly root?: ResolvedDriverNode | undefined;
  readonly impactUnits?: DriverImpactUnits | undefined;
  readonly sparkline?: DriverDatasetState | undefined;
}): ReactNode {
  const metric = useMetrics().get(node.node.field);
  const title = nodeTitle(node);
  const description = metric?.description ?? node.node.subtitle;
  const hasSparkline = node.isSynthetic !== true && node.node.sparkline === true;
  const exactCurrent = formatNodeExactValue(node);
  return (
    <div className="flex flex-col gap-2.5 text-[13px]">
      <div className="flex items-baseline justify-between gap-2">
        <p className="font-semibold text-foreground">{title}</p>
        {node.isSynthetic !== true ? (
          <span className="shrink-0 truncate text-xs text-fg-3">{node.node.field}</span>
        ) : null}
      </div>
      {description !== undefined ? (
        <p className="text-[12.5px] leading-snug text-fg-2">{description}</p>
      ) : null}
      {hasSparkline ? <SparklineSection field={node.node.field} sparkline={sparkline} /> : null}
      <div className="flex flex-col gap-1 border-t border-border pt-2 text-[12px]">
        {exactCurrent !== undefined ? (
          <div className="flex items-center justify-between text-fg-2 tabular-nums">
            <span>Current period</span>
            <span className="font-medium text-foreground">{exactCurrent}</span>
          </div>
        ) : null}
        {node.prior !== null ? (
          <div className="flex items-center justify-between text-fg-2 tabular-nums">
            <span>Prior period</span>
            <span className="font-medium text-foreground">{formatPriorValue(node)}</span>
          </div>
        ) : null}
        <p className="text-[12px] text-fg-2 tabular-nums">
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
  const hasSparkline = node.isSynthetic !== true && node.node.sparkline === true;

  if (suppressed === true && open) {
    setOpen(false);
  }

  const handleOpenChange = (nextOpen: boolean): void => {
    if (nextOpen && suppressed === true) {
      return;
    }
    setOpen(nextOpen);
    if (nextOpen && hasSparkline) {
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
