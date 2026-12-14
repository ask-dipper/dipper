// Hover-free node card in the Layered Columns lineage explorer. Click selects for inspection and
// highlights its trace; double-click refocuses the explorer on that node.
import type { LineageNode } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { cn } from "../../../../vendor/shadcn/utils.ts";
import type { Clock } from "../../../data/clock.ts";
import { sinceText } from "../../../data/when.ts";
import { isTechnicalName, LayerIcon, layerShortLabel, nodeFooterText } from "./lineage-labels.tsx";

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

function healthBorderClass(showFreshness: boolean, node: LineageNode): string | undefined {
  if (!showFreshness) {
    return undefined;
  }
  if (node.freshness?.status === "failed") {
    return "border-bad";
  }
  return node.freshness?.status === "stale" ? "border-warning" : undefined;
}

// Health keeps its border when a card is the focus or selected, so inspecting a stale source never
// hides that it is stale. The focus and the selection are Ink, never the accent, which marks
// keyboard focus.
function cardStateClass(
  isFocus: boolean,
  isSelected: boolean,
  showFreshness: boolean,
  node: LineageNode,
): string {
  const health = healthBorderClass(showFreshness, node);
  const border = health ?? (isFocus || isSelected ? "border-foreground" : "border-border");
  return cn(border, isSelected ? "bg-selected" : "bg-card");
}

/** Splits a long identifier so the end that tells similar names apart always shows. */
function splitForTruncation(title: string): {
  readonly head: string;
  readonly tail: string;
} {
  const TAIL = 10;
  if (title.length <= TAIL * 2) {
    return { head: title, tail: "" };
  }
  return { head: title.slice(0, -TAIL), tail: title.slice(-TAIL) };
}

function cardLabel(node: LineageNode, isFocus: boolean, badge: HealthBadge | undefined): string {
  const parts = [node.title, layerShortLabel(node).toLowerCase()];
  if (badge !== undefined) {
    parts.push(badge.text);
  }
  if (isFocus) {
    parts.push("focus");
  }
  if (node.hasDraft === true) {
    parts.push("has an unpublished draft");
  }
  return parts.join(", ");
}

function CardTitle({ node }: { readonly node: LineageNode }): ReactNode {
  const technical = isTechnicalName(node.layer);
  const { head, tail } = technical
    ? splitForTruncation(node.title)
    : { head: node.title, tail: "" };
  return (
    <span
      title={node.title}
      className={cn(
        "flex min-w-0 text-[13px] font-semibold text-foreground",
        technical ? "font-mono" : "",
      )}
    >
      <span className="truncate">{head}</span>
      {tail === "" ? null : <span className="shrink-0">{tail}</span>}
    </span>
  );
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
            "rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums",
            badge.tone === "bad" ? "bg-bad-bg text-bad" : "bg-warning-bg text-warning",
          )}
        >
          {badge.text}
        </span>
      )}

      {isFocus ? (
        <span className="shrink-0 rounded-full bg-sunken px-1.5 py-0.5 text-[11px] font-semibold text-foreground">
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
      aria-label={cardLabel(node, isFocus, badge)}
      aria-pressed={isSelected}
      aria-current={isFocus ? "true" : undefined}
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
        "flex w-full cursor-pointer flex-col rounded-md border px-2.5 py-2 text-left outline-none transition-opacity duration-150 focus-visible:ring-[2px] focus-visible:ring-ring",
        cardStateClass(isFocus, isSelected, showFreshness, node),
        isDimmed ? "opacity-55" : "opacity-100",
      )}
    >
      <div className="flex w-full min-w-0 items-center gap-1.5">
        <LayerIcon
          layer={node.layer}
          consumerKind={node.consumerKind}
          className={isFocus ? "text-foreground" : "text-fg-3"}
        />
        <CardTitle node={node} />
        {node.hasDraft === true ? (
          <span
            aria-hidden="true"
            title="Has an unpublished draft"
            className="size-1.5 shrink-0 rounded-full bg-warning"
          />
        ) : null}
      </div>

      <CardFooter badge={badge} node={node} clock={clock} isFocus={isFocus} />
    </button>
  );
}
