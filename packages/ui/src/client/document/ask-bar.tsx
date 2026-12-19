// Inline "Ask Dipper" prompt bar anchored to a document block or insertion point.
// Submits the user's natural words to Dipper's chat with structured DocumentFocus context.
import { SparklesIcon, XIcon } from "lucide-react";
import { useState, type KeyboardEvent, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";

export interface AskTarget {
  readonly blockId: string;
  readonly index: number;
  readonly mode: "insert" | "edit";
  readonly replaceEmpty: boolean;
  readonly componentId?: string | undefined;
  readonly label?: string | undefined;
}

export interface AskBarProps {
  readonly target: AskTarget;
  readonly onSubmit: (prompt: string) => void;
  readonly onCancel: () => void;
}

function scopeText(target: AskTarget): string {
  if (target.mode === "insert") {
    return "Insert here";
  }
  return target.label !== undefined && target.label !== ""
    ? `Editing ${target.label}`
    : "Editing this block";
}

function placeholderText(target: AskTarget): string {
  if (target.mode === "insert") {
    return "Describe a chart, table, KPI, or interactive scenario…";
  }
  if (target.componentId !== undefined) {
    return "e.g. Make this a bar chart, split by channel, or add a target line…";
  }
  return "Describe how to change this block…";
}

export function AskBar({ target, onSubmit, onCancel }: AskBarProps): ReactNode {
  const [prompt, setPrompt] = useState("");
  const trimmed = prompt.trim();

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key === "Escape") {
      event.preventDefault();
      onCancel();
    }
  }

  return (
    <form
      className="doc-ask-bar"
      aria-label="Ask Dipper"
      onSubmit={(event) => {
        event.preventDefault();
        if (trimmed !== "") {
          onSubmit(trimmed);
        }
      }}
    >
      <div className="doc-ask-head">
        <SparklesIcon aria-hidden="true" className="size-3.5 shrink-0 text-brand" />
        <span className="font-medium text-foreground">Ask Dipper</span>
        <span className="doc-ask-scope">{scopeText(target)}</span>
        <button
          type="button"
          className="doc-ask-close"
          aria-label="Close Ask Dipper"
          onClick={onCancel}
        >
          <XIcon aria-hidden="true" className="size-3.5" />
        </button>
      </div>
      <div className="doc-ask-row">
        <input
          ref={(input) => {
            input?.focus({ preventScroll: true });
          }}
          aria-label="Ask Dipper prompt"
          placeholder={placeholderText(target)}
          value={prompt}
          onChange={(event) => {
            setPrompt(event.target.value);
          }}
          onKeyDown={handleKeyDown}
        />
        <Button type="submit" size="sm" disabled={trimmed === ""}>
          Ask
        </Button>
      </div>
    </form>
  );
}
