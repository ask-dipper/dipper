import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { TextArea } from "../../components/text-area.tsx";
import { useAction } from "../../data/action.ts";
import { Problem } from "../../states/problem.tsx";

interface NoteFormProps {
  readonly label: string;
  readonly placeholder?: string;
  readonly starts?: string;
  readonly save: string;
  /** What stands under the box, such as who will read it. */
  readonly children?: ReactNode;
  readonly onSave: (text: string) => Promise<unknown>;
  readonly onCancel: () => void;
}

/** A box for a note's words, for a new one or to put one right. */
export function NoteForm({
  label,
  placeholder,
  starts = "",
  save,
  children,
  onSave,
  onCancel,
}: NoteFormProps): ReactNode {
  const [text, setText] = useState(starts);
  const { busy, problem, run } = useAction({ again: true });
  const ready = text.trim() !== "" && text.trim() !== starts.trim();
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) {
          run(async () => onSave(text.trim()));
        }
      }}
    >
      <TextArea
        autoFocus
        aria-label={label}
        placeholder={placeholder}
        className="min-h-24"
        value={text}
        onChange={(event) => {
          setText(event.target.value);
        }}
      />
      {children}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={busy || !ready}>
          {save}
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
      <Problem text={problem} />
    </form>
  );
}
