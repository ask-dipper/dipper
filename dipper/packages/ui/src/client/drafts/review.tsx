// Review (concept/edit-lifecycle.md#app-drafts): what stops the draft from publishing,
// whether publishing replaces changes made to the published app, and every change with who made it and when, each with Undo. Publish
// commits the whole draft, and Discard drops it.
import {
  checksToAcknowledge,
  listed,
  type DraftChange,
  type DraftView,
} from "@dipper/core/browser";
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
import { ConfirmAction } from "../components/confirm-action.tsx";
import { usePageChat } from "../page-chat.ts";
import { Problem } from "../states/problem.tsx";
import { counted } from "../data/format.ts";
import { sinceText } from "../data/when.ts";
import { CustomReviewSection } from "./custom-review.tsx";
import { DraftRecordsSection } from "./draft-records.tsx";
import { SavedChecksSection } from "./saved-checks.tsx";
import { FileDiff } from "./file-diff.tsx";
import type { DraftActions } from "./use-draft.ts";
import { Unchecked } from "./unchecked.tsx";
import { DRAFTS } from "../wording/drafts.ts";
import { useWording } from "../wording/level.tsx";

const HEADING = "text-caption font-semibold tracking-tight text-fg-2";

/** The unpublished cube changes that publish with the app, when it can't be published without them. */
export function neededNames({ cubeDrafts }: Pick<DraftView, "cubeDrafts">): string | undefined {
  const names = new Set((cubeDrafts?.needed ?? []).map(({ name }) => name));
  return names.size === 0 ? undefined : listed([...names]);
}

/** Whether Publish can run: the person may publish, there is something to, and nothing to fix. */
export const publishable = (view: DraftView): boolean =>
  view.can.edit &&
  (view.problems.length === 0 || neededNames(view) !== undefined) &&
  (!view.published || view.changes.length > 0);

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
  const say = useWording(DRAFTS);
  const needed = neededNames(view);
  if (needed !== undefined) {
    return (
      <p role="note" className="rounded-card bg-warning-bg p-3 text-label text-foreground">
        {say("neededDrafts", { names: needed })}
      </p>
    );
  }
  if (view.problems.length === 0) {
    return null;
  }
  return (
    <section aria-label="Problems" className="flex flex-col gap-2 rounded-card bg-warning-bg p-3">
      <h3 className={HEADING}>Fix these before publishing</h3>
      <ul className="list-disc pl-5 text-label text-foreground">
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
    <p role="note" className="rounded-card bg-warning-bg p-3 text-label text-foreground">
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
            <p key={path} className="font-mono text-caption text-fg-2">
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

/** How the app says it must be changed, once the draft is published. */
function Instructions({ view: { app } }: { readonly view: DraftView }): ReactNode {
  return app?.instructions === undefined ? null : (
    <section aria-label="Instructions" className="flex flex-col gap-2">
      <h3 className={HEADING}>Instructions Dipper follows when it changes this app</h3>
      <p className="text-label whitespace-pre-wrap text-foreground">{app.instructions}</p>
    </section>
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
        <p className="text-label text-fg-3">No changes are left in this draft.</p>
      ) : (
        <ul className="flex flex-col divide-y">
          {changes.toReversed().map((change) => (
            <li key={change.id} className="flex items-center gap-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="text-label text-foreground">{change.summary}</p>
                <p className="text-caption text-fg-3">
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

interface DiscardProps {
  readonly actions: DraftActions;
  readonly count: number;
  /** What becomes of the records entered in the draft, when it holds any. */
  readonly records: string | undefined;
}

/** Discard asks once more, since it drops every change. */
function Discard({ actions, count, records }: DiscardProps): ReactNode {
  return (
    <ConfirmAction
      className="flex items-center gap-2 text-label"
      confirm="Discard"
      keep="Keep"
      busy={actions.busy}
      onConfirm={actions.discard}
      trigger={(ask) => (
        <Button type="button" variant="outline" disabled={actions.busy} onClick={ask}>
          Discard draft…
        </Button>
      )}
    >
      <span className="flex min-w-0 flex-col">
        <span>
          {count === 0
            ? "This draft has no changes. Discard it?"
            : `Drop ${count === 1 ? "the change" : `all ${String(count)} changes`}?`}
        </span>
        {records === undefined ? null : <span className="text-fg-2">{records}</span>}
      </span>
    </ConfirmAction>
  );
}

/**
 * The person's yes to publish though some saved checks prove nothing. It covers only the run it was
 * given on, so a new version or another run asks again.
 */
/** A custom app's draft holds its files as they are, with no list of changes to undo one of. */
export const takesUndo = ({ app, customReview }: DraftView): boolean =>
  customReview === undefined || (app !== null && app.custom === undefined);

function useAcceptance({ version, customReview }: DraftView) {
  const [acceptedRun, setAcceptedRun] = useState<string>();
  const run = `${String(version)} ${customReview?.saved?.ranAt ?? ""}`;
  return {
    checks: checksToAcknowledge(customReview?.saved),
    accepted: acceptedRun === run,
    accept: (yes: boolean): void => {
      setAcceptedRun(yes ? run : undefined);
    },
  };
}
type Acceptance = ReturnType<typeof useAcceptance>;

/** Whether a first publish copies the draft's records, which it does until the person says no. */
function useRecordsChoice({ customReview }: DraftView) {
  const [copy, setCopy] = useState(true);
  const asked = customReview?.records?.firstPublish === true;
  return { copy, setCopy, records: asked ? (copy ? "copy" : "keep") : undefined } as const;
}
type RecordsChoice = ReturnType<typeof useRecordsChoice>;

/** What Review adds for a custom app: its automated checks, saved checks and capabilities. */
function CustomSections({
  view,
  timezone,
  actions,
  acceptance,
  choice,
}: Pick<ReviewProps, "view" | "timezone" | "actions"> & {
  readonly acceptance: Acceptance;
  readonly choice: RecordsChoice;
}): ReactNode {
  const review = view.customReview;
  if (review === undefined) {
    return null;
  }
  const { saved, records } = review;
  const canEdit = view.can.edit;
  return (
    <>
      {records === undefined ? null : (
        <DraftRecordsSection
          records={records}
          copy={choice.copy}
          onCopy={canEdit ? choice.setCopy : undefined}
        />
      )}
      {saved === undefined ? null : (
        <SavedChecksSection
          saved={saved}
          timezone={timezone}
          busy={actions.busy}
          onRun={canEdit ? actions.runChecks : undefined}
          accepted={acceptance.accepted}
          onAccept={canEdit ? acceptance.accept : undefined}
        />
      )}
      <CustomReviewSection review={review} />
    </>
  );
}

function PublishButton({
  view,
  actions,
  acceptance: { checks, accepted },
  choice,
}: Pick<ReviewProps, "view" | "actions"> & {
  readonly acceptance: Acceptance;
  readonly choice: RecordsChoice;
}): ReactNode {
  const waiting = checks.length > 0 && !accepted;
  return (
    <Button
      type="button"
      disabled={actions.busy || !publishable(view) || waiting}
      onClick={() => {
        actions.publish(checks, choice.records);
      }}
    >
      {actions.busy ? "Working…" : neededNames(view) === undefined ? "Publish" : "Publish together"}
    </Button>
  );
}

export function Review({ view, title, timezone, actions, onClose }: ReviewProps): ReactNode {
  const canEdit = view.can.edit;
  const acceptance = useAcceptance(view);
  const choice = useRecordsChoice(view);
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
        <div className="-m-1 flex max-h-[60vh] flex-col gap-4 overflow-y-auto p-1">
          <Problems view={view} title={title} onClose={onClose} />
          <Unchecked text={view.unchecked} />
          <Drift view={view} />
          <CustomSections {...{ view, timezone, actions, acceptance, choice }} />
          <Changes
            changes={view.changes}
            timezone={timezone}
            onUndo={canEdit && takesUndo(view) ? actions.undo : undefined}
            busy={actions.busy}
          />
          <Instructions view={view} />
          <Code code={view.code} />
        </div>
        <Problem text={actions.problem} className="text-body" />
        {canEdit ? (
          <DialogFooter className="sm:items-center sm:justify-between">
            <Discard actions={actions} count={view.changes.length} records={view.discard?.says} />
            <PublishButton {...{ view, actions, acceptance, choice }} />
          </DialogFooter>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
