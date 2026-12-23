// An app's draft, in the app's own heading (concept/edit-lifecycle.md#app-drafts): a
// Draft mark after the app's name, and at the end of the same line Undo, Review, Done, and a
// Publish that says how many changes it sends. Editors see the draft drawn with its changed components
// marked. Viewers never see any of it.
import { Problem } from "../states/problem.tsx";
import { checksToAcknowledge, type DraftView } from "@dipper/core/browser";
import { Undo2Icon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { DraftMark } from "../components/draft-mark.tsx";
import { undoKeys } from "../navigation/keys.ts";
import { publishable, Review } from "./review.tsx";
import { counted } from "../data/format.ts";
import { draftSummary } from "./summary.ts";
import type { DraftActions } from "./use-draft.ts";

interface DraftHeadingProps {
  readonly view: DraftView;
  readonly title: string;
  readonly timezone: string;
  readonly actions: DraftActions;
  /** The app's heading, with its icon, name, and menu, which the Draft mark follows. */
  readonly heading: ReactNode;
  /** What follows the Draft mark, such as a sketch's label (sketch-status.tsx). */
  readonly status?: ReactNode;
  /** The button that turns editing on and off (mode.tsx), just before Publish. */
  readonly toggle?: ReactNode;
}

/** What stands between the draft and Publish, or nothing when it is ready. */
function blockers(view: DraftView): string | undefined {
  return view.problems.length === 0
    ? undefined
    : `${counted(view.problems.length, "problem")} to fix.`;
}

/** Who sees the draft, for the mark's tooltip and for a screen reader. */
const whoSees = (view: DraftView): string =>
  view.published
    ? "You’re looking at the draft. Viewers see the published app."
    : "This app isn’t published yet. Only editors see it.";

/** What keeps Publish waiting, in words on the page, or nothing for a draft that is ready. */
function Waiting({ view }: { view: DraftView }): ReactNode {
  const blocked = blockers(view);
  const undrawn = view.app === null ? "The draft can’t be drawn until its problems are fixed." : "";
  const said = [blocked, undrawn].filter(Boolean).join(" ");
  return said === "" ? null : <p className="mr-2 text-warning">{said}</p>;
}

/** Takes out the person's own last change, as the shortcut does. Review undoes any one. */
function UndoLast({ actions }: { actions: DraftActions }): ReactNode {
  const name = `Undo your last change (${undoKeys()})`;
  return (
    <Button
      type="button"
      size="icon"
      variant="ghost"
      className="text-fg-2 hover:text-foreground"
      aria-label="Undo"
      title={name}
      disabled={actions.busy}
      onClick={actions.undoLast}
    >
      <Undo2Icon />
    </Button>
  );
}

/** Publish, which says how many changes it sends once the draft holds any. */
function Publish({
  view,
  actions,
  onReview,
}: Pick<DraftHeadingProps, "view" | "actions"> & { readonly onReview: () => void }): ReactNode {
  const changes = view.changes.length;
  return (
    <Button
      type="button"
      className="ml-1"
      disabled={actions.busy || !publishable(view)}
      onClick={() => {
        // Checks the person must accept are only in Review.
        if (checksToAcknowledge(view.customReview?.saved).length > 0) {
          onReview();
        } else {
          actions.publish();
        }
      }}
    >
      {changes === 0 ? "Publish" : `Publish ${counted(changes, "change")}`}
    </Button>
  );
}

export function DraftHeading(props: DraftHeadingProps): ReactNode {
  const { view, title, timezone, actions, heading, status, toggle } = props;
  const [reviewing, setReviewing] = useState(false);
  const review = (): void => {
    setReviewing(true);
  };
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div className="flex min-w-0 items-center gap-3">
        {heading}
        <DraftMark data-export-hidden title={whoSees(view)} />
        {status}
      </div>
      <aside
        aria-label="Draft"
        data-export-hidden
        className="flex flex-wrap items-center justify-end gap-1 text-[13px]"
      >
        <p className="sr-only">
          {whoSees(view)} {draftSummary(view, timezone)}.
        </p>
        <Waiting view={view} />
        {view.can.edit && view.changes.length > 0 && view.customReview === undefined ? (
          <UndoLast actions={actions} />
        ) : null}
        <Button
          type="button"
          variant="ghost"
          className="text-fg-2 hover:text-foreground"
          onClick={review}
        >
          Review
        </Button>
        {toggle}
        {view.can.edit ? <Publish view={view} actions={actions} onReview={review} /> : null}
        {reviewing ? (
          <Review
            view={view}
            title={title}
            timezone={timezone}
            actions={actions}
            onClose={() => {
              setReviewing(false);
            }}
          />
        ) : null}
      </aside>
      <DraftAlert problem={reviewing ? undefined : actions.problem} />
    </div>
  );
}

/** Why the last change failed, on a line of its own. */
function DraftAlert({ problem }: { problem: string | undefined }): ReactNode {
  return problem === undefined ? null : (
    <Problem text={problem} className="basis-full text-destructive" />
  );
}
