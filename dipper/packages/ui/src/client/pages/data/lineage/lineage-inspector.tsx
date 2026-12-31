// Bottom inspector bar shown when a lineage card is selected.
import type { LineageNode } from "@dipper/core/browser";
import { CrosshairIcon, ExternalLinkIcon, XIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../../../vendor/shadcn/utils.ts";
import {
  agoText,
  healthOf,
  isTechnicalName,
  LayerIcon,
  layerShortLabel,
  openActionLabel,
} from "./lineage-labels.tsx";
import { BuildDetails } from "./build-details.tsx";
import { readsBuilds } from "./builds.ts";
import { RefreshRulePart } from "./refresh-rule.tsx";
import type { Explorer } from "./use-explorer.ts";

interface InspectorProps {
  readonly node: LineageNode;
  readonly explorer: Explorer;
}

function dagsterChipText({ node, explorer }: InspectorProps): string | undefined {
  if (!explorer.graph.dagsterConnected || node.dagster === undefined) {
    return undefined;
  }
  const { job, lastBuiltAt, key } = node.dagster;
  const parts = [job, agoText(lastBuiltAt, explorer.clock)].filter((part) => part !== undefined);
  return parts.length > 0 ? parts.join(" · ") : key;
}

// "Cube · Cube" and "Intermediate · dbt Intermediate" say the kind twice, so the group shows only
// when it adds something.
function kindText(node: LineageNode): string {
  const kind = layerShortLabel(node);
  return node.group.toLowerCase().includes(kind.toLowerCase()) ? kind : `${kind} · ${node.group}`;
}

function InspectorDetails({ node, explorer }: InspectorProps): ReactNode {
  const { edges } = explorer.graph;
  const dagsterText = dagsterChipText({ node, explorer });
  const health = explorer.showFreshness ? healthOf(node) : undefined;
  return (
    <div className="min-w-0 flex-1">
      <div className="flex flex-wrap items-center gap-2">
        <LayerIcon layer={node.layer} consumerKind={node.consumerKind} className="text-fg-2" />
        <span
          className={cn(
            "text-label font-semibold text-foreground",
            isTechnicalName(node.layer) ? "font-mono" : "",
          )}
        >
          {node.title}
        </span>
        <span className="text-caption text-fg-3">{kindText(node)}</span>
        {dagsterText === undefined ? null : (
          <span className="rounded-chip bg-sunken px-2 py-0.5 font-mono text-badge text-fg-2 tabular-nums">
            {dagsterText}
          </span>
        )}
        {health === undefined ? null : (
          <span className={cn("rounded-full px-2 py-0.5 text-badge font-semibold", health.pill)}>
            {node.freshness?.note ?? health.note}
          </span>
        )}
      </div>
      {node.description === undefined ? null : (
        <p className="mt-1 truncate text-caption text-fg-2">{node.description}</p>
      )}
      <div className="mt-1.5 flex flex-wrap items-center gap-3 text-caption text-fg-3">
        <span>
          Built from:{" "}
          <strong className="font-medium text-foreground">
            {edges.filter(({ to }) => to === node.id).length}
          </strong>
        </span>
        <span>
          Used by:{" "}
          <strong className="font-medium text-foreground">
            {edges.filter(({ from }) => from === node.id).length}
          </strong>
        </span>
      </div>
    </div>
  );
}

function InspectorActions({ node, explorer }: InspectorProps): ReactNode {
  const canOpen = node.href !== undefined;
  const canFocus = canOpen && node.id !== explorer.focusId && node.layer !== "consumer";
  return (
    <div className="flex shrink-0 items-center gap-2">
      {canFocus ? (
        <button
          type="button"
          onClick={() => {
            explorer.onFocusNode(node);
          }}
          className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-caption font-medium text-primary-foreground hover:opacity-90"
        >
          <CrosshairIcon className="size-3.5" aria-hidden="true" />
          <span>Focus here</span>
        </button>
      ) : null}
      {canOpen ? (
        <button
          type="button"
          onClick={() => {
            explorer.onOpenNode(node);
          }}
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-3 text-caption font-medium text-foreground hover:bg-hover"
        >
          <ExternalLinkIcon className="size-3.5 text-fg-3" aria-hidden="true" />
          <span>{openActionLabel(node)}</span>
        </button>
      ) : null}
      <button
        type="button"
        aria-label="Close details"
        onClick={explorer.clearSelection}
        className="flex size-8 items-center justify-center rounded-md text-fg-3 hover:bg-hover hover:text-foreground"
      >
        <XIcon className="size-4" aria-hidden="true" />
      </button>
    </div>
  );
}

export function LineageInspector({ node, explorer }: InspectorProps): ReactNode {
  const details = readsBuilds(explorer.show);
  return (
    <div
      role="region"
      aria-label={`Selected: ${node.title}`}
      className={cn(
        "flex flex-wrap items-center justify-between gap-4 border-t border-border bg-card px-4 py-3",
        details ? "min-h-0 flex-[3_1_auto] overflow-y-auto overscroll-contain" : "",
      )}
    >
      <InspectorDetails node={node} explorer={explorer} />
      <InspectorActions node={node} explorer={explorer} />
      {details ? <BuildDetails node={node} explorer={explorer} /> : null}
      {explorer.show === "refresh" && explorer.rules !== undefined ? (
        <RefreshRulePart
          node={node}
          api={explorer.rules}
          clock={explorer.clock}
          onSaved={explorer.onRefresh}
        />
      ) : null}
    </div>
  );
}
