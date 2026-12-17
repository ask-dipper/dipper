import { field } from "../../inputs/fields.tsx";
import { mentionTag, type NoteDetail, type NoteView, type References } from "@dipper/core/browser";
import { Check, ChevronRight, Download, Flag, MessageCircle, Pencil, Trash2 } from "lucide-react";
import { useRef, useState, type ReactNode, type RefObject } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { DropdownMenuItem, DropdownMenuSeparator } from "../../../vendor/shadcn/dropdown-menu.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { ActionDialog } from "../../components/action-dialog.tsx";
import { AnswerMarkdown } from "../../chat/messages.tsx";
import { MENU_ITEM, MoreMenu } from "../../components/more-menu.tsx";
import { useAction } from "../../data/action.ts";
import { reportWrote } from "../../data/change-signal.ts";
import { usePageChat } from "../../page-chat.ts";
import { Problem } from "../../states/problem.tsx";
import { dateLabel, Freshness, NoteIcon, ReviewDays } from "../../context/controls.tsx";
import { Link } from "../../navigation/router.tsx";
import { CheckField } from "./field-check.tsx";
import { NoteLinks } from "./references.tsx";
import { noteApi, objectPath } from "../../context/notes-api.ts";

interface Props {
  note: NoteDetail;
  timezone: string;
}

const PROSE =
  "max-w-[68ch] text-[14px] leading-[1.65] text-foreground [&_code]:rounded [&_code]:bg-sunken [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:text-[13px] [&_h1]:mt-5 [&_h1]:mb-2 [&_h1]:text-[18px] [&_h1]:font-semibold [&_h1]:tracking-tight [&_h2]:mt-4 [&_h2]:mb-2 [&_h2]:text-[14px] [&_h2]:font-semibold [&_li]:my-1 [&_ol]:my-3 [&_p]:mb-3 [&_p:last-child]:mb-0 [&_strong]:font-semibold [&_ul]:my-3";

function RevisionChecks({ checks, timezone }: { checks: NoteDetail["checks"]; timezone: string }) {
  return checks.map((check, i) => (
    <p key={i} className="text-[12.5px] leading-relaxed text-fg-2">
      {check.kind} by {check.by} on {dateLabel(check.at, timezone)} · {check.evidence}
      {check.expiresAt !== undefined &&
        ` · Review deadline ${dateLabel(check.expiresAt, timezone)}`}
      {check.invalidatedAt !== undefined &&
        ` · Item changed ${dateLabel(check.invalidatedAt, timezone)}`}
    </p>
  ));
}

function History({ note, timezone }: Props) {
  const [open, setOpen] = useState(false);
  return (
    <footer className="border-t border-line-faint pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[12.5px] text-fg-3 tabular-nums">
          By {note.createdBy} · Updated {dateLabel(note.at, timezone)}
        </p>
        <Button
          type="button"
          variant="outline"
          size="xs"
          aria-expanded={open}
          onClick={() => {
            setOpen((shown) => !shown);
          }}
        >
          <ChevronRight
            aria-hidden="true"
            className={cn("transition-transform duration-150", open && "rotate-90")}
          />
          History
        </Button>
      </div>
      {open && (
        <div className="mt-4 grid gap-4 border-t border-line-faint pt-4 text-[13px] text-fg-2 tabular-nums">
          <p className="text-[12.5px] text-fg-3">Created {dateLabel(note.createdAt, timezone)}</p>
          {[note, ...note.history].map((rev) => (
            <div
              key={rev.revision}
              className="grid gap-1.5 border-t border-line-faint pt-3 first:border-t-0 first:pt-0"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-medium text-foreground">
                  {rev.title} · Revision {rev.revision}
                </span>
                <span className="text-[12.5px] text-fg-3">
                  Approved by {rev.approvedBy} · {dateLabel(rev.at, timezone)}
                </span>
              </div>
              {rev.revision !== note.revision && (
                <AnswerMarkdown text={rev.body} className="max-w-[68ch] text-[13px] text-fg-2" />
              )}
              <RevisionChecks checks={rev.checks} timezone={timezone} />
            </div>
          ))}
        </div>
      )}
    </footer>
  );
}

function CheckForm({
  note,
  dispute,
  cancel,
}: {
  note: NoteView;
  dispute: boolean;
  cancel: () => void;
}): ReactNode {
  const [days, set] = useState(note.days);
  const [evidence, write] = useState("");
  const { run, busy, problem } = useAction();
  return (
    <form
      className="mt-2 grid gap-3 rounded-control bg-sunken p-4"
      onSubmit={(e) => {
        e.preventDefault();
        run(async () => {
          await noteApi.check(
            { id: note.id, version: note.version, evidence, ...(dispute ? {} : { days }) },
            dispute,
          );
          reportWrote();
          cancel();
        });
      }}
    >
      <label className="grid gap-1.5 text-[13px] font-medium text-foreground">
        {dispute ? "Contrary evidence" : "Evidence for this revision"}
        <textarea
          className={field}
          required
          maxLength={4000}
          value={evidence}
          onChange={(e) => {
            write(e.target.value);
          }}
        />
      </label>
      {!dispute && <ReviewDays days={days} set={set} />}
      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={cancel}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={busy || evidence.trim() === ""}>
          {dispute ? "Mark disputed" : "Confirm verification"}
        </Button>
      </div>
      <Problem text={problem} />
    </form>
  );
}

function Evidence({ note, timezone }: Props) {
  const [mode, set] = useState<"verify" | "dispute">();
  const check = note.checks.at(-1);
  return (
    <section className="grid gap-2.5 border-t border-line-faint pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-[13px] font-medium text-fg-3">Verification</h3>
          <Freshness status={note.status} />
        </div>
        {note.canEdit && mode === undefined && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                set("verify");
              }}
            >
              <Check aria-hidden="true" />
              {note.status === "Verified" ? "Verify again" : "Verify"}
            </Button>
            {note.status !== "Disputed" && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  set("dispute");
                }}
              >
                <Flag aria-hidden="true" />
                Dispute
              </Button>
            )}
          </div>
        )}
      </div>
      <StaleReason note={note} />
      {check !== undefined && (
        <p className="max-w-[68ch] text-[13px] leading-relaxed text-fg-2 tabular-nums">
          {check.kind} by {check.by} · {dateLabel(check.at, timezone)}
          {check.expiresAt !== undefined &&
            ` · ${note.status === "Verified" ? "Expires" : "Review deadline"} ${dateLabel(check.expiresAt, timezone)}`}{" "}
          · {check.evidence}
        </p>
      )}
      <CheckField note={note} />
      {mode !== undefined && (
        <CheckForm
          note={note}
          dispute={mode === "dispute"}
          cancel={() => {
            set(undefined);
          }}
        />
      )}
    </section>
  );
}

export function DownloadNote({ id }: { id?: string }): ReactNode {
  const action = useAction({ again: true });
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        disabled={action.busy}
        onClick={() => {
          action.run(async () => noteApi.download(id));
        }}
      >
        <Download aria-hidden="true" />
        {id === undefined ? "Download shared notes" : "Download Markdown"}
      </Button>
      <Problem text={action.problem} />
    </>
  );
}

export function Reader({
  note,
  timezone,
  edit,
  removed,
  references,
}: Props & { edit: () => void; removed: () => void; references?: References }): ReactNode {
  const [removing, setRemoving] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
  const download = useAction({ again: true });
  return (
    <article className="grid min-w-0 gap-5 text-[14px] wrap-anywhere">
      <Heading
        note={note}
        edit={edit}
        downloadBusy={download.busy}
        moreRef={moreRef}
        onDownload={() => {
          download.run(async () => noteApi.download(note.id));
        }}
        onRequestRemove={() => {
          setRemoving(true);
        }}
      />
      <Problem text={download.problem} />
      {note.reviewReason !== undefined && (
        <p className="rounded-control bg-sunken px-3.5 py-2.5 text-[13px] text-fg-2">
          {note.reviewReason}
        </p>
      )}
      <div className="border-t border-line-faint pt-5">
        <AnswerMarkdown text={note.body} className={PROSE} />
      </div>
      <Evidence note={note} timezone={timezone} />
      <div className="border-t border-line-faint pt-4">
        <NoteLinks id={note.id} initial={references} />
      </div>
      <History note={note} timezone={timezone} />
      {removing && (
        <ActionDialog
          title="Remove note"
          description={`Remove “${note.title}”? Dipper will stop using it as context.`}
          submit={{ label: "Remove note", busy: "Removing…" }}
          destructive
          returnFocusTo={moreRef}
          onSubmit={async () => {
            await noteApi.remove(note);
            removed();
          }}
          onClose={() => {
            setRemoving(false);
          }}
        />
      )}
    </article>
  );
}

function NoteOverflowMenu({
  canEdit,
  downloadBusy,
  moreRef,
  onDownload,
  onRequestRemove,
}: {
  canEdit: boolean;
  downloadBusy: boolean;
  moreRef: RefObject<HTMLButtonElement | null>;
  onDownload: () => void;
  onRequestRemove: () => void;
}) {
  const openingRemoveRef = useRef(false);
  return (
    <MoreMenu
      label="Note actions"
      triggerRef={moreRef}
      onCloseAutoFocus={(event) => {
        if (openingRemoveRef.current) {
          openingRemoveRef.current = false;
          event.preventDefault();
          onRequestRemove();
        }
      }}
    >
      <DropdownMenuItem className={MENU_ITEM} disabled={downloadBusy} onSelect={onDownload}>
        <Download aria-hidden="true" className="size-4 text-fg-2" />
        Download Markdown
      </DropdownMenuItem>
      {canEdit && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className={cn(MENU_ITEM, "text-destructive focus:text-destructive")}
            onSelect={() => {
              openingRemoveRef.current = true;
            }}
          >
            <Trash2 aria-hidden="true" className="size-4" />
            Remove note
          </DropdownMenuItem>
        </>
      )}
    </MoreMenu>
  );
}

function HeadingActions({
  note,
  edit,
  downloadBusy,
  moreRef,
  onDownload,
  onRequestRemove,
}: {
  note: NoteDetail;
  edit: () => void;
  downloadBusy: boolean;
  moreRef: RefObject<HTMLButtonElement | null>;
  onDownload: () => void;
  onRequestRemove: () => void;
}) {
  const chat = usePageChat();
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2">
      {chat && (
        <Button
          size="sm"
          variant="outline"
          data-dipper-launch=""
          onClick={() => {
            const link = mentionTag({
              kind: "note",
              id: note.id.slice(5),
              words: note.title,
            });
            chat.ask({ text: `Explain ${link} and its evidence.` });
          }}
        >
          <MessageCircle aria-hidden="true" />
          Ask Dipper
        </Button>
      )}
      {note.canEdit && (
        <Button size="sm" variant="outline" onClick={edit}>
          <Pencil aria-hidden="true" />
          Edit
        </Button>
      )}
      <NoteOverflowMenu
        canEdit={note.canEdit}
        downloadBusy={downloadBusy}
        moreRef={moreRef}
        onDownload={onDownload}
        onRequestRemove={onRequestRemove}
      />
    </div>
  );
}

function HeadingMeta({ note }: { note: NoteDetail }) {
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[13px] text-fg-2">
      <span className="inline-flex items-center gap-1.5">
        <span className="text-fg-3">
          <NoteIcon type={note.type} />
        </span>
        {note.home === "personal" || note.home === "standalone" ? (
          <span className="font-medium text-foreground">{note.homeTitle}</span>
        ) : (
          <Link
            className="font-medium text-foreground underline decoration-line-strong underline-offset-2 hover:decoration-current"
            href={objectPath(note.home)}
          >
            {note.homeTitle}
          </Link>
        )}
      </span>
      <span aria-hidden="true" className="text-fg-3">
        ·
      </span>
      <span>{note.type}</span>
      <span aria-hidden="true" className="text-fg-3">
        ·
      </span>
      <span>{note.audience}</span>
      <span aria-hidden="true" className="text-fg-3">
        ·
      </span>
      <span>{note.inclusion === "Reference" ? "When relevant" : "Always include"}</span>
    </p>
  );
}

function Heading(props: {
  note: NoteDetail;
  edit: () => void;
  downloadBusy: boolean;
  moreRef: RefObject<HTMLButtonElement | null>;
  onDownload: () => void;
  onRequestRemove: () => void;
}) {
  return (
    <header className="grid gap-2.5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 className="min-w-0 grow basis-[min(100%,18rem)] text-[20px] font-semibold leading-snug tracking-tight text-foreground">
          {props.note.title}
        </h2>
        <HeadingActions {...props} />
      </div>
      <HeadingMeta note={props.note} />
    </header>
  );
}

function StaleReason({ note }: { note: NoteDetail }) {
  const check = note.checks.at(-1);
  if (note.status !== "Stale") {
    return null;
  }
  return (
    <p className="text-[13px] text-warning">
      {check?.invalidatedAt === undefined ? "Verification ended." : "The item changed."} Check
      before relying on it.
    </p>
  );
}
