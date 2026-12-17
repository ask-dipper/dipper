import { Choice } from "../../inputs/fields.tsx";
import {
  WorkingNotes,
  WorkingNote,
  WorkingKey,
  type ChangeWorking,
  workingTitle,
  nextChecks,
  type NoteFilter,
} from "@dipper/core/browser";
import { Clock3, Lock, MessageCircle } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { api, run } from "../../api.ts";
import { DayPopover } from "../../inputs/day-picker.tsx";
import { ConfirmRemove } from "../../components/confirm-remove.tsx";
import { useAction } from "../../data/action.ts";
import { useClock } from "../../data/clock.ts";
import { reportWrote } from "../../data/change-signal.ts";
import { Link } from "../../navigation/router.tsx";
import { usePageChat } from "../../page-chat.ts";
import { Problem } from "../../states/problem.tsx";
import { dateLabel } from "../../context/controls.tsx";
import { useCurrent } from "../../data/current.ts";
import { objectPath } from "../../context/notes-api.ts";

export const workingApi = {
  list: async (signal: AbortSignal): Promise<WorkingNote[]> =>
    run("working.list", {}, WorkingNotes, signal),
  resume: async (key: WorkingKey): Promise<WorkingNote> => run("working.resume", key, WorkingNote),
  edit: async (input: ChangeWorking): Promise<void> => {
    await run("working.edit", input, WorkingKey);
    reportWrote();
  },
  remove: async (key: WorkingKey): Promise<void> => {
    await run("working.remove", key, WorkingKey);
    reportWrote();
  },
};
export function matchesLead(note: WorkingNote, filter: NoteFilter): boolean {
  if (
    filter.visibility === "Shared" ||
    filter.status !== undefined ||
    filter.type !== undefined ||
    filter.home !== undefined
  ) {
    return false;
  }
  const words = [
    workingTitle(note.topic),
    note.next,
    note.date,
    ...note.evidence.map((item) => item.title),
  ];
  return words
    .join(" ")
    .toLowerCase()
    .includes((filter.text ?? "").trim().toLowerCase());
}
export function useWorking(
  filter: NoteFilter,
  enabled: boolean,
): { items: WorkingNote[]; timezone: string; error?: string; busy: boolean } {
  const clock = useClock(api);
  const load = useCurrent(enabled ? workingApi.list : undefined);
  const items =
    enabled && load.state === "loaded" ? load.value.filter((row) => matchesLead(row, filter)) : [];
  return {
    items,
    timezone: clock?.timezone ?? "UTC",
    busy: enabled && load.state === "loading",
    ...(load.state === "failed" ? { error: load.message } : {}),
  };
}
interface Props {
  note: WorkingNote;
  timezone: string;
}
export function WorkingRow({
  note,
  timezone,
  active,
  open,
}: Props & { active: boolean; open: (id: string) => void }): ReactNode {
  return (
    <button
      type="button"
      className="grid w-full gap-2 border-t border-line-faint p-4 text-left text-sm first:border-0 hover:bg-hover focus-visible:outline-offset-[-3px] aria-current:bg-selected"
      aria-current={active}
      onClick={() => {
        open(note.id);
      }}
    >
      <span className="flex flex-wrap items-start justify-between gap-2">
        <span className="font-semibold">{workingTitle(note.topic)}</span>
        <span className="rounded-full bg-sunken px-2 py-0.5 text-xs text-fg-2">Working note</span>
      </span>
      <span className="flex items-center gap-1.5 text-xs text-fg-2">
        <Clock3 aria-hidden className="size-3" />
        Expires {dateLabel(note.expiresAt, timezone)}
      </span>
    </button>
  );
}
function keyOf({ id, version }: WorkingKey) {
  return { id, version };
}
function CheckDay({ date, when }: { date: string; when: (day: string) => void }) {
  const id = useId();
  const today = new Date();
  return (
    <div className="grid gap-2">
      <label htmlFor={id}>Day or load to check (optional)</label>
      <div className="flex flex-wrap gap-2">
        <DayPopover
          id={id}
          day={date === "" ? undefined : date}
          trigger={date === "" ? "Choose date" : date}
          defaultMonth={today}
          startMonth={new Date(1900, 0, 1)}
          endMonth={new Date(today.getFullYear() + 10, 11, 1)}
          onChange={when}
        />
        {date !== "" && (
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              when("");
            }}
          >
            Clear date
          </Button>
        )}
      </div>
    </div>
  );
}
function EditLead({ note, close }: { note: WorkingNote; close: () => void }) {
  const [next, choose] = useState(note.next);
  const [date, when] = useState(note.date ?? "");
  const action = useAction();
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        action.run(async () => {
          await workingApi.edit({ ...keyOf(note), next, ...(date === "" ? {} : { date }) });
          close();
        });
      }}
    >
      <label>
        Next check
        <Choice
          label="Next check"
          className="mt-1 w-full"
          value={next}
          options={nextChecks.map((value) => ({ label: value, value }))}
          onChange={(key) => {
            const match = nextChecks.find((value) => value === key);
            if (match !== undefined) {
              choose(match);
            }
          }}
        />
      </label>
      <CheckDay date={date} when={when} />
      <p className="text-xs text-fg-2">Editing keeps the original expiry and evidence.</p>
      <div className="flex gap-2">
        <Button type="submit" disabled={action.busy}>
          Save changes
        </Button>
        <Button type="button" variant="ghost" onClick={close}>
          Cancel
        </Button>
      </div>
      <Problem text={action.problem} />
    </form>
  );
}
function When({ note, timezone }: Props) {
  const form = new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: timezone,
  });
  return (
    <p className="flex flex-wrap gap-x-3 text-xs text-fg-2">
      <time dateTime={note.createdAt}>Saved {form.format(new Date(note.createdAt))}</time>
      <time dateTime={note.expiresAt}>
        Expires {form.format(new Date(note.expiresAt))} · {timezone}
      </time>
    </p>
  );
}
function Resume({ note }: Pick<Props, "note">) {
  const chat = usePageChat();
  const action = useAction({ again: true });
  if (!chat) {
    return <p>Set up chat to resume this investigation.</p>;
  }
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        disabled={action.busy}
        data-dipper-launch=""
        onClick={() => {
          action.run(async () => {
            const working = keyOf(note);
            await workingApi.resume(working);
            chat.ask({ text: "Resume my unfinished investigation.", working });
          });
        }}
      >
        <MessageCircle />
        Resume in new chat
      </Button>
      <Button
        variant="ghost"
        onClick={() => {
          chat.open(note.conversation);
        }}
      >
        Open original chat
      </Button>
      <Problem text={action.problem} />
    </div>
  );
}
export function WorkingReader({ note, timezone, done }: Props & { done: () => void }): ReactNode {
  const [editing, edit] = useState(false);
  return (
    <article className="grid gap-5 text-sm">
      <LeadHeader {...{ note, editing, edit, done }} />
      <When note={note} timezone={timezone} />
      {editing ? (
        <EditLead
          note={note}
          close={() => {
            edit(false);
          }}
        />
      ) : (
        <>
          <div className="grid gap-1">
            <strong>
              {note.next}
              {note.date === undefined ? "" : ` · ${note.date}`}
            </strong>
            <p className="text-fg-2">
              An unfinished check. Dipper will look at the evidence again when you resume.
            </p>
          </div>
          <Resume note={note} />
        </>
      )}
      <div className="grid gap-2 border-t border-line-faint pt-4">
        <h3 className="font-medium">Sources</h3>
        {note.evidence.map((item) => (
          <Link
            key={item.id}
            className="w-fit text-link hover:underline"
            href={objectPath(item.id)}
          >
            {item.title} · {item.kind}
          </Link>
        ))}
        <p className="text-xs text-fg-2">
          This lead disappears after seven days or when you remove the original chat.
        </p>
      </div>
    </article>
  );
}

function LeadHeader({
  note,
  editing,
  edit,
  done,
}: {
  note: WorkingNote;
  editing: boolean;
  edit: (value: boolean) => void;
  done: () => void;
}) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-2">
      <div className="grid gap-1">
        <p className="flex items-center gap-1 text-xs text-fg-2">
          <Lock aria-hidden className="size-3" /> Only you · Working note
        </p>
        <h2 className="text-xl font-semibold">{workingTitle(note.topic)}</h2>
      </div>
      {!editing && (
        <div className="flex gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              edit(true);
            }}
          >
            Edit
          </Button>
          <ConfirmRemove
            name="working note"
            variant="ghost"
            onConfirm={async () => {
              await workingApi.remove(keyOf(note));
              done();
            }}
          />
        </div>
      )}
    </header>
  );
}
