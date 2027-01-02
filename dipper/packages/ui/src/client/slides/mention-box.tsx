// A box for a comment. Typing @ lists who can be named in it, by email, since that is what the
// server reads (packages/core/src/apps/slides-mentions.ts).
import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { TextArea } from "../components/text-area.tsx";
import { nameOf } from "../data/person.ts";

const SHOWN = 5;
/** What is typed of a name just before the cursor, after an @ that starts a word. */
const TYPING = /(?:^|[\s(,])@([\w.%+-]*)$/u;

interface MentionBoxProps {
  readonly label: string;
  readonly value: string;
  readonly onChange: (text: string) => void;
  /** Reads the emails of everyone who can be named. */
  readonly people: () => Promise<readonly string[]>;
  readonly placeholder?: string | undefined;
  readonly rows: number;
  readonly autoFocus?: boolean | undefined;
  readonly className?: string | undefined;
}

function useSuggestions(people: MentionBoxProps["people"]) {
  const [all, setAll] = useState<readonly string[]>([]);
  const [typing, setTyping] = useState<string>();
  const [at, setAt] = useState(0);
  const asked = useRef(false);
  const found =
    typing === undefined
      ? []
      : all.filter((email) => email.toLowerCase().includes(typing.toLowerCase())).slice(0, SHOWN);
  return {
    found,
    at: Math.min(at, Math.max(0, found.length - 1)),
    setAt,
    typing,
    close: () => {
      setTyping(undefined);
    },
    look: (before: string) => {
      const typed = TYPING.exec(before)?.[1];
      setTyping(typed);
      setAt(0);
      if (typed !== undefined && !asked.current) {
        asked.current = true;
        people().then(setAll, () => {
          asked.current = false;
        });
      }
    },
  };
}

function Suggestions({
  people,
  at,
  onPick,
}: {
  readonly people: readonly string[];
  /** Which one the keyboard is on. */
  readonly at: number;
  readonly onPick: (email: string) => void;
}): ReactNode {
  return people.length === 0 ? null : (
    <ul
      aria-label="People to mention"
      className="mt-1 rounded-md border border-border bg-popover p-1 shadow-pop"
    >
      {people.map((email, index) => (
        <li key={email}>
          <button
            type="button"
            aria-current={index === at ? true : undefined}
            // Before the box loses the cursor, which says where the name goes.
            onMouseDown={(event) => {
              event.preventDefault();
              onPick(email);
            }}
            className={`flex w-full min-w-0 items-baseline gap-1.5 rounded-md px-2 py-1 text-left text-caption ${index === at ? "bg-muted" : ""}`}
          >
            <span className="font-medium text-foreground">{nameOf(undefined, email)}</span>
            <span className="truncate text-muted-foreground">{email}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export function MentionBox(props: MentionBoxProps): ReactNode {
  const { label, value, onChange, people, placeholder, rows, autoFocus, className } = props;
  const box = useRef<HTMLTextAreaElement>(null);
  const names = useSuggestions(people);
  const pick = (email: string): void => {
    const end = box.current?.selectionStart ?? value.length;
    const start = end - (names.typing?.length ?? 0);
    onChange(`${value.slice(0, start)}${email} ${value.slice(end).trimStart()}`);
    names.close();
    box.current?.focus();
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    const picked = names.found[names.at];
    if (picked === undefined) {
      return;
    }
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step !== undefined) {
      names.setAt((names.at + step + names.found.length) % names.found.length);
    } else if (event.key === "Enter" || event.key === "Tab") {
      pick(picked);
    } else if (event.key === "Escape") {
      names.close();
    } else {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  };
  return (
    <div className="min-w-0 flex-1">
      <TextArea
        ref={box}
        aria-label={label}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
          names.look(event.target.value.slice(0, event.target.selectionStart));
        }}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        rows={rows}
        autoFocus={autoFocus}
        className={className}
      />
      <Suggestions people={names.found} at={names.at} onPick={pick} />
    </div>
  );
}
