// What a comment thread says: who said each thing, what Dipper changed in answer, and the writer's
// own ways to change or delete it.
import { useState, type ReactNode } from "react";
import type { CommentMessage, Slide, SlideCommentThread } from "@dipper/core/browser";
import { DropdownMenuItem } from "../../vendor/shadcn/dropdown-menu.tsx";
import { Avatar } from "../components/avatar.tsx";
import { MENU_ITEM, MoreMenu } from "../components/more-menu.tsx";
import { nameOf } from "../data/person.ts";
import { elementKindLabel } from "./comment-labels.ts";
import type { DeckComments } from "./deck-comments.ts";
import { MentionBox } from "./mention-box.tsx";

/** Shows an element on its slide. */
type ShowElement = (slideId: string, elementId: string) => void;

interface ThreadMessagesProps {
  readonly thread: SlideCommentThread;
  /** What the thread is about, such as Chart. */
  readonly scope: string;
  readonly slides: readonly Slide[] | undefined;
  readonly comments: Pick<DeckComments, "editable" | "deletable" | "edit" | "remove" | "people">;
  readonly onShowElement: ShowElement;
}

/** The comment's words, with each person it names by name. */
function Words({ text, mentions = [] }: CommentMessage): ReactNode {
  const named = mentions.map((email) => `@${email}`);
  const parts = named.length === 0 ? [text] : splitAt(text, named);
  return (
    <p className="text-body whitespace-pre-wrap wrap-anywhere text-foreground">
      {parts.map((part, index) =>
        index % 2 === 0 ? (
          part
        ) : (
          <span key={String(index)} title={part.slice(1)} className="font-medium text-brand-strong">
            @{nameOf(undefined, part.slice(1))}
          </span>
        ),
      )}
    </p>
  );
}

/** The text around each of the words and the words themselves, by turns. */
function splitAt(text: string, words: readonly string[]): string[] {
  const any = words
    .map((word) => word.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`))
    .join("|");
  return text.split(new RegExp(`(${any})`, "giu"));
}

/** The elements Dipper changed, each a way to it. One deleted since isn't among them. */
function Changed({
  message,
  thread,
  slides = [],
  onShowElement,
}: Pick<ThreadMessagesProps, "thread" | "slides" | "onShowElement"> & {
  readonly message: CommentMessage;
}): ReactNode {
  const own = slides.filter(({ id }) => id === thread.anchor.slideId);
  const found = (message.changedElementIds ?? []).flatMap((id) => {
    // An id is a slide's own, so the thread's slide is looked at first.
    for (const slide of [...own, ...slides]) {
      const element = slide.elements.find((each) => each.id === id);
      if (element !== undefined) {
        return [{ slide, element }];
      }
    }
    return [];
  });
  return found.length === 0 ? null : (
    <div className="flex flex-wrap items-center gap-1">
      <span className="text-caption text-muted-foreground">Changed</span>
      {found.map(({ slide, element }) => (
        <button
          key={element.id}
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onShowElement(slide.id, element.id);
          }}
          className="rounded-chip bg-muted px-2 py-0.5 text-caption text-foreground hover:bg-muted/80"
        >
          {elementKindLabel(element)}
        </button>
      ))}
    </div>
  );
}

function EditForm({
  text,
  people,
  onSave,
  onClose,
}: {
  readonly text: string;
  readonly people: DeckComments["people"];
  readonly onSave: (text: string) => Promise<unknown>;
  readonly onClose: () => void;
}): ReactNode {
  const [value, setValue] = useState(text);
  const [saving, setSaving] = useState(false);
  const save = async (): Promise<void> => {
    setSaving(true);
    // Refused words stay in the box, so the person can try again.
    if ((await onSave(value.trim())) !== undefined) {
      onClose();
    }
    setSaving(false);
  };
  return (
    <div className="flex flex-col gap-1.5">
      <MentionBox
        label="Edit comment"
        value={value}
        onChange={setValue}
        people={people}
        rows={2}
        autoFocus
        className="resize-none bg-background"
      />
      <div className="flex justify-end gap-1">
        <button
          type="button"
          onClick={onClose}
          className="rounded-md px-2.5 py-1 text-caption text-fg-2 hover:bg-muted"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={saving || value.trim() === "" || value.trim() === text}
          onClick={() => {
            void save();
          }}
          className="rounded-md bg-primary px-2.5 py-1 text-caption font-medium text-primary-foreground disabled:opacity-40"
        >
          Save
        </button>
      </div>
    </div>
  );
}

/** Asks first, since a deleted comment doesn't come back. */
function ConfirmDelete({
  words,
  onDelete,
  onClose,
}: {
  readonly words: string;
  readonly onDelete: () => void;
  readonly onClose: () => void;
}): ReactNode {
  return (
    <div role="group" aria-label={words} className="flex items-center gap-1 text-caption">
      <span className="mr-auto text-foreground">{words}</span>
      <button
        type="button"
        onClick={onClose}
        className="rounded-md px-2.5 py-1 text-fg-2 hover:bg-muted"
      >
        Keep
      </button>
      <button
        type="button"
        onClick={onDelete}
        className="rounded-md px-2.5 py-1 font-medium text-destructive hover:bg-muted"
      >
        Delete
      </button>
    </div>
  );
}

function MessageMenu({
  onEdit,
  onDelete,
}: {
  readonly onEdit?: (() => void) | undefined;
  readonly onDelete?: (() => void) | undefined;
}): ReactNode {
  return onEdit === undefined && onDelete === undefined ? null : (
    <MoreMenu label="Comment actions" className="size-6">
      {onEdit === undefined ? null : (
        <DropdownMenuItem className={MENU_ITEM} onSelect={onEdit}>
          Edit
        </DropdownMenuItem>
      )}
      {onDelete === undefined ? null : (
        <DropdownMenuItem className={MENU_ITEM} variant="destructive" onSelect={onDelete}>
          Delete
        </DropdownMenuItem>
      )}
    </MoreMenu>
  );
}

type Doing = "edit" | "delete" | undefined;

interface MessageProps extends ThreadMessagesProps {
  readonly message: CommentMessage;
  readonly first: boolean;
}

/** Who said it, and the menu of whoever may change it. */
function MessageHeading({
  message,
  first,
  scope,
  comments,
  onDo,
}: MessageProps & { readonly onDo: (doing: Doing) => void }): ReactNode {
  const author = message.role === "dipper" ? "Dipper" : (nameOf(undefined, message.author) ?? "");
  const may = (ids: readonly string[], doing: Doing) =>
    ids.includes(message.id)
      ? () => {
          onDo(doing);
        }
      : undefined;
  return (
    <div className="flex items-center gap-2 text-caption">
      <Avatar email={message.author} name={author} size={20} />
      <span className="font-medium text-foreground" title={message.author}>
        {author}
      </span>
      {first ? <span className="text-muted-foreground">· {scope}</span> : null}
      {message.editedAt === undefined ? null : (
        <span className="text-muted-foreground">· edited</span>
      )}
      <span
        className="ml-auto"
        // The menu's clicks, which reach here from where it is drawn, don't open the thread.
        onClick={(event) => {
          event.stopPropagation();
        }}
      >
        <MessageMenu
          onEdit={may(comments.editable, "edit")}
          onDelete={may(comments.deletable, "delete")}
        />
      </span>
    </div>
  );
}

function Message(props: MessageProps): ReactNode {
  const { message, first, thread, comments } = props;
  const [doing, setDoing] = useState<Doing>();
  const close = (): void => {
    setDoing(undefined);
  };
  return (
    <div className="flex flex-col gap-1">
      <MessageHeading {...props} onDo={setDoing} />
      {doing === "delete" ? (
        <ConfirmDelete
          words={
            first && thread.messages.length > 1 ? "Delete this thread?" : "Delete this comment?"
          }
          onDelete={() => void comments.remove(thread.id, message.id).finally(close)}
          onClose={close}
        />
      ) : null}
      {doing === "edit" ? (
        <EditForm
          text={message.text}
          people={comments.people}
          onSave={async (text) => comments.edit(thread.id, message.id, text)}
          onClose={close}
        />
      ) : (
        <Words {...message} />
      )}
      <Changed {...props} />
    </div>
  );
}

export function ThreadMessages(props: ThreadMessagesProps): ReactNode {
  return (
    <div className="flex flex-col gap-2">
      {props.thread.messages.map((message, index) => (
        <Message key={message.id} {...props} message={message} first={index === 0} />
      ))}
    </div>
  );
}
