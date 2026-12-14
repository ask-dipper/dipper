// Bottom inspector bar shown when a lineage card is selected.
import type { LineageNode } from "@dipper/core/browser";
import { CrosshairIcon, ExternalLinkIcon, XIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../../../vendor/shadcn/utils.ts";
import type { Clock } from "../../../data/clock.ts";
import { sinceText } from "../../../data/when.ts";
import { isTechnicalName, LayerIcon, layerShortLabel, openActionLabel } from "./lineage-labels.tsx";

interface LineageInspectorProps {
  readonly node: LineageNode;
  readonly focusId: string;
  readonly upstreamCount: number;
  readonly downstreamCount: number;
  readonly dagsterConnected: boolean;
  readonly showFreshness: boolean;
  readonly clock: Clock | undefined;
  readonly onFocus: (node: LineageNode) => void;
  readonly onOpen: (node: LineageNode) => void;
  readonly onClose: () => void;
}

function dagsterChipText(node: LineageNode, clock: Clock | undefined): string | undefined {
  if (node.dagster === undefined) {
    return undefined;
  }
  const built =
    node.dagster.lastBuiltAt !== undefined && clock !== undefined
      ? sinceText(node.dagster.lastBuiltAt, clock.now, clock.timezone)
      : undefined;
  const parts = [node.dagster.job, built].filter((part): part is string => part !== undefined);
  return parts.length > 0 ? parts.join(" · ") : node.dagster.key;
}

// "Cube · Cube" and "Intermediate · dbt Intermediate" say the kind twice, so the group shows only
// when it adds something.
function kindText(node: LineageNode): string {
  const kind = layerShortLabel(node);
  return node.group.toLowerCase().includes(kind.toLowerCase()) ? kind : `${kind} · ${node.group}`;
}

function HealthPill({
  node,
  showFreshness,
}: {
  readonly node: LineageNode;
  readonly showFreshness: boolean;
}): ReactNode {
  if (!showFreshness || node.freshness === undefined || node.freshness.status === "fresh") {
    return null;
  }
  const isFailed = node.freshness.status === "failed";
  const label = node.freshness.note ?? (isFailed ? "Last run failed" : "Source behind");
  return (
    <span
      className={cn(
        "rounded-full px-2 py-0.5 text-[11px] font-semibold",
        isFailed ? "bg-bad-bg text-bad" : "bg-warning-bg text-warning",
      )}
    >
      {label}
    </span>
  );
}

function InspectorDetails({
  node,
  upstreamCount,
  downstreamCount,
  dagsterText,
  showFreshness,
}: {
  readonly node: LineageNode;
  readonly upstreamCount: number;
  readonly downstreamCount: number;
  readonly dagsterText: string | undefined;
  readonly showFreshness: boolean;
}): ReactNode {
  return (
    <div className="min-w-0 flex-1">
      <div className="flex flex-wrap items-center gap-2">
        <LayerIcon layer={node.layer} consumerKind={node.consumerKind} className="text-fg-2" />
        <span
          className={cn(
            "text-[13px] font-semibold text-foreground",
            isTechnicalName(node.layer) ? "font-mono" : "",
          )}
        >
          {node.title}
        </span>
        <span className="text-[12.5px] text-fg-3">{kindText(node)}</span>
        {dagsterText === undefined ? null : (
          <span className="rounded-chip bg-sunken px-2 py-0.5 font-mono text-[11px] text-fg-2 tabular-nums">
            {dagsterText}
          </span>
        )}
        <HealthPill node={node} showFreshness={showFreshness} />
      </div>
      {node.description === undefined ? null : (
        <p className="mt-1 truncate text-[12.5px] text-fg-2">{node.description}</p>
      )}
      <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[12.5px] text-fg-3">
        <span>
          Built from: <strong className="font-medium text-foreground">{upstreamCount}</strong>
        </span>
        <span>
          Used by: <strong className="font-medium text-foreground">{downstreamCount}</strong>
        </span>
      </div>
    </div>
  );
}

function InspectorActions({
  node,
  canFocus,
  canOpen,
  onFocus,
  onOpen,
  onClose,
}: {
  readonly node: LineageNode;
  readonly canFocus: boolean;
  readonly canOpen: boolean;
  readonly onFocus: (node: LineageNode) => void;
  readonly onOpen: (node: LineageNode) => void;
  readonly onClose: () => void;
}): ReactNode {
  return (
    <div className="flex shrink-0 items-center gap-2">
      {canFocus ? (
        <button
          type="button"
          onClick={() => {
            onFocus(node);
          }}
          className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-[12.5px] font-medium text-primary-foreground outline-none hover:opacity-90 focus-visible:ring-[3px] focus-visible:ring-ring"
        >
          <CrosshairIcon className="size-3.5" aria-hidden="true" />
          <span>Focus here</span>
        </button>
      ) : null}
      {canOpen ? (
        <button
          type="button"
          onClick={() => {
            onOpen(node);
          }}
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-3 text-[12.5px] font-medium text-foreground outline-none hover:bg-hover focus-visible:ring-[3px] focus-visible:ring-ring"
        >
          <ExternalLinkIcon className="size-3.5 text-fg-3" aria-hidden="true" />
          <span>{openActionLabel(node)}</span>
        </button>
      ) : null}
      <button
        type="button"
        aria-label="Close details"
        onClick={onClose}
        className="flex size-8 items-center justify-center rounded-md text-fg-3 outline-none hover:bg-hover hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring"
      >
        <XIcon className="size-4" aria-hidden="true" />
      </button>
    </div>
  );
}

export function LineageInspector({
  node,
  focusId,
  upstreamCount,
  downstreamCount,
  dagsterConnected,
  showFreshness,
  clock,
  onFocus,
  onOpen,
  onClose,
}: LineageInspectorProps): ReactNode {
  const dagsterText = dagsterConnected ? dagsterChipText(node, clock) : undefined;
  const canFocus = node.id !== focusId && node.layer !== "consumer" && node.href !== undefined;
  const canOpen = node.href !== undefined;

  return (
    <div
      role="region"
      aria-label={`Selected: ${node.title}`}
      className="flex flex-wrap items-center justify-between gap-4 border-t border-border bg-card px-4 py-3"
    >
      <InspectorDetails
        node={node}
        upstreamCount={upstreamCount}
        downstreamCount={downstreamCount}
        dagsterText={dagsterText}
        showFreshness={showFreshness}
      />
      <InspectorActions
        node={node}
        canFocus={canFocus}
        canOpen={canOpen}
        onFocus={onFocus}
        onOpen={onOpen}
        onClose={onClose}
      />
    </div>
  );
}
