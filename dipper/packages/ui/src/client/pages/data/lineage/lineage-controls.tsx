// Top toolbar for the Layered Columns lineage explorer.
import type { SayOf } from "@dipper/wording";
import type { LineageGraph } from "@dipper/core/browser";
import { AlertTriangleIcon, RefreshCwIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../../../vendor/shadcn/utils.ts";
import { SearchBox } from "../../../components/search-box.tsx";
import { Segmented } from "../../../components/segmented.tsx";
import type { Explorer } from "./use-explorer.ts";
import { useWording } from "../../../wording/level.tsx";
import { DATA } from "../../../wording/data.ts";

function RefreshButton({ onRefresh }: { readonly onRefresh: (() => void) | undefined }): ReactNode {
  const say = useWording(DATA);
  return (
    <div className="ml-auto flex items-center gap-2">
      {onRefresh === undefined ? null : (
        <button
          type="button"
          aria-label={say("refreshLineage")}
          title={say("refreshLineage")}
          onClick={onRefresh}
          className="flex size-7 items-center justify-center rounded-control text-fg-3 transition-colors hover:bg-hover hover:text-foreground"
        >
          <RefreshCwIcon className="size-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

/** Says in plain words what the graph lacks, with the server's own reason when it gave one. */
function missingNotes(graph: LineageGraph, say: SayOf<typeof DATA>): string[] {
  const { dagsterConnected, dagsterWarning, stagingWarning } = graph;
  if (dagsterConnected && dagsterWarning !== undefined && dagsterWarning === stagingWarning) {
    return [say("healthAndTables", { why: dagsterWarning })];
  }
  const dagster = dagsterNote(graph, say);
  return [
    ...(dagster === undefined ? [] : [dagster]),
    ...(stagingWarning === undefined ? [] : [say("tablesMissing", { why: stagingWarning })]),
  ];
}

function dagsterNote(
  { dagsterConnected, dagsterWarning: warning }: LineageGraph,
  say: SayOf<typeof DATA>,
): string | undefined {
  if (dagsterConnected) {
    return warning === undefined ? undefined : say("healthHidden", { why: warning });
  }
  return warning === undefined ? say("rawNotConnected") : say("rawNoAnswer", { why: warning });
}

export function LineageControls({
  explorer,
  onRefresh,
}: {
  readonly explorer: Explorer;
  readonly onRefresh: (() => void) | undefined;
}): ReactNode {
  const say = useWording(DATA);
  const { graph, scope, showFreshness } = explorer;
  return (
    <div className="flex flex-wrap items-center gap-2.5 border-b border-border bg-card px-4 py-2.5">
      <Segmented
        label={say("explorerScope")}
        look="view"
        value={scope}
        onChange={explorer.setScope}
        choices={[
          { value: "connected", label: "Connected only" },
          { value: "all", label: say("wholeStack") },
        ]}
      />

      <SearchBox
        label={scope === "connected" ? "Filter connected items…" : say("filterStack")}
        words={explorer.search}
        onWords={explorer.setSearch}
        className="w-56"
      />

      <button
        type="button"
        aria-pressed={showFreshness}
        onClick={explorer.toggleFreshness}
        className={cn(
          "inline-flex h-8 items-center gap-1.5 rounded-control border px-3 text-caption font-medium transition-colors",
          showFreshness
            ? "border-warning bg-warning-bg text-warning"
            : "border-border bg-card text-fg-2 hover:bg-hover hover:text-foreground",
        )}
      >
        <AlertTriangleIcon className="size-3.5" aria-hidden="true" />
        <span>Freshness</span>
      </button>

      <RefreshButton onRefresh={onRefresh} />

      {missingNotes(graph, say).map((note) => (
        <p key={note} className="basis-full text-caption text-fg-2">
          {note}
        </p>
      ))}
    </div>
  );
}
