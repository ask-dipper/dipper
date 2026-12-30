import type { DraftView, OutputInfo } from "@dipper/core/browser";
import { ArrowRightIcon, LockKeyholeIcon } from "lucide-react";
import { useCallback, useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../vendor/shadcn/dialog.tsx";
import type { Api } from "../api.ts";
import { formatAsOf } from "../data/as-of.ts";
import { useLoad } from "../data/load.ts";
import { useAction } from "../data/action.ts";
import { Unchecked } from "../drafts/unchecked.tsx";
import { Problem } from "../states/problem.tsx";

interface ReviewProps {
  readonly api: Pick<Api, "getDraft" | "publishDraft" | "discardDraft">;
  readonly app: string;
  readonly disabled: boolean;
  readonly version: number;
  readonly reopen: () => void;
  /** The client's time zone, which the change history's times are written in. */
  readonly timezone: string;
}

type Delta = NonNullable<DraftView["review"]>["changes"][number];

function display(value: Delta["before"]) {
  if (value === null) {
    return "Blank";
  }
  return String(value);
}

function CellChange({ change }: { readonly change: Delta }) {
  return (
    <div className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_1rem_minmax(0,1fr)] items-center gap-x-3 gap-y-1 border-b py-2 text-body tabular-nums last:border-0">
      <span className="break-all font-medium">
        {change.sheet}!{change.address}
      </span>
      <span className="text-right break-all text-fg-2" title={display(change.before)}>
        {change.shownBefore ?? display(change.before)}
      </span>
      <ArrowRightIcon aria-label="changes to" className="size-3.5 text-fg-3" />
      <span className="text-right break-all font-medium" title={display(change.after)}>
        {change.shownAfter ?? display(change.after)}
      </span>
      {change.previousFormula !== undefined ? (
        <code className="col-span-4 text-caption break-all text-fg-3 line-through">
          {change.previousFormula}
        </code>
      ) : null}
      {change.formula !== undefined ? (
        <code className="col-span-4 text-caption break-all text-fg-2">{change.formula}</code>
      ) : null}
    </div>
  );
}

export function Consumers({ output }: { readonly output: OutputInfo }): ReactNode {
  const names = output.consumers.slice(0, 5);
  const more = output.consumers.length - names.length;
  return (
    <p className="text-caption text-fg-2">
      {names.length > 0 ? `Used by ${names.join(", ")}` : "No formulas or apps use this range yet."}
      {more > 0 ? ` and ${String(more)} more` : ""}
    </p>
  );
}

function Changes({ view, timezone }: { readonly view: DraftView; readonly timezone: string }) {
  const { review } = view;
  if (!review) {
    return null;
  }
  return (
    <>
      <div className="max-h-[54dvh] space-y-4 overflow-y-auto pr-1">
        {review.outputs.map((output) => {
          const tab = view.app?.workbook?.sheets.find((s) => s.id === output.sheetId);
          return (
            <section key={output.id} className="space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-body">
                {output.protected ? (
                  <LockKeyholeIcon aria-label="Protected" className="size-3.5 text-fg-2" />
                ) : null}
                <strong className="break-all">{output.name}</strong>
                <span className="text-fg-2">
                  {tab?.name}!{output.range}
                </span>
              </div>
              <Consumers output={output} />
            </section>
          );
        })}
        {review.total > 0 ? (
          <div className="border-t">
            {review.changes.map((c) => (
              <CellChange key={`${c.sheet}!${c.address}`} change={c} />
            ))}
          </div>
        ) : null}
        {review.total > review.changes.length ? (
          <p className="text-caption text-fg-2">
            Showing the first {review.changes.length} of {review.total} changes.
          </p>
        ) : null}
        {view.changes.length > 0 ? (
          <details className="text-caption text-fg-2">
            <summary className="cursor-pointer">Change history · {view.changes.length}</summary>
            {view.changes.map((line) => (
              <div key={line.id} className="mt-2">
                <p className="font-medium">{line.summary}</p>
                {line.by} · {formatAsOf(line.at, timezone, new Date())}
              </div>
            ))}
          </details>
        ) : null}
      </div>
      {view.problems.length > 0 ? (
        <Problem text={`Fix these issues before publishing. ${view.problems.join(", ")}`} />
      ) : null}
      <Unchecked text={view.unchecked} />
    </>
  );
}

function Message({ discard }: { readonly discard: boolean }) {
  return (
    <DialogHeader>
      <DialogTitle>{discard ? "Discard shared draft?" : "Review draft"}</DialogTitle>
      <DialogDescription>
        {discard
          ? "This removes the pending changes for all editors. Saved formatting and independent edits stay in the workbook."
          : "Only editors can see the draft. Publishing updates the workbook and its linked apps."}
      </DialogDescription>
    </DialogHeader>
  );
}
function Actions({
  busy,
  discard,
  finish,
  view,
  setDiscard,
}: {
  readonly busy: boolean;
  readonly discard: boolean;
  readonly finish: () => void;
  readonly view: DraftView;
  readonly setDiscard: (value: boolean) => void;
}) {
  return (
    <DialogFooter>
      <Button
        disabled={busy}
        variant="outline"
        onClick={() => {
          setDiscard(!discard);
        }}
      >
        {discard ? "Back" : "Discard…"}
      </Button>
      <Button
        variant={discard ? "destructive" : "default"}
        disabled={busy || (!discard && view.problems.length > 0)}
        onClick={finish}
      >
        {discard ? "Discard draft" : "Publish"}
      </Button>
    </DialogFooter>
  );
}
function Review({
  api,
  app,
  version,
  reopen,
  timezone,
  close,
}: ReviewProps & { readonly close: () => void }) {
  const current = useLoad(useCallback(async () => api.getDraft(app), [api, app]));
  const view = current.state === "loaded" ? current.value : undefined;
  const { busy, problem, run } = useAction();
  const [discard, setDiscard] = useState(false);
  const stale = view !== undefined && view.version !== version;
  function finish() {
    run(async () => {
      if (discard) {
        await api.discardDraft(app, version);
      } else {
        await api.publishDraft(app, version);
      }
      close();
      reopen();
    });
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) {
          close();
        }
      }}
    >
      <DialogContent className="max-h-[92dvh] overflow-y-auto rounded-card shadow-pop sm:max-w-lg">
        <Message discard={discard} />
        {current.state === "failed" ? <p role="alert">{current.message}</p> : null}
        {current.state === "loading" ? <p role="status">Checking changes…</p> : null}
        {view ? <Changes view={view} timezone={timezone} /> : null}
        <Problem text={problem} className="text-body text-destructive" />
        {stale ? <Button onClick={reopen}>Reload newer draft</Button> : null}
        {view && !stale ? <Actions {...{ busy, discard, finish, view, setDiscard }} /> : null}
      </DialogContent>
    </Dialog>
  );
}

export function ReviewDraft(props: ReviewProps): ReactNode {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        disabled={props.disabled}
        onClick={() => {
          setOpen(true);
        }}
      >
        <span aria-hidden="true" className="size-1.5 rounded-full bg-warning" />
        Review draft
      </Button>
      {open ? (
        <Review
          {...props}
          close={() => {
            setOpen(false);
          }}
        />
      ) : null}
    </>
  );
}
