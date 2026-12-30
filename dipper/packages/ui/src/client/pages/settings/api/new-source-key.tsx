// A key for a source that has none yet: name the connection when the source has named ones, then fill
// in its fields.
import type { SourceKeyList } from "@dipper/core/browser";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Button } from "../../../../vendor/shadcn/button.tsx";
import { Input } from "../../../../vendor/shadcn/input.tsx";
import { cn } from "../../../../vendor/shadcn/utils.ts";
import { onEscape } from "../../../components/key-entry.tsx";
import { SourceIcon } from "../../../components/source-icon.tsx";
import { SourceKeyForm } from "./source-key-form.tsx";
import { turnOnForm } from "./opened.ts";
import type { PartProps } from "./page-state.ts";

export type NewSource = SourceKeyList["others"][number];

interface NewSourceKeyProps extends PartProps {
  readonly adding: NewSource;
  /** The names its connections have already. */
  readonly taken: readonly string[];
  /** Whether this person is a developer, who can turn a source on. */
  readonly builds: boolean;
  readonly refresh: () => Promise<unknown>;
  readonly onClose: () => void;
}

/** What saving the key leads to: choosing what to load, or a line saying who does that. */
function useSaved({ opened, adding, builds, refresh, toast, onClose }: NewSourceKeyProps) {
  // A connection's tables are chosen in chat.
  const picks = builds && !adding.connections;
  const next = builds ? "Ask Dipper in chat to turn it on." : "Next, a developer turns it on.";
  return async (here: () => boolean, file: string): Promise<void> => {
    await refresh();
    if (here()) {
      onClose();
      if (picks) {
        opened.open(turnOnForm(file));
      }
    }
    toast(`${adding.label} key saved.${picks ? "" : ` ${next}`}`, { success: true, ms: 8000 });
  };
}

/** The new connection, over the list, until its key is saved. */
export function NewSourceKey(props: NewSourceKeyProps): ReactNode {
  const { api, adding, taken, toast, onClose } = props;
  const [connection, setConnection] = useState<string>();
  const ready = !adding.connections || connection !== undefined;
  const panel = useRef<HTMLDivElement>(null);
  const saved = useSaved(props);
  useEffect(() => {
    // Until a field takes the focus, the panel has it, so Escape works while the form is read.
    if (panel.current?.contains(document.activeElement) === false) {
      panel.current.focus();
    }
  }, [connection]);
  return (
    <div
      ref={panel}
      role="group"
      aria-label={`New ${adding.label} key`}
      tabIndex={-1}
      className="@container flex flex-col gap-3 border-b px-5 py-4 outline-none"
      onKeyDown={onEscape(onClose)}
    >
      <div className="flex items-center gap-4">
        <SourceIcon kind="library" name={adding.source} />
        <span className="text-body font-medium">
          {adding.label}
          {connection === undefined ? null : (
            <span className="font-normal text-fg-3"> · {connection}</span>
          )}
        </span>
      </div>
      <div className="@lg:pl-11">
        {ready ? (
          <SourceKeyForm
            api={api}
            name={adding.label}
            source={adding.source}
            connection={connection}
            onSaved={saved}
            toast={toast}
            onCancel={onClose}
          />
        ) : (
          <NameConnection
            label={adding.label}
            taken={taken}
            onName={setConnection}
            onCancel={onClose}
          />
        )}
      </div>
    </div>
  );
}

const CONNECTION = /^[a-z][a-z0-9_]*$/u;

interface NameConnectionProps {
  readonly label: string;
  readonly taken: readonly string[];
  readonly onName: (name: string) => void;
  readonly onCancel: () => void;
}

/** What the name typed so far means. */
function nameHint(label: string, name: string, taken: boolean): string {
  if (name === "") {
    return `You can connect ${label} more than once. A short name tells them apart.`;
  }
  if (!CONNECTION.test(name)) {
    return "Start with a letter, and use only letters, digits, and underscores.";
  }
  return taken
    ? `${label} already has a connection called ${name}. Change its key in its own row.`
    : `Its tables load into raw_${name}.`;
}

function NameConnection({ label, taken, onName, onCancel }: NameConnectionProps): ReactNode {
  const id = useId();
  const [typed, setTyped] = useState("");
  const name = typed
    .trim()
    .toLowerCase()
    .replaceAll(/[\s-]+/gu, "_");
  const used = taken.includes(name);
  const right = CONNECTION.test(name) && !used;
  return (
    <form
      className="flex max-w-xl flex-col gap-3"
      onKeyDown={onEscape(onCancel)}
      onSubmit={(event) => {
        event.preventDefault();
        if (right) {
          onName(name);
        }
      }}
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor={id} className="text-label font-medium">
          Name this connection
        </label>
        <Input
          id={id}
          className="h-9"
          autoFocus
          autoComplete="off"
          spellCheck={false}
          placeholder="second_store"
          aria-invalid={used}
          aria-describedby={`${id}-hint`}
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value);
          }}
        />
        <p
          id={`${id}-hint`}
          className={cn("text-caption text-pretty", used ? "text-destructive" : "text-fg-3")}
        >
          {nameHint(label, name, used)}
        </p>
      </div>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={!right}>
          Continue
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
