// An app's draft, in the app's own heading (concept/edit-lifecycle.md#app-drafts): a
// Draft mark after the app's name, and at the end of the same line Undo, Review, Done, and a
// Publish that says how many changes it sends. Editors see the draft drawn with its changed components
// marked. Viewers never see any of it.
import { Problem } from "../states/problem.tsx";
import { checksToAcknowledge, listed, type DraftView } from "@dipper/core/browser";
import { Undo2Icon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { DraftMark } from "../components/draft-mark.tsx";
import { undoKeys } from "../navigation/keys.ts";
import { neededNames, publishable, Review } from "./review.tsx";
import { counted } from "../data/format.ts";
import { sinceText } from "../data/when.ts";
import type { DraftActions } from "./use-draft.ts";
import { useWording } from "../wording/level.tsx";
import { DRAFTS } from "../wording/drafts.ts";

interface DraftHeadingProps {
  readonly view: DraftView;
  readonly title: string;
  readonly timezone: string;
  readonly actions: DraftActions;
  /** The app's heading, with its icon, name, and menu, which the Draft mark follows. */
  readonly heading: ReactNode;
  readonly status?: ReactNode;
  /** The button that turns editing on and off (mode.tsx), just before Publish. */
  readonly toggle?: ReactNode;
}

/** Who sees the draft, for the mark's tooltip and for a screen reader. */
const whoSees = (view: DraftView): string =>
  view.published
    ? "You’re looking at the draft. Viewers see the published app."
    : view.app?.analysis === true
      ? "This notebook isn’t published yet. Only its owner sees it."
      : "This app isn’t published yet. Only editors see it.";

/** How many changes the draft holds, and when and by whom the last was made, with no full stop. */
function draftSummary(view: DraftView, timezone: string): string {
  const last = view.changes.at(-1);
  const changes = counted(view.changes.length, "change");
  return last === undefined
    ? changes
    : `${changes}, the last ${sinceText(view.updatedAt, new Date(), timezone)} by ${last.by}`;
}

/** What keeps Publish waiting, in words on the page, or nothing for a draft that is ready. */
function Waiting({ view }: { view: DraftView }): ReactNode {
  const problems = neededNames(view) === undefined ? view.problems.length : 0;
  const blocked = problems === 0 ? "" : `${counted(problems, "problem")} to fix.`;
  const undrawn = view.app === null ? "The draft can’t be drawn until its problems are fixed." : "";
  const said = [blocked, undrawn].filter(Boolean).join(" ");
  return said === "" ? null : <p className="mr-2 text-warning">{said}</p>;
}

/** The unpublished changes to cubes the preview reads, and those it had to leave out. */
function CubeDraftsNotice({ view }: { view: DraftView }): ReactNode {
  const say = useWording(DRAFTS);
  const { drafts = [], warnings = [] } = view.cubeDrafts ?? {};
  if (drafts.length + warnings.length === 0) {
    return null;
  }
  const names = listed([...new Set(drafts.map(({ name }) => name))]);
  const needed = neededNames(view);
  return (
    <div
      role="status"
      data-export-hidden
      className="min-w-0 basis-full text-label wrap-anywhere text-fg-2"
    >
      {needed !== undefined ? (
        <p>{say("neededDrafts", { names: needed })}</p>
      ) : drafts.length === 0 ? null : (
        <p>{say("cubeDrafts", { names })}</p>
      )}
      {warnings.map((warning) => (
        <p key={warning} className="text-warning">
          {warning}
        </p>
      ))}
    </div>
  );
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
        // Review holds the checks the person must accept, and says what happens to draft records
        // and which cube changes go with the app.
        const { saved, records } = view.customReview ?? {};
        const more = records !== undefined || neededNames(view) !== undefined;
        if (checksToAcknowledge(saved).length > 0 || more) {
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

function DraftHeading(props: DraftHeadingProps): ReactNode {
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
        className="flex flex-wrap items-center justify-end gap-1 text-label"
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
      <CubeDraftsNotice view={view} />
      <Problem
        text={reviewing ? undefined : actions.problem}
        className="basis-full text-destructive"
      />
    </div>
  );
}

interface PageHeadingProps extends Omit<DraftHeadingProps, "view"> {
  readonly view: DraftView | undefined;
}

/** The app's heading: the draft's, or while it has none, its name and status, then the toggle. */
export function PageHeading({ view, ...props }: PageHeadingProps): ReactNode {
  if (view !== undefined) {
    return <DraftHeading view={view} {...props} />;
  }
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div className="flex min-w-0 items-center gap-3">
        {props.heading}
        {props.status}
      </div>
      <div data-export-hidden className="flex items-center empty:hidden">
        {props.toggle}
      </div>
    </div>
  );
}
