// One entry beside the list: its whole text, where it came from, and ways to put it right.
// Developers and admins also get its history and the entry as Dipper keeps it.
import type { NoteView } from "@dipper/core/browser";
import { XIcon } from "lucide-react";
import { useCallback, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import type { Api, Session } from "../../api.ts";
import { CARD } from "../../components/card-style.ts";
import { ConfirmRemove } from "../../components/confirm-remove.tsx";
import { markdownPreview } from "../../components/markdown-preview.ts";
import { MarkdownText } from "../../components/markdown.tsx";
import { More } from "../../components/more.tsx";
import { Tag } from "../../components/tag.tsx";
import { useAction } from "../../data/action.ts";
import type { Clock } from "../../data/clock.ts";
import { useLoad } from "../../data/load.ts";
import { dayOf } from "../../data/when.ts";
import { usePageChat } from "../../page-chat.ts";
import { Loaded } from "../../states/loaded.tsx";
import { Problem } from "../../states/problem.tsx";
import { isDraft, isMarkdown, KINDS, writerOf, type Entry } from "./entries.ts";
import { NoteForm } from "./note-form.tsx";

export type DetailApi = Pick<
  Api,
  | "noteHistory"
  | "publishNote"
  | "reviseNote"
  | "correctNote"
  | "withdrawNote"
  | "removeTerm"
  | "removeEvent"
  | "getSkillSteps"
>;

interface DetailProps {
  readonly api: DetailApi;
  readonly entry: Entry;
  readonly session: Session;
  readonly builder: boolean;
  readonly clock: Clock;
  /** Reads the list again after a change, and closes this when the entry is gone. */
  readonly onChanged: () => void;
  readonly onClose: () => void;
}

function Fact({
  name,
  children,
}: {
  readonly name: string;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <div className="flex flex-col gap-1">
      <h3 className="text-caption font-medium text-fg-3">{name}</h3>
      <div className="text-label wrap-anywhere text-foreground">{children}</div>
    </div>
  );
}

const HISTORY = {
  draft: "wrote a draft of",
  published: "published",
  replaced: "published",
  withdrawn: "published, now removed,",
  erased: "published, now erased,",
} as const;

function History({
  api,
  id,
  me,
  clock,
}: {
  readonly api: DetailApi;
  readonly id: string;
  readonly me: string | null;
  readonly clock: Clock;
}): ReactNode {
  const load = useLoad(useCallback(async () => api.noteHistory(id), [api, id]));
  return (
    <Fact name="History">
      <Loaded load={load}>
        {(versions) => (
          <ul className="flex flex-col gap-1">
            {versions.map(({ revision, state, author, recordedAt, publishedAt, text }) => (
              <li key={revision}>
                {dayOf(publishedAt ?? recordedAt, clock.now, clock.timezone)}:{" "}
                {writerOf(author, me)} {HISTORY[state]} “{markdownPreview(text)}”
              </li>
            ))}
          </ul>
        )}
      </Loaded>
    </Fact>
  );
}

function Steps({ api, name }: { readonly api: DetailApi; readonly name: string }): ReactNode {
  const load = useLoad(useCallback(async () => api.getSkillSteps(name), [api, name]));
  return (
    <Fact name="What Dipper follows">
      <Loaded load={load}>
        {(text) => <MarkdownText text={text} className="h-auto text-label" />}
      </Loaded>
    </Fact>
  );
}

/** What a note has beside its words: what backs it up, and who said it is wrong. */
function NoteFacts({ note, me }: { readonly note: NoteView; readonly me: string | null }) {
  const { evidenceLabels = [], correctedBy = [], corrects } = note;
  return (
    <>
      {evidenceLabels.length === 0 ? null : (
        <Fact name="Backed up by">{evidenceLabels.join(", ")}</Fact>
      )}
      {corrects === undefined ? null : (
        <Fact name="Corrects">
          {writerOf(corrects.author, me)}
          {corrects.excerpt === undefined ? "" : `: “${markdownPreview(corrects.excerpt)}”`}
        </Fact>
      )}
      {correctedBy.length === 0 ? null : (
        <Fact name="Corrected by">
          {correctedBy.map(({ author }) => writerOf(author, me)).join(", ")}
        </Fact>
      )}
    </>
  );
}

function Facts({ api, entry, session, builder, clock }: DetailProps): ReactNode {
  const { about, by, at } = entry;
  const day = at === undefined ? undefined : dayOf(at, clock.now, clock.timezone);
  const from = [by, day].filter((part) => part !== undefined).join(", ");
  return (
    <>
      <Fact name={entry.kind === "event" ? "When" : "About"}>{about}</Fact>
      {from === "" ? null : <Fact name="From">{from}</Fact>}
      {entry.kind === "note" ? <NoteFacts note={entry.raw} me={session.current} /> : null}
      {entry.kind === "instruction" ? <Steps api={api} name={entry.raw.name} /> : null}
      {builder && entry.kind === "note" ? (
        <History api={api} id={entry.raw.id} me={session.current} clock={clock} />
      ) : null}
      {builder ? (
        <More label="Raw entry">
          <pre className="max-h-80 overflow-auto rounded-chip bg-sunken p-3 font-mono text-caption whitespace-pre-wrap wrap-anywhere text-fg-2">
            {JSON.stringify(entry.raw, null, 2)}
          </pre>
        </More>
      ) : null}
    </>
  );
}

const mine = (note: NoteView, session: Session): boolean =>
  note.author.toLowerCase() === session.current?.toLowerCase();

type NoteActionsProps = Pick<DetailProps, "api" | "session" | "onChanged" | "onClose"> & {
  readonly note: NoteView;
};

/** The box for new words, which replace the person's own or stand beside someone else's. */
function NoteEditor({
  api,
  note,
  own,
  onDone,
}: Pick<NoteActionsProps, "api" | "note"> & {
  readonly own: boolean;
  readonly onDone: (saved: boolean) => void;
}): ReactNode {
  return (
    <NoteForm
      label={own ? "The note" : "Your correction"}
      placeholder="What is right instead?"
      {...(own ? { starts: note.text } : {})}
      save={own ? "Save" : "Publish correction"}
      onCancel={() => {
        onDone(false);
      }}
      onSave={async (text) => {
        await (own ? api.reviseNote(note, text) : api.correctNote(note, text));
        onDone(true);
      }}
    />
  );
}

/** A person changes their own note. Beside someone else's they write a correction of their own. */
function NoteActions({ api, note, session, onChanged, onClose }: NoteActionsProps): ReactNode {
  const [editing, setEditing] = useState(false);
  const { busy, problem, run } = useAction({ again: true });
  const own = mine(note, session);
  if (editing) {
    return (
      <NoteEditor
        {...{ api, note, own }}
        onDone={(saved) => {
          setEditing(false);
          if (saved) {
            onChanged();
          }
        }}
      />
    );
  }
  const draft = note.state === "draft";
  return (
    <>
      <div className="flex flex-wrap gap-2">
        {draft ? (
          <Button
            size="sm"
            disabled={busy}
            onClick={() => {
              run(async () => {
                await api.publishNote(note);
                onChanged();
              });
            }}
          >
            Share it
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setEditing(true);
          }}
        >
          Correct
        </Button>
        {!draft && (own || session.admin) ? (
          <ConfirmRemove
            name="this note"
            onConfirm={async () => {
              await api.withdrawNote(note);
              onClose();
              onChanged();
            }}
          />
        ) : null}
      </div>
      <Problem text={problem} />
    </>
  );
}

/** What the person starts typing in the chat to change an entry chat keeps. */
function changeRequest(entry: Entry): string | undefined {
  switch (entry.kind) {
    case "event":
      return `Change the event “${entry.raw.title}”: `;
    case "word":
      return `Change what “${entry.raw.title}” means: `;
    case "instruction":
      return `Change the instruction ${entry.raw.name}: `;
    case "brand":
      return "Change our brand context: ";
    case "note":
    case "change":
      return undefined;
  }
}

/** Who can change an entry that isn't a note: the same people its command lets. */
function canChange({ kind }: Entry, { role, admin }: Session): boolean {
  return kind === "brand" ? admin : role === "editor" || role === "developer";
}

function OtherActions({ api, entry, session, onChanged, onClose }: DetailProps): ReactNode {
  const askAbout = usePageChat()?.askAbout;
  const draft = changeRequest(entry);
  if (draft === undefined || !canChange(entry, session)) {
    return null;
  }
  const remove =
    entry.kind === "event"
      ? async () => api.removeEvent(entry.raw.id, entry.raw.revision)
      : entry.kind === "word"
        ? async () => api.removeTerm(entry.raw.id)
        : undefined;
  return (
    <div className="flex flex-wrap gap-2">
      {askAbout === undefined ? null : (
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            askAbout({ draft });
          }}
        >
          Correct in chat
        </Button>
      )}
      {remove === undefined ? null : (
        <ConfirmRemove
          name={entry.text}
          onConfirm={async () => {
            await remove();
            onClose();
            onChanged();
          }}
        />
      )}
    </div>
  );
}

function EntryText({ entry }: { readonly entry: Entry }): ReactNode {
  const look = "max-h-96 overflow-y-auto text-body leading-relaxed wrap-anywhere text-foreground";
  return isMarkdown(entry) ? (
    <MarkdownText
      text={entry.text}
      className={cn(
        look,
        "h-auto [&_:is(h1,h2,h3)]:mb-2 [&_li]:mb-1.5 [&_li]:ml-5 [&_ul]:mb-2 [&_ol]:mb-2",
      )}
    />
  ) : (
    <p className={cn(look, "whitespace-pre-wrap")}>{entry.text}</p>
  );
}

export function Detail(props: DetailProps): ReactNode {
  const { entry, onClose } = props;
  return (
    <aside
      aria-label={KINDS[entry.kind].one}
      className={cn(CARD, "flex min-w-0 flex-col gap-4 p-5 max-lg:order-first")}
    >
      <div className="flex items-center justify-between">
        <Tag>{isDraft(entry) ? "Draft, only you can see it" : KINDS[entry.kind].one}</Tag>
        <Button size="icon-sm" variant="ghost" aria-label="Close" onClick={onClose}>
          <XIcon aria-hidden />
        </Button>
      </div>
      <EntryText entry={entry} />
      <Facts {...props} />
      {entry.kind === "note" ? (
        <NoteActions key={entry.key} {...props} note={entry.raw} />
      ) : (
        <OtherActions {...props} />
      )}
    </aside>
  );
}
