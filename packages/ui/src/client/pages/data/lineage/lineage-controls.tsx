// Top toolbar for the Layered Columns lineage explorer.
import { AlertTriangleIcon, RefreshCwIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../../../vendor/shadcn/utils.ts";
import { SearchBox } from "../../../components/search-box.tsx";
import { Segmented } from "../../../components/segmented.tsx";

export type ExploreScope = "connected" | "all";

interface LineageControlsProps {
  readonly scope: ExploreScope;
  readonly onScope: (next: ExploreScope) => void;
  readonly search: string;
  readonly onSearch: (next: string) => void;
  readonly showFreshness: boolean;
  readonly onToggleFreshness: () => void;
  readonly dagsterConnected: boolean;
  readonly dagsterWarning?: string | undefined;
  readonly summary: string;
  readonly onRefresh?: (() => void) | undefined;
}

function FreshnessToggle({
  showFreshness,
  onToggleFreshness,
}: {
  readonly showFreshness: boolean;
  readonly onToggleFreshness: () => void;
}): ReactNode {
  return (
    <button
      type="button"
      aria-pressed={showFreshness}
      onClick={onToggleFreshness}
      className={cn(
        "inline-flex h-8 items-center gap-1.5 rounded-control border px-3 text-[12.5px] font-medium outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring",
        showFreshness
          ? "border-warning bg-warning-bg text-warning"
          : "border-border bg-card text-fg-2 hover:bg-hover hover:text-foreground",
      )}
    >
      <AlertTriangleIcon className="size-3.5" aria-hidden="true" />
      <span>Freshness</span>
    </button>
  );
}

function ControlsSummary({
  summary,
  onRefresh,
}: {
  readonly summary: string;
  readonly onRefresh?: (() => void) | undefined;
}): ReactNode {
  return (
    <div className="ml-auto flex items-center gap-2">
      <span className="text-[12px] text-fg-3 tabular-nums">{summary}</span>
      {onRefresh === undefined ? null : (
        <button
          type="button"
          aria-label="Refresh lineage"
          title="Refresh lineage"
          onClick={onRefresh}
          className="flex size-7 items-center justify-center rounded-control text-fg-3 outline-none transition-colors hover:bg-hover hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring"
        >
          <RefreshCwIcon className="size-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

export function LineageControls({
  scope,
  onScope,
  search,
  onSearch,
  showFreshness,
  onToggleFreshness,
  dagsterConnected,
  dagsterWarning,
  summary,
  onRefresh,
}: LineageControlsProps): ReactNode {
  return (
    <div className="flex flex-wrap items-center gap-2.5 border-b border-border bg-card px-4 py-2.5">
      <Segmented
        label="Explorer scope"
        look="view"
        value={scope}
        onChange={onScope}
        choices={[
          { value: "connected", label: "Connected only" },
          { value: "all", label: "Whole stack" },
        ]}
      />

      <SearchBox label="Filter across layers…" words={search} onWords={onSearch} className="w-56" />

      <FreshnessToggle showFreshness={showFreshness} onToggleFreshness={onToggleFreshness} />

      {!dagsterConnected ? (
        <span className="text-[12px] text-fg-3">
          {dagsterWarning === undefined
            ? "Dagster off · raw → staging hidden"
            : "Dagster unavailable · showing file lineage"}
        </span>
      ) : null}

      <ControlsSummary summary={summary} onRefresh={onRefresh} />
    </div>
  );
}
