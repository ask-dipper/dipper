// What a group is for, or what a scope shows: the words themselves, which turn into a box to
// change them when clicked. The box grows with the words, Cmd/Ctrl+Enter saves, Escape cancels.
import { PencilIcon } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import type { Named } from "../../stack-api.ts";
import type { Draw } from "./access-changes.ts";
import { describes } from "./access-patches.ts";

/** The most access.yaml takes for what a group or a scope says. */
export const ABOUT_LIMIT = 200;

interface AboutProps {
  readonly named: Named;
  readonly text: string | undefined;
  readonly draw: Draw;
}

export function About({ named, text, draw }: AboutProps): ReactNode {
  const [draft, setDraft] = useState<string>();
  if (draft === undefined) {
    return (
      <button
        type="button"
        aria-label={`Describe ${named.name}`}
        className="group/about -mx-2 -my-1 flex max-w-[64ch] items-start gap-2 rounded-chip px-2 py-1 text-left text-body leading-relaxed outline-none hover:bg-hover focus-visible:ring-[3px] focus-visible:ring-ring"
        onClick={() => {
          setDraft(text ?? "");
        }}
      >
        <span className={text === undefined ? "text-fg-3 italic" : "text-foreground"}>
          {text ?? `Say what ${named.name} ${named.kind === "group" ? "is for" : "shows"}`}
        </span>
        <PencilIcon
          aria-hidden="true"
          className="mt-[5px] size-3.5 shrink-0 text-fg-3 opacity-60 transition-opacity group-hover/about:opacity-100 group-focus-visible/about:opacity-100"
        />
      </button>
    );
  }
  const save = (): void => {
    const next = draft.trim();
    if (next !== "" && next !== text) {
      draw(describes(named, next), async (api) => api.describeNamed(named, next));
    }
    setDraft(undefined);
  };
  return (
    <AboutBox
      label={`What ${named.name} ${named.kind === "group" ? "is for" : "shows"}`}
      draft={draft}
      onDraft={setDraft}
      onSave={save}
      onCancel={() => {
        setDraft(undefined);
      }}
    />
  );
}

interface AboutBoxProps {
  readonly label: string;
  readonly draft: string;
  readonly onDraft: (draft: string) => void;
  readonly onSave: () => void;
  readonly onCancel: () => void;
}

function AboutBox({ label, draft, onDraft, onSave, onCancel }: AboutBoxProps): ReactNode {
  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      onSave();
    } else if (event.key === "Escape") {
      event.preventDefault();
      onCancel();
    }
  };
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    box.current?.focus();
  }, []);
  const left = ABOUT_LIMIT - draft.length;
  return (
    <form
      className="flex max-w-[64ch] flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        onSave();
      }}
    >
      <textarea
        aria-label={label}
        ref={box}
        rows={3}
        maxLength={ABOUT_LIMIT}
        className="field-sizing-content min-h-20 w-full resize-none rounded-control border border-input bg-transparent px-3 py-2 text-body leading-relaxed outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring"
        value={draft}
        onFocus={(event) => {
          const end = event.currentTarget.value.length;
          event.currentTarget.setSelectionRange(end, end);
        }}
        onChange={(event) => {
          onDraft(event.target.value);
        }}
        onKeyDown={onKey}
      />
      <div className="flex items-center justify-between gap-3">
        <span className="text-caption text-fg-3 tabular-nums" aria-live="polite">
          {left <= 40 ? `${String(left)} characters left` : "⌘ or Ctrl + Enter saves, Esc cancels"}
        </span>
        <span className="flex gap-1.5">
          <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" size="sm" disabled={draft.trim() === ""}>
            Save
          </Button>
        </span>
      </div>
    </form>
  );
}
