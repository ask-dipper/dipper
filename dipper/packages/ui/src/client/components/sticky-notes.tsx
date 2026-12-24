// A sketch's callouts (concept/apps.md#sketches), drawn as sticky notes: pinned over the corner of
// the placeholder they're about, on top of its card, or in a row under the app's heading for the
// page's own. Each says who wrote it.
import type { Callout } from "@dipper/core/browser";
import { PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import type { SendOp } from "../data/app-edit.ts";
import { CalloutDialog, type CalloutChange } from "./callout-dialog.tsx";

/** A slight tilt for each note, by its place, so a row of them reads as notes and not as cards. */
const TILTS = ["-rotate-1", "rotate-1", "-rotate-[0.5deg]"] as const;

const NOTE =
  "w-52 max-w-full rounded-sm bg-warning-bg px-3 py-2.5 text-[12.5px] leading-snug text-foreground shadow-pop";

/**
 * Over the card's lower right corner, from the box the card sits in. The notes start no higher
 * than the card's title bar: where they are taller than the room under it, they hang over the
 * card's bottom edge, on top of what is below, and nothing cuts them off. Only the notes take
 * clicks, so what they hang over still does around them. Where two cards' notes meet, the ones
 * under the pointer or holding focus come to the front.
 */
const PINNED =
  "pointer-events-none absolute top-12 right-3 z-10 has-[:hover]:z-20 focus-within:z-20 flex min-h-[calc(100%-3.75rem)] max-w-[calc(100%-1.5rem)] flex-col items-end justify-end gap-2";

interface StickyNotesProps {
  readonly notes: readonly Callout[];
  /** Over a placeholder's lower right corner, in place of a row. */
  readonly pinned?: boolean;
  readonly edit?: SendOp | undefined;
  readonly on?: string | undefined;
  readonly pinTitle?: string | undefined;
  /** False where "+ Callout" sits elsewhere, such as in the heading's sketch menu. */
  readonly adds?: boolean;
}

export function StickyNotes({
  notes,
  pinned = false,
  edit,
  on,
  pinTitle,
  adds = true,
}: StickyNotesProps): ReactNode {
  const [change, setChange] = useState<CalloutChange>();
  const canAdd = adds && edit !== undefined;
  if (notes.length === 0 && !canAdd) {
    return null;
  }
  const place = pinned ? PINNED : "flex flex-wrap items-start gap-3";
  return (
    <div className={place}>
      <NoteList notes={notes} pinned={pinned} choose={edit === undefined ? undefined : setChange} />
      {canAdd ? (
        <AddNote
          pinned={pinned}
          pinTitle={pinTitle}
          add={() => {
            setChange({ kind: "add" });
          }}
        />
      ) : null}
      <ChangeDialog
        change={change}
        on={on}
        edit={edit}
        close={() => {
          setChange(undefined);
        }}
      />
    </div>
  );
}

interface ChangeDialogProps {
  readonly change: CalloutChange | undefined;
  readonly on: string | undefined;
  readonly edit: SendOp | undefined;
  readonly close: () => void;
}

/** The dialog for the callout being added, changed, or removed, if any. */
function ChangeDialog({ change, on, edit, close }: ChangeDialogProps): ReactNode {
  return change === undefined || edit === undefined ? null : (
    <CalloutDialog change={change} on={on} edit={edit} close={close} />
  );
}

interface AddNoteProps {
  readonly pinned: boolean;
  readonly pinTitle: string | undefined;
  readonly add: () => void;
}

/** "+ Callout". On a card it sits above the notes, so it stays on its card where they hang over the edge. */
function AddNote({ pinned, pinTitle, add }: AddNoteProps): ReactNode {
  return (
    <Button
      type="button"
      size="xs"
      variant="outline"
      className={pinned ? "pointer-events-auto order-first" : "pointer-events-auto"}
      aria-label={pinTitle === undefined ? "Add page callout" : `Add callout to ${pinTitle}`}
      onClick={add}
    >
      <PlusIcon />
      Callout
    </Button>
  );
}

interface NoteListProps {
  readonly notes: readonly Callout[];
  readonly pinned: boolean;
  readonly choose: ((change: CalloutChange) => void) | undefined;
}

function NoteList({ notes, pinned, choose }: NoteListProps): ReactNode {
  if (notes.length === 0) {
    return null;
  }
  return (
    <ul
      aria-label="Callouts"
      className={pinned ? "flex flex-col items-end gap-2" : "flex flex-wrap gap-3"}
    >
      {notes.map((note, i) => (
        <li
          key={note.id}
          className={`${NOTE} pointer-events-auto ${TILTS[i % TILTS.length] ?? ""}`}
        >
          {note.text}
          {note.by === undefined ? null : (
            <span className="mt-1.5 block text-[11px] text-fg-2">{note.by}</span>
          )}
          {choose === undefined ? null : <NoteActions note={note} choose={choose} />}
        </li>
      ))}
    </ul>
  );
}

function NoteActions({
  note,
  choose,
}: {
  readonly note: Callout;
  readonly choose: (change: CalloutChange) => void;
}): ReactNode {
  return (
    <div className="mt-1 flex gap-1">
      <Button
        type="button"
        size="icon-xs"
        variant="ghost"
        aria-label="Edit callout"
        onClick={() => {
          choose({ kind: "edit", note });
        }}
      >
        <PencilIcon />
      </Button>
      <Button
        type="button"
        size="icon-xs"
        variant="ghost"
        aria-label="Remove callout"
        onClick={() => {
          choose({ kind: "remove", note });
        }}
      >
        <Trash2Icon />
      </Button>
    </div>
  );
}
