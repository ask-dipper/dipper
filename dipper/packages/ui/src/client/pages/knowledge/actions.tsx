// What a person can do about an entry that is wrong: change or correct a note here, and start a
// message in the chat for the rest, which has the checks and previews for each kind.
import type { ContextDocument, ContextKind, NoteView } from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import type { Api, Session } from "../../api.ts";
import { ConfirmRemove } from "../../components/confirm-remove.tsx";
import { useAction } from "../../data/action.ts";
import type { NoteChange } from "../../knowledge-api.ts";
import { usePageChat } from "../../page-chat.ts";
import { Problem } from "../../states/problem.tsx";
import { deliveryOf, FOR_EVERYONE } from "./delivery.ts";
import { DeliveryFields, useDelivery } from "./delivery-fields.tsx";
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
  | "listAccess"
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

/**
 * Whether the person changes the note itself. An admin does for any published note Dipper always
 * reads, and only an admin does. The author changes the rest, and others write a correction.
 */
function editable({ author, state, activation }: NoteView, { current, admin }: Session): boolean {
  const own = author.toLowerCase() === current?.toLowerCase();
  return activation === "always" ? admin && (own || state === "published") : own;
}

/** A draft stays private when its words change. Sharing it is a step of its own. */
async function saveWords(
  { api, note, own }: Pick<NoteActionsProps, "api" | "note"> & { readonly own: boolean },
  words: NoteChange,
): Promise<unknown> {
  if (!own) {
    return api.correctNote(note, words);
  }
  return note.state === "draft" ? api.reviseDraft(note, words) : api.reviseNote(note, words);
}

const NEEDS_TITLE =
  "This note is from before notes had titles, so this is its first line. Give it a title of its own.";

/** What the form starts with and says. A correction starts empty, under the same topics. */
function editorOf(note: NoteView, own: boolean) {
  const { title, text, topics = [], aliases = [] } = note;
  return own
    ? {
        label: "The note",
        starts: { title, text, topics, aliases },
        titleHint: note.titleDerived === true ? NEEDS_TITLE : undefined,
        save: note.state === "draft" ? "Save draft" : "Save",
      }
    : {
        label: "Your correction",
        starts: { title: "", text: "", topics, aliases: [] },
        save: "Publish correction",
      };
}

/** The form for new words, which replace the person's own or stand beside someone else's. */
function NoteEditor({
  api,
  note,
  own,
  topics,
  session,
  onDone,
}: Pick<NoteActionsProps, "api" | "note" | "topics" | "session"> & {
  readonly own: boolean;
  readonly onDone: (saved: boolean) => void;
}): ReactNode {
  const { delivery, onChange, sent, ...choices } = useDelivery(
    session,
    own ? deliveryOf(note) : FOR_EVERYONE,
  );
  return (
    <NoteForm
      {...editorOf(note, own)}
      placeholder="What is right instead?"
      topics={topics}
      choices={choices}
      onCancel={() => {
        onDone(false);
      }}
      onSave={async (words) => {
        await saveWords({ api, note, own }, { ...words, ...(session.admin ? sent : {}) });
        onDone(true);
      }}
    >
      {own || note.audience === undefined ? null : (
        <p className="text-caption text-fg-3">
          The people who can read this note can read your correction.
        </p>
      )}
      {session.admin ? (
        <DeliveryFields {...{ api, session, delivery, onChange }} readers={own} />
      ) : null}
    </NoteForm>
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

export function NoteActions(props: NoteActionsProps): ReactNode {
  const { note, session, onChanged } = props;
  const [editing, setEditing] = useState(false);
  const own = editable(note, session);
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
};

/** Who can change an entry that isn't a note: the same people its command lets. */
const canChange = ({ role, admin }: Session, entry: ContextDocument): boolean =>
  (role === "editor" || role === "developer") && (entry.activation !== "always" || admin);

/** The command that takes the entry away, for the kinds that have one. */
function removal(
  api: ActionsApi,
  { event, type, name, termRevision }: ContextDocument,
): (() => Promise<unknown>) | undefined {
  if (event !== undefined) {
    return async () => api.removeEvent(event.id, event.revision);
  }
  return type === "term" && name !== undefined && termRevision !== undefined
    ? async () => api.removeTerm(name, termRevision)
    : undefined;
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
  if (request === undefined || !canChange(session, entry)) {
    return null;
  }
  const remove =
    entry.type === "term" && entry.audience && !session.admin ? undefined : removal(api, entry);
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
