// Review (concept/edit-lifecycle.md#app-drafts): what stops the draft from publishing,
// whether publishing replaces changes made to the published app, and every change with who made it and when, each with Undo. Publish
// commits the whole draft, and Discard drops it.
import type { DraftChange, DraftView } from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../vendor/shadcn/dialog.tsx";
import { usePageChat } from "../page-chat.ts";
import { Problem } from "../states/problem.tsx";
import { counted } from "../data/format.ts";
import { sinceText } from "../data/when.ts";
import { CustomReviewSection } from "./custom-review.tsx";
import { FileDiff } from "./file-diff.tsx";
import type { DraftActions } from "./use-draft.ts";

const HEADING = "text-[12.5px] font-semibold tracking-tight text-fg-2";

/** Whether Publish can run: the person may publish, and nothing is left to fix. */
export const publishable = (view: DraftView): boolean =>
  view.can.edit && view.problems.length === 0;

interface ReviewProps {
  readonly view: DraftView;
  /** The app's name, as the page shows it. */
  readonly title: string;
  readonly timezone: string;
  readonly actions: DraftActions;
  readonly onClose: () => void;
}

function Problems({ view, title, onClose }: Pick<ReviewProps, "view" | "title" | "onClose">) {
  const ask = usePageChat()?.ask;
  if (view.problems.length === 0) {
    return null;
  }
  return (
    <section aria-label="Problems" className="flex flex-col gap-2 rounded-card bg-warning-bg p-3">
      <h3 className={HEADING}>Fix these before publishing</h3>
      <ul className="list-disc pl-5 text-[13px] text-foreground">
        {view.problems.map((problem) => (
          <li key={problem}>{problem}</li>
        ))}
      </ul>
      {ask === undefined ? null : (
        <div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-dipper-launch=""
            onClick={() => {
              ask({
                text: `The draft of ${title} can't be published yet. Fix these problems in the draft: ${view.problems.join(" ")}`,
              });
              onClose();
            }}
          >
            Ask the agent to fix them
          </Button>
        </div>
      )}
    </section>
  );
}

/** The published app changed outside this draft since it began: publishing replaces that. */
function Drift({ view }: { view: DraftView }): ReactNode {
  return view.drift ? (
    <p role="note" className="rounded-card bg-warning-bg p-3 text-[13px] text-foreground">
      The published app changed since this draft began. Publishing replaces those changes with the
      draft.
    </p>
  ) : null;
}

/** The custom components' code the draft changes, closed until someone wants to read it. */
function Code({ code = [] }: { readonly code: DraftView["code"] }): ReactNode {
  return code.length === 0 ? null : (
    <details className="group/code">
      <summary className={`${HEADING} cursor-pointer select-none`}>
        Code changes in {counted(code.length, "file")}
      </summary>
      <div className="flex flex-col gap-3 pt-2">
        {code.map(({ path, before, after }) =>
          after === null ? (
            <p key={path} className="font-mono text-[12.5px] text-fg-2">
              {path} (removed)
            </p>
          ) : (
            <FileDiff key={path} file={path} before={before ?? undefined} after={after} />
          ),
        )}
      </div>
    </details>
  );
}

interface ChangesProps {
  readonly changes: readonly DraftChange[];
  readonly timezone: string;
  /** Undoes one change. Missing for someone who can't edit the app. */
  readonly onUndo: ((change: string) => void) | undefined;
  readonly busy: boolean;
}

function Changes({ changes, timezone, onUndo, busy }: ChangesProps): ReactNode {
  const now = new Date();
  return (
    <section aria-label="Changes" className="flex flex-col gap-2">
      <h3 className={HEADING}>Changes</h3>
      {changes.length === 0 ? (
        <p className="text-[13px] text-fg-3">No changes are left in this draft.</p>
      ) : (
        <ul className="flex flex-col divide-y">
          {changes.toReversed().map((change) => (
            <li key={change.id} className="flex items-center gap-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="text-[13px] text-foreground">{change.summary}</p>
                <p className="text-[12px] text-fg-3">
                  {change.by} ·{" "}
                  <time dateTime={change.at}>{sinceText(change.at, now, timezone)}</time>
                </p>
              </div>
              {onUndo === undefined ? null : (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  aria-label={`Undo: ${change.summary}`}
                  onClick={() => {
                    onUndo(change.id);
                  }}
                >
                  Undo
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Discard asks once more, since it drops every change. */
function Discard({ actions, count }: { actions: DraftActions; count: number }): ReactNode {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <Button
        type="button"
        variant="outline"
        disabled={actions.busy}
        onClick={() => {
          setAsking(true);
        }}
      >
        Discard draft…
      </Button>
    );
  }
  return (
    <span className="flex items-center gap-2 text-[13px]">
      Drop {count === 1 ? "the change" : `all ${String(count)} changes`}?
      <Button type="button" variant="destructive" disabled={actions.busy} onClick={actions.discard}>
        Discard
      </Button>
      <Button
        type="button"
        variant="ghost"
        disabled={actions.busy}
        onClick={() => {
          setAsking(false);
        }}
      >
        Keep
      </Button>
    </span>
  );
}

export function Review({ view, title, timezone, actions, onClose }: ReviewProps): ReactNode {
  const canEdit = view.can.edit;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !actions.busy) {
          onClose();
        }
      }}
    >
      <DialogContent className="rounded-card shadow-pop sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Review the draft of {title}</DialogTitle>
          <DialogDescription>
            {view.published
              ? "Viewers see the published app until you publish. Publishing takes the whole draft."
              : "This app was never published. Only editors see it until you publish."}
          </DialogDescription>
        </DialogHeader>
        <div className="flex max-h-[60vh] flex-col gap-4 overflow-y-auto">
          <Problems view={view} title={title} onClose={onClose} />
          <Drift view={view} />
          {view.customReview === undefined ? null : (
            <CustomReviewSection review={view.customReview} />
          )}
          <Changes
            changes={view.changes}
            timezone={timezone}
            onUndo={canEdit && view.customReview === undefined ? actions.undo : undefined}
            busy={actions.busy}
          />
          <Code code={view.code} />
        </div>
        <Problem text={actions.problem} className="text-sm" />
        {canEdit ? (
          <DialogFooter className="sm:justify-between">
            <Discard actions={actions} count={view.changes.length} />
            <Button
              type="button"
              disabled={actions.busy || !publishable(view)}
              onClick={actions.publish}
            >
              {actions.busy ? "Working…" : "Publish"}
            </Button>
          </DialogFooter>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
