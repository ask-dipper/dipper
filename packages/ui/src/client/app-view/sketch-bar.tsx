// What a sketch says under its title (concept/apps.md#sketches): the Sketch badge while no
// number on the page is real, how many placeholders are left, how many are ready and how many
// need a metric, and the callouts pinned to the page itself, with "Promote all" for an editor
// while any placeholder is ready. The badge goes once any component is real, and an app that
// isn't a sketch shows none of it. On the app's own page the label moves into the heading's row
// (sketch-status.tsx), and only the page's callouts stay here.
import { placedComponents, placeholder, type App } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { StickyNotes } from "../components/sticky-notes.tsx";
import { Button } from "../../vendor/shadcn/button.tsx";
import type { SendOp } from "../data/app-edit.ts";
import { wantingIds, type Gaps } from "../data/use-gaps.ts";
import { usePage } from "../page.ts";
import { useSketchAsks } from "../components/sketch-asks.ts";

/** How many placeholders are ready to promote and how many are gaps, once the gaps have loaded. */
export function sketchCounts(app: App, gaps: Gaps | undefined): { ready: number; gaps: number } {
  const wanting = wantingIds(app);
  const missing = wanting.filter((id) => (gaps?.[id] ?? []).length > 0).length;
  return gaps === undefined
    ? { ready: 0, gaps: 0 }
    : { ready: wanting.length - missing, gaps: missing };
}

/**
 * The Sketch badge and the sentence beside it. A page of nothing but placeholders wears the badge
 * and says no number is real. Once any component is real the badge goes, and the sentence only
 * counts the placeholders left. Undefined once none is left, when the page says nothing.
 */
export function sketchLabel(app: App): { badge: boolean; says: string } | undefined {
  const placed = placedComponents(app);
  const left = placeholdersLeft(app);
  if (left === 0) {
    return undefined;
  }
  if (left === placed.length) {
    return { badge: true, says: "No numbers on this page are real." };
  }
  return {
    badge: false,
    says:
      left === 1
        ? "1 card is still a placeholder."
        : `${String(left)} cards are still placeholders.`,
  };
}

/** How many of the app's components are still placeholders. */
export function placeholdersLeft(app: App): number {
  return placedComponents(app).filter(({ component }) => placeholder.is(component)).length;
}

export const BADGE =
  "rounded-full border border-dashed border-info bg-info-bg px-2.5 py-0.5 text-[11px] font-semibold tracking-wider text-info uppercase";

/** The badge line: the label, the counts, and "Promote all" for an editor while any is ready. */
function Label({ app, gaps, promoteAll }: SketchBarProps): ReactNode {
  const label = sketchLabel(app);
  if (label === undefined) {
    return null;
  }
  const ready = sketchCounts(app, gaps).ready > 0;
  return (
    <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-fg-3">
      {label.badge ? <span className={BADGE}>Sketch</span> : null}
      <span>{label.says}</span>
      <Counts app={app} gaps={gaps} />
      {promoteAll === undefined || !ready ? null : (
        <Button
          type="button"
          variant="outline"
          size="xs"
          data-dipper-launch=""
          onClick={promoteAll}
        >
          Promote all
        </Button>
      )}
    </p>
  );
}

const DOT = "inline-block size-2 rounded-full";

export function Counts({ app, gaps }: { app: App; gaps: Gaps | undefined }): ReactNode {
  if (gaps === undefined) {
    return null;
  }
  const counts = sketchCounts(app, gaps);
  return (
    <>
      <span className="inline-flex items-center gap-1.5">
        <span className={`${DOT} bg-good`} aria-hidden />
        {counts.ready} ready
      </span>
      {counts.gaps === 0 ? null : (
        <span className="inline-flex items-center gap-1.5">
          <span className={`${DOT} bg-warning`} aria-hidden />
          {counts.gaps} {counts.gaps === 1 ? "needs" : "need"} a metric
        </span>
      )}
    </>
  );
}

interface SketchBarProps {
  readonly app: App;
  readonly gaps: Gaps | undefined;
  /** Asks Dipper to promote every ready placeholder. Left out for a viewer. */
  readonly promoteAll?: (() => void) | undefined;
  readonly edit?: SendOp | undefined;
  /**
   * True where the heading's row says what the label says (sketch-status.tsx), which also adds the
   * page's callouts. The bar then holds only the callouts already on the page.
   */
  readonly inHeading?: boolean | undefined;
}

export function SketchBar(props: SketchBarProps): ReactNode {
  const { app, gaps, promoteAll, edit, inHeading = false } = props;
  if (app.sketch !== true) {
    return null;
  }
  const notes = (app.callouts ?? []).filter(({ on }) => on === undefined);
  const label = !inHeading && sketchLabel(app) !== undefined;
  if (!label && notes.length === 0 && (inHeading || edit === undefined)) {
    return null;
  }
  return (
    <div data-sketch className="flex flex-col gap-3">
      {inHeading ? null : <Label app={app} gaps={gaps} promoteAll={promoteAll} />}
      <StickyNotes notes={notes} edit={edit} adds={!inHeading} />
    </div>
  );
}

interface PageSketchBarProps {
  readonly app: App;
  readonly edit?: SendOp | undefined;
  readonly inHeading?: boolean | undefined;
}

/** The Sketch bar of the app on the page, with the gaps the page has loaded. */
export function PageSketchBar({ app, edit, inHeading }: PageSketchBarProps): ReactNode {
  const promoteAll = useSketchAsks()?.promoteAll;
  const { gaps } = usePage();
  return <SketchBar {...{ app, gaps, promoteAll, edit, inHeading }} />;
}
