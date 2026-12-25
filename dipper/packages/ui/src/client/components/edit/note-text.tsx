// A note's text in its Edit menu (concept/apps.md#hand-edits): Markdown in a box, which the card
// shows once it is kept. Leaving the box or Cmd/Ctrl+Enter keeps it, and Escape puts the old back.
import type { ReactNode } from "react";
import { update, type SendOp } from "../../data/app-edit.ts";
import { useKeptBox } from "./typed.ts";

interface NoteTextProps {
  readonly id: string;
  readonly text: string;
  readonly edit: SendOp;
}

export function NoteText({ id, text, edit }: NoteTextProps): ReactNode {
  const box = useKeptBox({
    text,
    keep: (next): Promise<void> | undefined =>
      next === text ? undefined : edit(update(id, { text: next })),
    multiline: true,
  });
  return (
    <>
      <textarea
        aria-label="Text"
        placeholder="Write a note…"
        rows={6}
        className="min-h-30 max-h-[42dvh] field-sizing-content w-full resize-y rounded-md border border-input bg-transparent px-2.5 py-2 text-body leading-relaxed outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring"
        {...box}
      />
      <details className="text-caption text-fg-2">
        <summary className="w-fit cursor-pointer hover:text-foreground">Markdown help</summary>
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-5 gap-y-1.5">
          <dt>Heading</dt>
          <dd>
            <code># Heading</code>
          </dd>
          <dt>Bold</dt>
          <dd>
            <code>**bold**</code>
          </dd>
          <dt>List</dt>
          <dd>
            <code>- List item</code>
          </dd>
          <dt>Link</dt>
          <dd>
            <code>[Text](https://example.com)</code>
          </dd>
        </dl>
      </details>
    </>
  );
}
