// The one editor for instructions on how apps must be changed (concept/apps.md#instructions): an
// app's menu opens it for that app, and Settings for the whole workspace.
import { MAX_INSTRUCTIONS } from "@dipper/core/browser";
import { useId, useState, type ReactNode, type RefObject } from "react";
import { Label } from "../../vendor/shadcn/label.tsx";
import { counted } from "../data/format.ts";
import type { Load } from "../data/load.ts";
import { Problem } from "../states/problem.tsx";
import { ActionDialog } from "./action-dialog.tsx";
import { TextArea } from "./text-area.tsx";

/** What the instructions say now. */
export interface SavedInstructions {
  readonly text: string | undefined;
}

interface InstructionsDialogProps<T extends SavedInstructions> {
  readonly title: string;
  readonly description: string;
  readonly load: Load<T>;
  /** Saves the whole text over what was read, or removes it with null. */
  readonly save: (text: string | null, over: T) => Promise<void>;
  readonly onClose: () => void;
  readonly returnFocusTo: RefObject<HTMLElement | null>;
}

/** What to say when the text is this many characters over the limit. */
const tooLong = (over: number): string | undefined =>
  over > 0
    ? `Shorten this by ${counted(over, "character")}. It can have up to ${MAX_INSTRUCTIONS.toLocaleString("en-US")}.`
    : undefined;

export function InstructionsDialog<T extends SavedInstructions>({
  title,
  description,
  load,
  save,
  onClose,
  returnFocusTo,
}: InstructionsDialogProps<T>): ReactNode {
  const id = useId();
  const [typed, setTyped] = useState<string>();
  const read = load.state === "loaded" ? load.value : undefined;
  const saved = read?.text ?? "";
  const text = typed ?? saved;
  const kept = text.trim();
  const over = kept.length - MAX_INSTRUCTIONS;
  return (
    <ActionDialog
      title={title}
      description={description}
      submit={{ label: "Save", busy: "Saving…" }}
      disabled={read === undefined || over > 0 || kept === saved.trim()}
      onSubmit={async () => {
        if (read !== undefined) {
          await save(kept === "" ? null : kept, read);
        }
      }}
      onClose={onClose}
      returnFocusTo={returnFocusTo}
    >
      <div className="flex flex-col gap-2">
        <Label htmlFor={id}>Instructions</Label>
        <TextArea
          id={id}
          rows={8}
          placeholder={
            load.state === "loading" ? "Loading…" : "Such as: Keep this dashboard to six cards."
          }
          disabled={read === undefined}
          value={text}
          onChange={(event) => {
            setTyped(event.target.value);
          }}
        />
        <Problem
          text={load.state === "failed" ? load.message : tooLong(over)}
          className="text-body text-destructive"
        />
      </div>
    </ActionDialog>
  );
}
