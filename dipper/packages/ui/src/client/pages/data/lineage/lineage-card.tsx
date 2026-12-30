// Hover-free node card in the Layered Columns lineage explorer. Click selects for inspection and
// highlights its trace; double-click refocuses the explorer on that node.
import type { LineageNode } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { cn } from "../../../../vendor/shadcn/utils.ts";
import {
  agoText,
  HEALTH,
  healthOf,
  isTechnicalName,
  LayerIcon,
  layerShortLabel,
  nodeFooterText,
} from "./lineage-labels.tsx";
import { cardBuilds } from "./build-words.ts";
import { readsBuilds } from "./builds.ts";
import type { Explorer } from "./use-explorer.ts";

interface CardProps {
  readonly node: LineageNode;
  readonly explorer: Explorer;
}

/** What a card's footer says in place of its usual line. With no pill it is plain text. */
interface Badge {
  readonly text: string;
  readonly pill?: string;
  readonly share?: number;
}

function badgeOf({ node, explorer }: CardProps): Badge | undefined {
  const { show, index, clock, staleness } = explorer;
  if (readsBuilds(show)) {
    const said = cardBuilds(node, show, index, clock);
    // A table built a minute ago from old data is no fresher for it.
    const behind = show === "refresh" && said?.pill === undefined && staleness.nodeIds.has(node.id);
    return behind
      ? { text: `${said?.text ?? "Builds unknown"} · old input`, ...HEALTH_PILL }
      : said;
  }
  return healthBadgeOf({ node, explorer });
}

const HEALTH_PILL = { pill: HEALTH.stale.pill };

function healthBadgeOf({ node, explorer }: CardProps): Badge | undefined {
  if (!explorer.showFreshness) {
    return undefined;
  }
  const health = healthOf(node);
  if (health === undefined) {
    const { pill } = HEALTH.stale;
    return explorer.staleness.nodeIds.has(node.id) ? { text: "Stale input", pill } : undefined;
  }
  const when = agoText(node.freshness?.at, explorer.clock);
  return {
    text: when === undefined ? health.word : `${health.word} · ${when}`,
    pill: health.pill,
  };
}

// Health keeps its border when a card is the focus or selected, so inspecting a stale source never
// hides that it is stale. The focus and the selection are Ink, never the accent, which marks
// keyboard focus.
function cardStateClass({ node, explorer }: CardProps): string {
  const isSelected = node.id === explorer.selectedId;
  const health = explorer.showFreshness ? healthOf(node) : undefined;
  const picked = isSelected || node.id === explorer.focusId;
  return cn(
    health?.border ?? (picked ? "border-foreground" : "border-border"),
    isSelected ? "bg-selected" : "bg-card",
    explorer.trace.nodeIds.has(node.id) ? "opacity-100" : "opacity-55",
  );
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

function cardLabel(node: LineageNode, isFocus: boolean, badge: Badge | undefined): string {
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
        "flex min-w-0 text-label font-semibold text-foreground",
        technical ? "font-mono" : "",
      )}
    >
      <span className="truncate">{head}</span>
      {tail === "" ? null : <span className="shrink-0">{tail}</span>}
    </span>
  );
}

function CardFooter({
  node,
  explorer,
  badge,
}: CardProps & { readonly badge: Badge | undefined }): ReactNode {
  return (
    <div className="mt-1 flex w-full min-w-0 items-center justify-between gap-1.5 text-badge text-fg-3">
      {badge === undefined ? (
        <span className="truncate tabular-nums">{nodeFooterText(node, explorer.clock)}</span>
      ) : (
        <span
          title={badge.text}
          className={cn(
            "truncate tabular-nums",
            badge.pill === undefined
              ? ""
              : cn("rounded-full px-1.5 py-0.5 text-badge font-semibold", badge.pill),
          )}
        >
          {badge.text}
        </span>
      )}

      {node.id === explorer.focusId ? (
        <span className="shrink-0 rounded-full bg-sunken px-1.5 py-0.5 text-badge font-semibold text-foreground">
          Focus
        </span>
      ) : null}
    </div>
  );
}

export function LineageCard({
  node,
  explorer,
  registerCard,
}: CardProps & {
  readonly registerCard: (id: string, el: HTMLElement | null) => void;
}): ReactNode {
  const badge = badgeOf({ node, explorer });
  const isFocus = node.id === explorer.focusId;
  return (
    <button
      type="button"
      aria-label={cardLabel(node, isFocus, badge)}
      aria-pressed={node.id === explorer.selectedId}
      aria-current={isFocus ? "true" : undefined}
      ref={(el) => {
        registerCard(node.id, el);
      }}
      onClick={() => {
        explorer.toggleSelect(node.id);
      }}
      onDoubleClick={() => {
        if (node.layer !== "consumer" && node.href !== undefined) {
          explorer.onFocusNode(node);
        }
      }}
      className={cn(
        "-outline-offset-3 flex w-full cursor-pointer flex-col rounded-md border px-2.5 py-2 text-left transition-opacity",
        cardStateClass({ node, explorer }),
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

      <CardFooter node={node} explorer={explorer} badge={badge} />
      {badge?.share === undefined ? null : (
        <span aria-hidden="true" className="mt-1.5 h-1 w-full rounded-full bg-sunken">
          <span
            className="block h-full rounded-full bg-info"
            style={{ width: `${String(Math.max(2, badge.share * 100))}%` }}
          />
        </span>
      )}
    </button>
  );
}
