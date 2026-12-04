// A sketch's callouts (concept/apps.md#sketches), drawn as sticky notes: pinned over the corner of
// the placeholder they're about, or in a row under the app's heading for the page's own. Each says
// who wrote it.
import type { Callout } from "@dipper/core/browser";
import type { ReactNode } from "react";

/** A slight tilt for each note, by its place, so a row of them reads as notes and not as cards. */
const TILTS = ["-rotate-1", "rotate-1", "-rotate-[0.5deg]"] as const;

const NOTE =
  "w-52 max-w-full rounded-sm bg-warning-bg px-3 py-2.5 text-[12.5px] leading-snug text-foreground shadow-pop";

interface StickyNotesProps {
  readonly notes: readonly Callout[];
  /** Over a placeholder's lower right corner, in place of a row. */
  readonly pinned?: boolean;
}

export function StickyNotes({ notes, pinned = false }: StickyNotesProps): ReactNode {
  if (notes.length === 0) {
    return null;
  }
  const place = pinned
    ? "pointer-events-none absolute right-3 bottom-3 flex flex-col items-end gap-2"
    : "flex flex-wrap gap-3";
  return (
    <ul aria-label="Callouts" className={place}>
      {notes.map(({ id, text, by }, i) => (
        <li key={id} className={`${NOTE} pointer-events-auto ${TILTS[i % TILTS.length] ?? ""}`}>
          {text}
          {by === undefined ? null : (
            <span className="mt-1.5 block text-[11px] text-fg-2">{by}</span>
          )}
        </li>
      ))}
    </ul>
  );
}
