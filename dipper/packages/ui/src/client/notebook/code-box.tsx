// A step's code, changed in place (concept/notebooks.md#editing-by-hand): a text box laid exactly
// over its own colored text, so it reads the same whether or not someone is typing in it. Leaving
// the box keeps the code, and Cmd/Ctrl+Enter also runs the step.
import { useState, type KeyboardEvent, type ReactNode } from "react";
import { SqlText } from "../components/sql-text.tsx";
import { TextArea } from "../components/text-area.tsx";

const INDENT = "    ";

/** The box and the text under it take the same place and type, so each letter covers its own. */
const SAME =
  "col-start-1 row-start-1 m-0 min-h-0 px-4 py-3 font-mono text-caption leading-relaxed whitespace-pre";

/** Code as it reads, colored when it is SQL. */
export function CodeText({
  text,
  sql,
}: {
  readonly text: string;
  readonly sql: boolean;
}): ReactNode {
  return sql ? <SqlText sql={text} /> : text;
}

interface CodeBoxProps {
  readonly name: string;
  readonly text: string;
  readonly sql: boolean;
  /** Keeps the code. False when it was refused, which leaves what was typed in the box. */
  readonly keep: (text: string) => Promise<boolean>;
  readonly run: () => void;
}

export function CodeBox({ name, text, sql, keep, run }: CodeBoxProps): ReactNode {
  const [typed, setTyped] = useState<string>();
  const shown = typed ?? text;
  const leave = (): void => {
    if (typed === undefined || typed === text || typed.trim() === "") {
      setTyped(undefined);
      return;
    }
    void keep(typed).then((kept) => {
      if (kept) {
        // Something typed since stays.
        setTyped((now) => (now === typed ? undefined : now));
      }
    });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    const box = event.currentTarget;
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      box.blur();
      run();
    } else if (event.key === "Escape") {
      box.blur();
    } else if (event.key === "Tab" && !event.shiftKey) {
      event.preventDefault();
      box.setRangeText(INDENT, box.selectionStart, box.selectionEnd, "end");
      setTyped(box.value);
    }
  };
  return (
    <div className="grid max-h-[32rem] overflow-auto rounded-control border border-transparent bg-sunken focus-within:border-ring">
      <pre aria-hidden="true" className={`${SAME} pointer-events-none`}>
        <CodeText text={shown} sql={sql} />
        {"\n"}
      </pre>
      <TextArea
        aria-label={`Code of ${name}`}
        title="Cmd or Ctrl+Enter runs it. Escape leaves the box."
        value={shown}
        rows={1}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        className={`${SAME} resize-none overflow-hidden rounded-none border-0 text-transparent caret-foreground dark:bg-transparent`}
        onChange={(event) => {
          setTyped(event.target.value);
        }}
        onBlur={leave}
        onKeyDown={onKeyDown}
      />
    </div>
  );
}
