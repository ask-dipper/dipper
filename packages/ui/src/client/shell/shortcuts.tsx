// The list of keyboard shortcuts, which "?" opens (concept/interface.md, "Search").
import type { ReactNode } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../../vendor/shadcn/dialog.tsx";
import { shortcutRows, type Reach } from "../navigation/go-keys.ts";
import { Kbd } from "../navigation/kbd.tsx";
import { chatKeys, newChatKeys, searchKeys, undoKeys } from "../navigation/keys.ts";

interface Shortcut {
  readonly keys: readonly string[];
  readonly does: string;
}

const shortcuts = (reach: Reach): { heading: string; rows: Shortcut[] }[] => [
  {
    heading: "Anywhere",
    rows: [
      { keys: [searchKeys()], does: "Search apps and metrics" },
      { keys: [chatKeys()], does: "Open and close the chat" },
      { keys: [newChatKeys()], does: "Start a new chat" },
      ...shortcutRows(reach),
      { keys: ["?"], does: "Show this list" },
    ],
  },
  {
    heading: "In the chat",
    rows: [{ keys: ["esc"], does: "Take the keyboard out of the chat" }],
  },
  {
    heading: "On an app you can edit",
    rows: [
      { keys: [undoKeys()], does: "Undo your last change to the draft" },
      { keys: ["←", "→"], does: "Resize the cell whose edge has the focus" },
      { keys: ["↑", "↓"], does: "Resize the row whose edge has the focus" },
    ],
  },
  {
    heading: "In search",
    rows: [
      { keys: ["↑", "↓"], does: "Move between results" },
      { keys: ["↵"], does: "Open the result" },
      { keys: ["esc"], does: "Close search" },
    ],
  },
];

interface ShortcutsDialogProps {
  /** What the person can reach, for the G rows. */
  readonly reach: Reach;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Runs once the list has closed, to put the keyboard's focus back. */
  readonly onClosed: (event: Event) => void;
}

export function ShortcutsDialog({
  reach,
  open,
  onOpenChange,
  onClosed,
}: ShortcutsDialogProps): ReactNode {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        onCloseAutoFocus={onClosed}
        className="rounded-2xl bg-popover shadow-pop sm:max-w-md"
      >
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>Quicker ways around Dipper.</DialogDescription>
        </DialogHeader>
        {shortcuts(reach).map(({ heading, rows }) => (
          <section key={heading} aria-label={heading} className="flex flex-col gap-1">
            <h3 className="text-[12px] font-semibold tracking-wide text-fg-3 uppercase">
              {heading}
            </h3>
            <dl className="flex flex-col">
              {rows.map(({ keys, does }) => (
                <div key={does} className="flex items-center justify-between gap-4 py-1.5">
                  <dt className="text-[13.5px]">{does}</dt>
                  <dd className="flex items-center gap-1">
                    {keys.map((key) => (
                      <Kbd key={key}>{key}</Kbd>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </DialogContent>
    </Dialog>
  );
}
