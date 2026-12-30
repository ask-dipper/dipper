// What a person can do about an entry that is wrong: change or correct a note here, and start a
// message in the chat for the rest, which has the checks and previews for each kind.
import type { ContextDocument, ContextKind, NoteView } from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import type { Api, Session } from "../../api.ts";
import { ConfirmRemove } from "../../components/confirm-remove.tsx";
import { useAction } from "../../data/action.ts";
import type { NoteWords } from "../../knowledge-api.ts";
import { usePageChat } from "../../page-chat.ts";
import { Problem } from "../../states/problem.tsx";
import { NoteForm } from "./note-form.tsx";

export type ActionsApi = Pick<
  Api,
  | "publishNote"
  | "reviseDraft"
  | "reviseNote"
  | "correctNote"
  | "withdrawNote"
  | "removeTerm"
  | "removeEvent"
>;

interface ActionsProps {
  readonly api: ActionsApi;
  readonly session: Session;
  /** Reads the list and the entry again after a change. */
  readonly onChanged: () => void;
  readonly onClose: () => void;
}

type NoteActionsProps = ActionsProps & {
  readonly note: NoteView;
  /** Topics other entries have, offered while the person types. */
  readonly topics: readonly string[];
};

const mine = (note: NoteView, session: Session): boolean =>
  note.author.toLowerCase() === session.current?.toLowerCase();

/** A draft stays private when its words change. Sharing it is a step of its own. */
async function saveWords(
  { api, note, own }: Pick<NoteActionsProps, "api" | "note"> & { readonly own: boolean },
  words: NoteWords,
): Promise<unknown> {
  if (!own) {
    return api.correctNote(note, words);
  }
  return note.state === "draft" ? api.reviseDraft(note, words) : api.reviseNote(note, words);
}

/** The form for new words, which replace the person's own or stand beside someone else's. */
function NoteEditor({
  api,
  note,
  own,
  topics,
  onDone,
}: Pick<NoteActionsProps, "api" | "note" | "topics"> & {
  readonly own: boolean;
  readonly onDone: (saved: boolean) => void;
}): ReactNode {
  const { title, text, topics: about = [], aliases = [] } = note;
  return (
    <NoteForm
      label={own ? "The note" : "Your correction"}
      placeholder="What is right instead?"
      topics={topics}
      starts={
        own
          ? { title, text, topics: about, aliases }
          : { title: "", text: "", topics: about, aliases: [] }
      }
      titleHint={
        own && note.titleDerived === true
          ? "This note is from before notes had titles, so this is its first line. Give it a title of its own."
          : undefined
      }
      save={own ? (note.state === "draft" ? "Save draft" : "Save") : "Publish correction"}
      onCancel={() => {
        onDone(false);
      }}
      onSave={async (words) => {
        await saveWords({ api, note, own }, words);
        onDone(true);
      }}
    />
  );
}

function NoteButtons({
  api,
  note,
  own,
  session,
  onEdit,
  onChanged,
  onClose,
}: NoteActionsProps & { readonly own: boolean; readonly onEdit: () => void }): ReactNode {
  const { busy, problem, run } = useAction({ again: true });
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
                onClose();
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
            onEdit();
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

/** A person changes their own note. Beside someone else's they write a correction of their own. */
export function NoteActions(props: NoteActionsProps): ReactNode {
  const { note, session, onChanged } = props;
  const [editing, setEditing] = useState(false);
  const own = mine(note, session);
  if (editing) {
    return (
      <NoteEditor
        {...props}
        own={own}
        onDone={(saved) => {
          setEditing(false);
          if (saved) {
            onChanged();
          }
        }}
      />
    );
  }
  return (
    <NoteButtons
      {...props}
      own={own}
      onEdit={() => {
        setEditing(true);
      }}
    />
  );
}

/** What the person starts typing in the chat to change an entry chat keeps. */
const REQUESTS: Readonly<Partial<Record<ContextKind, (entry: ContextDocument) => string>>> = {
  event: ({ title }) => `Change the event “${title}”: `,
  term: ({ title }) => `Change what “${title}” means: `,
  instruction: ({ name, title }) => `Change the instruction ${name ?? title}: `,
  brand: () => "Change our brand context: ",
};

/** Who can change an entry that isn't a note: the same people its command lets. */
const canChange = ({ type }: ContextDocument, { role, admin }: Session): boolean =>
  type === "brand" ? admin : role === "editor" || role === "developer";

/** The command that takes the entry away, for the kinds that have one. */
function removal(
  api: ActionsApi,
  { event, type, name }: ContextDocument,
): (() => Promise<unknown>) | undefined {
  if (event !== undefined) {
    return async () => api.removeEvent(event.id, event.revision);
  }
  return type === "term" && name !== undefined ? async () => api.removeTerm(name) : undefined;
}

export function OtherActions({
  api,
  entry,
  session,
  onChanged,
  onClose,
}: ActionsProps & { readonly entry: ContextDocument }): ReactNode {
  const askAbout = usePageChat()?.askAbout;
  const request = REQUESTS[entry.type]?.(entry);
  if (request === undefined || !canChange(entry, session)) {
    return null;
  }
  const remove = removal(api, entry);
  return (
    <div className="flex flex-wrap gap-2">
      {askAbout === undefined ? null : (
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            askAbout({ draft: request });
          }}
        >
          Correct in chat
        </Button>
      )}
      {remove === undefined ? null : (
        <ConfirmRemove
          name={entry.title}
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
