// Turning editing on and off (concept/apps.md#layout). An app opens for reading, with no grips,
// edges, or hand edits, and an editor asks for them with a button. An app that has a draft opens with
// editing on, since someone is in the middle of changing it, and it goes off when the draft ends.
import { CheckIcon, PencilLineIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";

/**
 * Whether the layout is being edited, and a way to say so. `drafting` is whether a draft exists.
 * Never on for someone who can't edit the app.
 */
export function useEditMode(editor: boolean, drafting: boolean): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(drafting);
  const [was, setWas] = useState(drafting);
  if (was !== drafting) {
    setWas(drafting);
    // A draft that was published or discarded leaves nothing under way.
    if (!drafting) {
      setOn(false);
    }
  }
  return [editor && on, setOn];
}

interface ToggleProps {
  /** False where there is nothing to edit, or nobody who may. */
  readonly show: boolean;
  readonly on: boolean;
  readonly onChange: (on: boolean) => void;
  /** Draws Done as an outline, where another button on the page is the filled one. */
  readonly quiet?: boolean;
}

/** The button that shows the layout's grips, edges, and hand edits, and hides them again. */
export function EditToggle({ show, on, onChange, quiet = false }: ToggleProps): ReactNode {
  return !show ? null : (
    <Button
      variant={on ? (quiet ? "outline" : "default") : "ghost"}
      size="sm"
      aria-pressed={on}
      aria-label={on ? "Done editing" : "Edit"}
      className={on ? "" : "text-fg-2 hover:text-foreground"}
      onClick={() => {
        onChange(!on);
      }}
    >
      {on ? <CheckIcon /> : <PencilLineIcon />}
      {on ? "Done" : "Edit"}
    </Button>
  );
}
