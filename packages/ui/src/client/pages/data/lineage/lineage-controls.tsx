// Top toolbar for the Layered Columns lineage explorer.
import type { LineageGraph } from "@dipper/core/browser";
import { AlertTriangleIcon, RefreshCwIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../../../vendor/shadcn/utils.ts";
import { SearchBox } from "../../../components/search-box.tsx";
import { Segmented } from "../../../components/segmented.tsx";
import type { Explorer } from "./use-explorer.ts";

function RefreshButton({ onRefresh }: { readonly onRefresh: (() => void) | undefined }): ReactNode {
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
function dagsterNote({ dagsterConnected, dagsterWarning }: LineageGraph): string | undefined {
  if (dagsterConnected) {
    return dagsterWarning === undefined
      ? undefined
      : `Load health is hidden, and staging tables may be missing: ${dagsterWarning}`;
  }
  return dagsterWarning === undefined
    ? "Raw tables are hidden because Dagster isn't connected. This shows lineage from your files."
    : `Raw tables are hidden because Dagster didn't answer: ${dagsterWarning}`;
}

export function LineageControls({
  explorer,
  onRefresh,
}: {
  readonly explorer: Explorer;
  readonly onRefresh: (() => void) | undefined;
}): ReactNode {
  const { graph, scope, showFreshness } = explorer;
  const note = dagsterNote(graph);
  return (
    <div className="flex flex-wrap items-center gap-2.5 border-b border-border bg-card px-4 py-2.5">
      <Segmented
        label="Explorer scope"
        look="view"
        value={scope}
        onChange={explorer.setScope}
        choices={[
          { value: "connected", label: "Connected only" },
          { value: "all", label: "Whole stack" },
        ]}
      />

      <SearchBox
        label={scope === "connected" ? "Filter connected items…" : "Filter the whole stack…"}
        words={explorer.search}
        onWords={explorer.setSearch}
        className="w-56"
      />

      <button
        type="button"
        aria-pressed={showFreshness}
        onClick={explorer.toggleFreshness}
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

      <RefreshButton onRefresh={onRefresh} />

      {note === undefined ? null : <p className="basis-full text-[12.5px] text-fg-2">{note}</p>}
    </div>
  );
}
