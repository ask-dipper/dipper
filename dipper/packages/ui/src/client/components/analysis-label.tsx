// The mark on numbers a script or a Python function worked out, wherever they are shown: they are
// Analysis, never governed (concept/functions.md#result).
import type { ReactNode } from "react";

export function AnalysisLabel({ note }: { readonly note: string | null }): ReactNode {
  return (
    <p className="flex flex-wrap items-center gap-2 text-xs">
      <span className="rounded bg-sunken px-2 py-1 font-medium">Analysis</span>
      {note === null ? null : <span className="text-fg-2">{note}</span>}
    </p>
  );
}
