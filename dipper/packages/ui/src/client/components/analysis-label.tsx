// The mark on numbers a script or a Python function worked out, wherever they are shown: they are
// Analysis, never governed (concept/functions.md#result).
import type { ReactNode } from "react";
import { TagCard } from "./metric-card.tsx";

const TAG = "rounded-chip bg-sunken px-2 py-1 font-medium";

export function AnalysisLabel({ note }: { readonly note: string | null }): ReactNode {
  return (
    <p className="flex flex-wrap items-center gap-2 text-caption">
      <span className={TAG}>Analysis</span>
      {note === null ? null : <span className="text-fg-2">{note}</span>}
    </p>
  );
}

/** The mark alone, for a card's title bar, which takes no height from the card. It opens the rest. */
export function AnalysisTag({ warnings }: { readonly warnings: readonly string[] }): ReactNode {
  return (
    <TagCard
      words={
        <button
          type="button"
          className={`${TAG} shrink-0 cursor-help text-caption text-foreground`}
        >
          Analysis
        </button>
      }
    >
      <div className="flex flex-col gap-1.5 text-label">
        <p>A Python function worked this out. It isn&apos;t a governed metric.</p>
        {warnings.map((warning) => (
          <p key={warning} className="text-fg-2">
            {warning}
          </p>
        ))}
      </div>
    </TagCard>
  );
}
