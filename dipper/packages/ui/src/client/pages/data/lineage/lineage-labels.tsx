// Shared layer icons, labels, and formatted footer strings for the Lineage explorer.
import type { LineageConsumerKind, LineageLayer, LineageNode } from "@dipper/core/browser";
import {
  RepeatIcon,
  BoxIcon,
  BrushCleaningIcon,
  DatabaseIcon,
  GitMergeIcon,
  HomeIcon,
  LayersIcon,
  LayoutGridIcon,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../../../vendor/shadcn/utils.ts";
import { formatAsOf } from "../../../data/as-of.ts";
import type { Clock } from "../../../data/clock.ts";
import { counted } from "../../../data/format.ts";
import { sinceText } from "../../../data/when.ts";

interface Kind {
  readonly Icon: LucideIcon;
  /** The short noun for the item. */
  readonly short: string;
  /** The button that opens the item on its own page. */
  readonly open: string;
  /** A consumer's line below its title. Other kinds count their columns. */
  readonly meta?: string;
}

/** Each layer, and each kind of consumer, which stands in for its layer. */
const KINDS: Readonly<Record<LineageLayer | LineageConsumerKind, Kind>> = {
  raw: { Icon: DatabaseIcon, short: "Raw", open: "Open in Raw tables" },
  staging: { Icon: BrushCleaningIcon, short: "Staging", open: "Open in Staging" },
  intermediate: { Icon: GitMergeIcon, short: "Intermediate", open: "Open in Staging" },
  model: { Icon: LayersIcon, short: "Model", open: "Open in Models" },
  cube: { Icon: BoxIcon, short: "Cube", open: "Open in Cubes" },
  consumer: { Icon: LayoutGridIcon, short: "App", open: "Open app", meta: "Consumer" },
  app: { Icon: LayoutGridIcon, short: "App", open: "Open app", meta: "Published app" },
  routine: { Icon: RepeatIcon, short: "Routine", open: "Open routine", meta: "Checks this data" },
  home: { Icon: HomeIcon, short: "Home", open: "Open Home", meta: "Home tiles" },
};

const RESOURCE_LABELS = { seed: "Seed", snapshot: "Snapshot", view: "View" };

interface KindProps {
  readonly layer: LineageLayer;
  readonly consumerKind?: LineageConsumerKind | undefined;
}

const kindOf = ({ layer, consumerKind }: KindProps): Kind =>
  KINDS[layer === "consumer" ? (consumerKind ?? layer) : layer];

interface Health {
  readonly word: string;
  /** What to say when the node gives no reason of its own. */
  readonly note: string;
  readonly border: string;
  readonly pill: string;
}

export const HEALTH: Readonly<Record<"failed" | "stale", Health>> = {
  failed: {
    word: "Failed",
    note: "Last run failed",
    border: "border-bad",
    pill: "bg-bad-bg text-bad",
  },
  stale: {
    word: "Stale",
    note: "Source behind",
    border: "border-warning",
    pill: "bg-warning-bg text-warning",
  },
};

/** What is wrong with the node's own data, or nothing when it is fresh or unknown. */
export function healthOf({ freshness }: LineageNode): Health | undefined {
  return freshness === undefined || freshness.status === "fresh"
    ? undefined
    : HEALTH[freshness.status];
}

/** How long ago `at` was, once both it and the clock are known. */
export const agoText = (at: string | undefined, clock: Clock | undefined): string | undefined =>
  at === undefined || clock === undefined ? undefined : sinceText(at, clock.now, clock.timezone);

/** Layer or consumer icon for a lineage node. */
export function LayerIcon({
  layer,
  consumerKind,
  className,
}: KindProps & { readonly className?: string }): ReactNode {
  const { Icon } = kindOf({ layer, consumerKind });
  return <Icon aria-hidden="true" className={cn("size-3.5 shrink-0", className)} />;
}

/** Short noun for a lineage node's layer or resource type. */
export function layerShortLabel(node: LineageNode): string {
  return node.layer === "consumer" || node.resource === undefined
    ? kindOf(node).short
    : RESOURCE_LABELS[node.resource];
}

/** Whether the node's layer uses a technical identifier (monospace font). */
export function isTechnicalName(layer: LineageLayer): boolean {
  return layer === "raw" || layer === "staging" || layer === "intermediate" || layer === "model";
}

/** Button label for opening the node in its native Dipper page. */
export const openActionLabel = (node: LineageNode): string => kindOf(node).open;

function cubeFooterText(node: LineageNode, clock: Clock | undefined): string {
  const parts: string[] = [];
  if (node.freshness?.at !== undefined && clock !== undefined) {
    parts.push(`As of ${formatAsOf(node.freshness.at, clock.timezone, clock.now)}`);
  }
  if (node.columnCount !== undefined) {
    parts.push(counted(node.columnCount, "column"));
  }
  return parts.length > 0 ? parts.join(" · ") : "Cube";
}

/** Concise metadata line shown below a lineage card's title. */
export function nodeFooterText(node: LineageNode, clock: Clock | undefined): string {
  const built = agoText(node.dagster?.lastBuiltAt, clock);
  if (built !== undefined) {
    const rows = node.dagster?.rowCount;
    if (rows === undefined) {
      return built;
    }
    // A raw table's count is what its last load wrote, which can be a few rows of a large table.
    const loaded = node.layer === "raw" ? " loaded" : "";
    return `${built} · ${counted(rows, "row")}${loaded}`;
  }
  if (node.layer === "cube") {
    return cubeFooterText(node, clock);
  }
  return (
    kindOf(node).meta ??
    (node.columnCount === undefined ? layerShortLabel(node) : counted(node.columnCount, "column"))
  );
}
