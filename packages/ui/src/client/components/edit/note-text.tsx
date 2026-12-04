// A note's text in its Edit menu (concept/apps.md#hand-edits): Markdown in a box, which the card
// shows once it is kept. Leaving the box or Cmd/Ctrl+Enter keeps it, and Escape puts the old back.
import type { KeyboardEvent, ReactNode } from "react";
import { update, type SendOp } from "../../layout/edit/context.ts";
import { useTyped } from "./typed.ts";

interface NoteTextProps {
  readonly id: string;
  readonly text: string;
  readonly edit: SendOp;
}

export function NoteText({ id, text, edit }: NoteTextProps): ReactNode {
  const { typed, type, putBack, leave } = useTyped();
  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.currentTarget.blur();
    } else if (event.key === "Escape") {
      putBack();
    }
  };
  return (
    <>
      <textarea
        aria-label="Text"
        rows={12}
        className="min-h-40 w-full resize-y rounded-md border border-input bg-transparent px-2.5 py-2 font-mono text-xs leading-relaxed outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring"
        value={typed ?? text}
        onChange={(event) => {
          type(event.target.value);
        }}
        onBlur={() => {
          leave((next): Promise<void> | undefined =>
            next === text ? undefined : edit(update(id, { text: next })),
          );
        }}
        onKeyDown={onKey}
      />
      <p className="text-xs text-fg-2">
        Markdown: # for a heading, **bold**, - for a list, [words](link) for a link.
      </p>
    </>
  );
}
