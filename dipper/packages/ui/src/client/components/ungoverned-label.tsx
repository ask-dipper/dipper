// The mark on numbers a script or a Python function worked out, wherever they are shown: they
// aren't governed (concept/functions.md#result).
import { CUSTOM_CALCULATION, marksOf, type Component, type Ungoverned } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { cardDatasets } from "../data/use-datasets.ts";
import { usePage } from "../page.ts";
import { TagCard } from "./metric-card.tsx";

/** What the calculations behind the card say of themselves, or undefined when it has none. */
export function useUngoverned(card: Component | undefined): Ungoverned | undefined {
  const { datasets } = usePage();
  return marksOf(
    (card === undefined ? [] : cardDatasets(card)).flatMap((name) => {
      const load = datasets.get(name);
      return load?.state === "loaded" ? (load.value.ungoverned ?? []) : [];
    }),
  );
}

/**
 * The mark, which opens to how the numbers were worked out. With a mouse it shows while the card is
 * hovered, as the card's menu does, on focus, and while open. A touch screen always shows it.
 */
export function UngovernedTag({ mark }: { readonly mark: Ungoverned | undefined }): ReactNode {
  if (mark === undefined) {
    return null;
  }
  const { how = [], warnings } = mark;
  return (
    <TagCard
      words={
        <button
          type="button"
          className="shrink-0 cursor-help rounded-chip bg-sunken px-2 py-1 text-caption font-medium text-foreground transition-opacity group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 [@media(hover:hover)]:opacity-0"
        >
          {CUSTOM_CALCULATION}
        </button>
      }
    >
      <div className="flex flex-col gap-1.5 text-label wrap-anywhere">
        {how.map((sentence) => (
          <p key={sentence}>{sentence}</p>
        ))}
        <p className={how.length === 0 ? undefined : "text-fg-2"}>
          Worked out for this card. It isn&apos;t one of your team&apos;s metrics.
        </p>
        {warnings.map((warning) => (
          <p key={warning} className="text-fg-2">
            {warning}
          </p>
        ))}
      </div>
    </TagCard>
  );
}
