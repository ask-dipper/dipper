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

const LAYER_ICONS: Readonly<Record<LineageLayer, LucideIcon>> = {
  raw: DatabaseIcon,
  staging: BrushCleaningIcon,
  intermediate: GitMergeIcon,
  model: LayersIcon,
  cube: BoxIcon,
  consumer: LayoutGridIcon,
};

const CONSUMER_ICONS: Readonly<Record<LineageConsumerKind, LucideIcon>> = {
  app: LayoutGridIcon,
  alert: BellIcon,
  home: HomeIcon,
};

const LAYER_SHORT_LABELS: Readonly<Record<LineageLayer, string>> = {
  raw: "Raw",
  staging: "Staging",
  intermediate: "Intermediate",
  model: "Model",
  cube: "Cube",
  consumer: "App",
};

const OPEN_LABELS: Readonly<Record<LineageLayer, string>> = {
  raw: "Open in Raw tables",
  staging: "Open in Staging",
  intermediate: "Open in Staging",
  model: "Open in Models",
  cube: "Open in Cubes",
  consumer: "Open app",
};

const CONSUMER_LABELS: Readonly<Record<LineageConsumerKind, string>> = {
  app: "App",
  alert: "Alert",
  home: "Home",
};

const CONSUMER_OPEN_LABELS: Readonly<Record<LineageConsumerKind, string>> = {
  app: "Open app",
  alert: "Open alert",
  home: "Open Home",
};

const CONSUMER_META: Readonly<Record<LineageConsumerKind, string>> = {
  app: "Published app",
  alert: "Scheduled alert",
  home: "Home tiles",
};

/** Layer or consumer icon for a lineage node. */
export function LayerIcon({
  layer,
  consumerKind,
  className,
}: {
  readonly layer: LineageLayer;
  readonly consumerKind?: LineageConsumerKind | undefined;
  readonly className?: string | undefined;
}): ReactNode {
  const Icon =
    layer === "consumer" && consumerKind !== undefined
      ? CONSUMER_ICONS[consumerKind]
      : LAYER_ICONS[layer];
  return <Icon aria-hidden="true" className={cn("size-3.5 shrink-0", className)} />;
}

/** Short noun for a lineage node's layer or resource type. */
export function layerShortLabel(
  node: Pick<LineageNode, "layer" | "consumerKind" | "resource">,
): string {
  if (node.layer === "consumer" && node.consumerKind !== undefined) {
    return CONSUMER_LABELS[node.consumerKind];
  }
  if (node.resource === "seed") {
    return "Seed";
  }
  if (node.resource === "snapshot") {
    return "Snapshot";
  }
  if (node.resource === "view") {
    return "View";
  }
  return LAYER_SHORT_LABELS[node.layer];
}

/** Whether the node's layer uses a technical identifier (monospace font). */
export function isTechnicalName(layer: LineageLayer): boolean {
  return layer === "raw" || layer === "staging" || layer === "intermediate" || layer === "model";
}

/** Button label for opening the node in its native Dipper page. */
export function openActionLabel(node: Pick<LineageNode, "layer" | "consumerKind">): string {
  if (node.layer === "consumer" && node.consumerKind !== undefined) {
    return CONSUMER_OPEN_LABELS[node.consumerKind];
  }
  return OPEN_LABELS[node.layer];
}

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
    return node.consumerKind === undefined ? "Consumer" : CONSUMER_META[node.consumerKind];
  }
  return node.columnCount === undefined
    ? layerShortLabel(node)
    : counted(node.columnCount, "column");
}
