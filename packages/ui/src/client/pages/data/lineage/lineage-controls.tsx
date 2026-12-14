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

function RefreshButton({
  onRefresh,
}: {
  readonly onRefresh?: (() => void) | undefined;
}): ReactNode {
  return (
    <div className="ml-auto flex items-center gap-2">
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

// Says in plain words why raw tables are missing, with Dagster's own reason when it gave one.
function DagsterNote({ warning }: { readonly warning: string | undefined }): ReactNode {
  return (
    <p className="basis-full text-[12.5px] text-fg-2">
      {warning === undefined
        ? "Raw tables are hidden because Dagster isn't connected. This shows lineage from your files."
        : `Raw tables are hidden because Dagster didn't answer: ${warning}`}
    </p>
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

      <SearchBox
        label={scope === "connected" ? "Filter connected items…" : "Filter the whole stack…"}
        words={search}
        onWords={onSearch}
        className="w-56"
      />

      <FreshnessToggle showFreshness={showFreshness} onToggleFreshness={onToggleFreshness} />

      <RefreshButton onRefresh={onRefresh} />

      {dagsterConnected ? null : <DagsterNote warning={dagsterWarning} />}
    </div>
  );
}
