import { field } from "../../inputs/fields.tsx";
import { mentionTag, type NoteDetail, type NoteView } from "@dipper/core/browser";
import { Download, MessageCircle } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { ConfirmRemove } from "../../components/confirm-remove.tsx";
import { MarkdownText } from "../../components/markdown.tsx";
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
function History({ note, timezone }: Props) {
  return (
    <details className="border-t border-line-faint pt-4 text-xs text-fg-2">
      <summary className="cursor-pointer">
        By {note.createdBy} · Updated {dateLabel(note.at, timezone)} · History
      </summary>
      <p className="mt-2">Created {dateLabel(note.createdAt, timezone)}</p>
      {[note, ...note.history].map((rev) => (
        <div key={rev.revision} className="mt-4 grid gap-2">
          <strong>
            {rev.title} · Revision {rev.revision}
          </strong>
          <span>
            Approved by {rev.approvedBy} · {dateLabel(rev.at, timezone)}
          </span>
          {rev.revision !== note.revision && <MarkdownText text={rev.body} />}
          {rev.checks.map((check, i) => (
            <p key={i}>
              {check.kind} by {check.by} on {dateLabel(check.at, timezone)} · {check.evidence}
              {check.expiresAt !== undefined &&
                ` · Review deadline ${dateLabel(check.expiresAt, timezone)}`}
              {check.invalidatedAt !== undefined &&
                ` · Item changed ${dateLabel(check.invalidatedAt, timezone)}`}
            </p>
          ))}
        </div>
      ))}
    </details>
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
      className="grid gap-3"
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
      <label>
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
        <Button type="button" variant="ghost" disabled={busy} onClick={cancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy || evidence.trim() === ""}>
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
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Freshness status={note.status} />
        <StaleReason note={note} />
        {note.canEdit && mode === undefined && (
          <div className="ml-auto flex gap-1">
            <Button
              variant="ghost"
              size="xs"
              className="text-info"
              onClick={() => {
                set("verify");
              }}
            >
              {note.status === "Verified" ? "Verify again" : "Verify"}
            </Button>
            {note.status !== "Disputed" && (
              <Button
                variant="ghost"
                size="xs"
                onClick={() => {
                  set("dispute");
                }}
              >
                Dispute
              </Button>
            )}
          </div>
        )}
      </div>
      {check !== undefined && (
        <p className="text-xs leading-5 text-fg-2">
          {check.kind} by {check.by} · {dateLabel(check.at, timezone)}
          {check.expiresAt !== undefined &&
            ` · ${note.status === "Verified" ? "Expires" : "Review deadline"} ${dateLabel(check.expiresAt, timezone)}`}{" "}
          · {check.evidence}
        </p>
      )}
      {mode !== undefined && (
        <CheckForm
          note={note}
          dispute={mode === "dispute"}
          cancel={() => {
            set(undefined);
          }}
        />
      )}
    </div>
  );
}

export function DownloadNote({ id }: { id?: string }): ReactNode {
  const action = useAction({ again: true });
  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        disabled={action.busy}
        onClick={() => {
          action.run(async () => noteApi.download(id));
        }}
      >
        <Download />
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
}: Props & { edit: () => void; removed: () => void }): ReactNode {
  const chat = usePageChat();
  return (
    <article className="grid min-w-0 gap-5 text-sm wrap-anywhere">
      <Heading note={note} edit={edit} />
      {note.reviewReason !== undefined && (
        <p className="rounded-control bg-sunken p-3 text-fg-2">{note.reviewReason}</p>
      )}
      <Evidence note={note} timezone={timezone} />
      <CheckField note={note} />
      <MarkdownText text={note.body} />
      <div className="flex flex-wrap items-center gap-2">
        {chat && (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              const link = mentionTag({ kind: "note", id: note.id.slice(5), words: note.title });
              chat.ask({ text: `Explain ${link} and its evidence.` });
            }}
          >
            <MessageCircle />
            Ask Dipper
          </Button>
        )}
        <DownloadNote id={note.id} />
        {note.canEdit && (
          <ConfirmRemove
            name={note.title}
            variant="ghost"
            onConfirm={async () => {
              await noteApi.remove(note);
              removed();
            }}
          />
        )}
      </div>
      <NoteLinks id={note.id} />
      <History note={note} timezone={timezone} />
    </article>
  );
}

function Heading({ note, edit }: { note: NoteDetail; edit: () => void }) {
  return (
    <div className="flex flex-wrap items-start gap-3">
      <div className="mr-auto grid min-w-0 gap-2">
        <p className="flex flex-wrap items-center gap-1.5 text-xs text-fg-2">
          <NoteIcon type={note.type} />
          {note.home === "personal" || note.home === "standalone" ? (
            note.homeTitle
          ) : (
            <Link className="text-info" href={objectPath(note.home)}>
              {note.homeTitle}
            </Link>
          )}{" "}
          · {note.audience} · {note.type} ·{" "}
          {note.inclusion === "Reference" ? "When relevant" : "Always include"}
        </p>
        <h2 className="text-xl font-semibold">{note.title}</h2>
      </div>
      {note.canEdit && (
        <Button size="sm" variant="secondary" onClick={edit}>
          Edit
        </Button>
      )}
    </div>
  );
}

function StaleReason({ note }: { note: NoteDetail }) {
  const check = note.checks.at(-1);
  return (
    <>
      {note.status === "Stale" && (
        <span>
          {check?.invalidatedAt === undefined ? "Verification ended." : "The item changed."} Check
          before relying on it.
        </span>
      )}
    </>
  );
}
