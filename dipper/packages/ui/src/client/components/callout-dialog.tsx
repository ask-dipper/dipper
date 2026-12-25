// Callouts use the same draft operations as edits to the sketch's layout.
import type { Callout } from "@dipper/core/browser";
import { useId, useState, type ReactNode } from "react";
import { Label } from "../../vendor/shadcn/label.tsx";
import type { SendOp } from "../data/app-edit.ts";
import { ActionDialog } from "./action-dialog.tsx";

export type CalloutChange =
  { readonly kind: "add" } | { readonly kind: "edit" | "remove"; readonly note: Callout };

interface CalloutDialogProps {
  readonly change: CalloutChange;
  readonly on?: string | undefined;
  readonly edit: SendOp;
  readonly close: () => void;
}

export function CalloutDialog({ change, on, edit, close }: CalloutDialogProps): ReactNode {
  const id = useId();
  const before = change.kind === "add" ? "" : change.note.text;
  const [text, setText] = useState(before);
  const next = text.trim();
  if (change.kind === "remove") {
    return (
      <ActionDialog
        title="Remove callout?"
        description={change.note.text}
        submit={{ label: "Remove", busy: "Removing…" }}
        destructive
        onSubmit={() => {
          void edit({ op: "callout.remove", callout: change.note.id });
        }}
        onClose={close}
      />
    );
  }
  const save = (): void => {
    void edit(
      change.kind === "edit"
        ? { op: "callout.update", callout: change.note.id, set: { text: next } }
        : {
            op: "callout.add",
            callout: {
              id: `note_${crypto.randomUUID().replaceAll("-", "")}`,
              text: next,
              ...(on === undefined ? {} : { on }),
            },
          },
    );
  };
  return (
    <ActionDialog
      title={change.kind === "add" ? "Add callout" : "Edit callout"}
      description="This change goes into the sketch’s draft."
      submit={{ label: "Save", busy: "Saving…" }}
      disabled={next === "" || next === before}
      onSubmit={save}
      onClose={close}
    >
      <div className="flex flex-col gap-2">
        <Label htmlFor={id}>Callout text</Label>
        <textarea
          id={id}
          rows={3}
          maxLength={280}
          value={text}
          className="w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-body focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          autoFocus
          onChange={(event) => {
            setText(event.target.value);
          }}
        />
      </div>
    </ActionDialog>
  );
}
