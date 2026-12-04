// Hover-free node card in the Layered Columns lineage explorer. Click selects for inspection and
// highlights its trace; double-click refocuses the explorer on that node.
import type { LineageNode } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { cn } from "../../../../vendor/shadcn/utils.ts";
import type { Clock } from "../../../data/clock.ts";
import { sinceText } from "../../../data/when.ts";
import { isTechnicalName, LayerIcon, nodeFooterText } from "./lineage-labels.tsx";

interface LineageCardProps {
  readonly node: LineageNode;
  readonly isFocus: boolean;
  readonly isSelected: boolean;
  readonly isDimmed: boolean;
  readonly showFreshness: boolean;
  readonly isDownstreamStale: boolean;
  readonly clock: Clock | undefined;
  readonly registerCard: (id: string, el: HTMLElement | null) => void;
  readonly onSelect: (id: string) => void;
  readonly onFocus: (node: LineageNode) => void;
}

interface HealthBadge {
  readonly text: string;
  readonly tone: "bad" | "warning";
}

function formatHealthTime(node: LineageNode, clock: Clock | undefined): string | undefined {
  const at = node.freshness?.at;
  if (at === undefined || clock === undefined) {
    return undefined;
  }
  return sinceText(at, clock.now, clock.timezone);
}

function healthBadgeOf(
  node: LineageNode,
  showFreshness: boolean,
  isDownstreamStale: boolean,
  clock: Clock | undefined,
): HealthBadge | undefined {
  if (!showFreshness) {
    return undefined;
  }
  const status = node.freshness?.status;
  const when = formatHealthTime(node, clock);
  if (status === "failed") {
    return { text: when === undefined ? "Failed" : `Failed · ${when}`, tone: "bad" };
  }
  if (status === "stale") {
    return { text: when === undefined ? "Stale" : `Stale · ${when}`, tone: "warning" };
  }
  return isDownstreamStale ? { text: "Stale input", tone: "warning" } : undefined;
}

function cardBorderClass(
  isFocus: boolean,
  isSelected: boolean,
  showFreshness: boolean,
  node: LineageNode,
): string {
  if (isFocus) {
    return "border-brand bg-selected/50 ring-1 ring-brand/30";
  }
  if (isSelected) {
    return "border-line-strong bg-selected/35";
  }
  if (showFreshness) {
    if (node.freshness?.status === "failed") {
      return "border-bad";
    }
    if (node.freshness?.status === "stale") {
      return "border-warning";
    }
  }
  return "border-border";
}

function CardFooter({
  badge,
  node,
  clock,
  isFocus,
}: {
  readonly badge: HealthBadge | undefined;
  readonly node: LineageNode;
  readonly clock: Clock | undefined;
  readonly isFocus: boolean;
}): ReactNode {
  return (
    <div className="mt-1 flex w-full min-w-0 items-center justify-between gap-1.5 text-[11px] text-fg-3">
      {badge === undefined ? (
        <span className="truncate tabular-nums">{nodeFooterText(node, clock)}</span>
      ) : (
        <span
          className={cn(
            "rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums",
            badge.tone === "bad" ? "bg-bad-bg text-bad" : "bg-warning-bg text-warning",
          )}
        >
          {badge.text}
        </span>
      )}

      {isFocus ? (
        <span className="shrink-0 rounded-full bg-brand-tint px-1.5 py-0.5 text-[10px] font-semibold text-brand-strong">
          Focus
        </span>
      ) : null}
    </div>
  );
}

export function LineageCard({
  node,
  isFocus,
  isSelected,
  isDimmed,
  showFreshness,
  isDownstreamStale,
  clock,
  registerCard,
  onSelect,
  onFocus,
}: LineageCardProps): ReactNode {
  const badge = healthBadgeOf(node, showFreshness, isDownstreamStale, clock);
  return (
    <button
      type="button"
      ref={(el) => {
        registerCard(node.id, el);
      }}
      onClick={() => {
        onSelect(node.id);
      }}
      onDoubleClick={() => {
        if (node.layer !== "consumer" && node.href !== undefined) {
          onFocus(node);
        }
      }}
      className={cn(
        "flex w-full flex-col rounded-md border bg-card px-2.5 py-2 text-left shadow-card outline-none transition-opacity duration-150 focus-visible:ring-[2px] focus-visible:ring-ring",
        cardBorderClass(isFocus, isSelected, showFreshness, node),
        isDimmed ? "opacity-35" : "opacity-100",
      )}
    >
      <div className="flex w-full min-w-0 items-center gap-1.5">
        <LayerIcon
          layer={node.layer}
          consumerKind={node.consumerKind}
          className={isFocus ? "text-brand-strong" : "text-fg-3"}
        />
        <span
          className={cn(
            "truncate text-[12px] font-semibold text-foreground",
            isTechnicalName(node.layer) ? "font-mono text-[11.5px]" : "",
          )}
        >
          {node.title}
        </span>
        {node.hasDraft === true ? (
          <span
            aria-label="Draft"
            title="Has unpublished draft"
            className="size-1.5 shrink-0 rounded-full bg-warning"
          />
        ) : null}
      </div>

      <CardFooter badge={badge} node={node} clock={clock} isFocus={isFocus} />
    </button>
  );
}
