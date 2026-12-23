// Shared layer icons, labels, and formatted footer strings for the Lineage explorer.
import type { LineageConsumerKind, LineageLayer, LineageNode } from "@dipper/core/browser";
import {
  BellIcon,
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

interface Looks {
  readonly Icon: LucideIcon;
  readonly label: string;
  readonly open: string;
}

const LAYERS: Readonly<Record<LineageLayer, Looks>> = {
  raw: { Icon: DatabaseIcon, label: "Raw", open: "Open in Raw tables" },
  staging: { Icon: BrushCleaningIcon, label: "Staging", open: "Open in Staging" },
  intermediate: { Icon: GitMergeIcon, label: "Intermediate", open: "Open in Staging" },
  model: { Icon: LayersIcon, label: "Model", open: "Open in Models" },
  cube: { Icon: BoxIcon, label: "Cube", open: "Open in Cubes" },
  consumer: { Icon: LayoutGridIcon, label: "App", open: "Open app" },
};

const CONSUMERS: Readonly<Record<LineageConsumerKind, Looks & { readonly meta: string }>> = {
  app: { Icon: LayoutGridIcon, label: "App", open: "Open app", meta: "Published app" },
  alert: { Icon: BellIcon, label: "Alert", open: "Open alert", meta: "Scheduled alert" },
  home: { Icon: HomeIcon, label: "Home", open: "Open Home", meta: "Home tiles" },
};

const RESOURCE_LABELS: Readonly<Record<NonNullable<LineageNode["resource"]>, string>> = {
  seed: "Seed",
  snapshot: "Snapshot",
  view: "View",
};

interface Kind {
  readonly layer: LineageLayer;
  readonly consumerKind?: LineageConsumerKind | undefined;
}

const looksOf = ({ layer, consumerKind }: Kind): Looks =>
  layer === "consumer" && consumerKind !== undefined ? CONSUMERS[consumerKind] : LAYERS[layer];

/** Layer or consumer icon for a lineage node. */
export function LayerIcon({
  layer,
  consumerKind,
  className,
}: Kind & { readonly className?: string | undefined }): ReactNode {
  const { Icon } = looksOf({ layer, consumerKind });
  return <Icon aria-hidden="true" className={cn("size-3.5 shrink-0", className)} />;
}

/** Short noun for a lineage node: its resource type when it has one, or its layer. */
export const layerShortLabel = (node: LineageNode): string =>
  node.resource === undefined ? looksOf(node).label : RESOURCE_LABELS[node.resource];

/** Whether the node's layer uses a technical identifier (monospace font). */
export function isTechnicalName(layer: LineageLayer): boolean {
  return layer === "raw" || layer === "staging" || layer === "intermediate" || layer === "model";
}

/** Button label for opening the node in its native Dipper page. */
export const openActionLabel = (node: LineageNode): string => looksOf(node).open;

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
  if (node.dagster?.lastBuiltAt !== undefined && clock !== undefined) {
    const built = sinceText(node.dagster.lastBuiltAt, clock.now, clock.timezone);
    return node.dagster.rowCount === undefined
      ? built
      : `${built} · ${counted(node.dagster.rowCount, "row")}`;
  }
  if (node.layer === "cube") {
    return cubeFooterText(node, clock);
  }
  if (node.layer === "consumer") {
    return node.consumerKind === undefined ? "Consumer" : CONSUMERS[node.consumerKind].meta;
  }
  return node.columnCount === undefined
    ? layerShortLabel(node)
    : counted(node.columnCount, "column");
}
