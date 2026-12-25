// An action's questions, asked in the search box before it runs (concept/skills.md#inputs): one
// at a time, under the action's title, each answered with Enter. A required question waits for an
// answer; Enter skips one that isn't. After the last answer, the action runs with them all.
import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Kbd } from "../../navigation/kbd.tsx";
import type { Action, ActionInput } from "./results.ts";

interface ActionInputsProps {
  readonly action: Action;
  readonly inputs: readonly ActionInput[];
  /** Runs once every question has its answer, "" for one skipped. */
  readonly onDone: (answers: readonly string[]) => void;
}

/** What Enter does on this question: on to the next one, or run the action after the last. */
function enterHint(input: ActionInput, last: boolean, text: string): string {
  if (!input.required && text.trim() === "") {
    return "skip";
  }
  return last ? "run" : "next";
}

/** What the keys do, under the rows or the question. With `moves`, the arrow keys move between rows. */
export function KeyHints({
  enter,
  moves = false,
}: {
  readonly enter: string;
  readonly moves?: boolean;
}): ReactNode {
  return (
    <footer className="flex items-center gap-4 border-t px-4 py-2 text-caption text-fg-3">
      {moves ? (
        <span className="flex items-center gap-1.5">
          <Kbd>↑</Kbd>
          <Kbd>↓</Kbd> move
        </span>
      ) : null}
      <span className="flex items-center gap-1.5">
        <Kbd>↵</Kbd> {enter}
      </span>
      <span className="flex items-center gap-1.5">
        <Kbd>esc</Kbd> close
      </span>
    </footer>
  );
}

/** The answers so far, the one being typed, and what Enter does with it. */
function useAnswers({ inputs, onDone }: Omit<ActionInputsProps, "action">) {
  const [answers, setAnswers] = useState<readonly string[]>([]);
  const [text, setText] = useState("");
  const [waiting, setWaiting] = useState(false);
  // Set once the action has run, so an Enter while the box closes doesn't run it again.
  const done = useRef(false);
  const type = (typed: string): void => {
    setText(typed);
    setWaiting(false);
  };
  const at = answers.length;
  const last = at === inputs.length - 1;
  const enter = (event: KeyboardEvent<HTMLInputElement>): void => {
    // isComposing: an Enter that confirms an IME word (Japanese, Chinese) must not answer.
    if (event.key !== "Enter" || event.nativeEvent.isComposing) {
      return;
    }
    event.preventDefault();
    if (done.current) {
      return;
    }
    if (inputs[at]?.required === true && text.trim() === "") {
      setWaiting(true);
      return;
    }
    const all = [...answers, text.trim()];
    setWaiting(false);
    setText("");
    if (last) {
      done.current = true;
      onDone(all);
    } else {
      setAnswers(all);
    }
  };
  return { at, last, text, type, waiting, enter };
}

export function ActionInputs({ action, inputs, onDone }: ActionInputsProps): ReactNode {
  const { at, last, text, type, waiting, enter } = useAnswers({ inputs, onDone });
  const input = inputs[at];
  if (input === undefined) {
    return null;
  }
  const { icon: Icon } = action;
  return (
    <div>
      <header className="flex items-center gap-2.5 px-4 pt-3 text-caption text-fg-3">
        <Icon className="size-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate">{action.title}</span>
        {inputs.length > 1 ? <span>{`${String(at + 1)} of ${String(inputs.length)}`}</span> : null}
      </header>
      <label className="block px-4 pt-2 pb-3">
        <span className="block text-body font-semibold">
          {input.prompt}
          {input.required ? null : <span className="font-normal text-fg-3"> (optional)</span>}
        </span>
        <input
          // A fresh box for each question, which takes the keyboard as it appears.
          key={at}
          data-dipper-launch={
            last && action.id.startsWith("skill:") && (!input.required || text.trim() !== "")
              ? ""
              : undefined
          }
          autoFocus
          value={text}
          onChange={(event) => {
            type(event.target.value);
          }}
          onKeyDown={enter}
          aria-invalid={waiting}
          className="mt-2 h-10 w-full bg-transparent text-body outline-hidden placeholder:text-fg-3"
          placeholder="Type your answer…"
        />
        {waiting ? (
          <span role="alert" className="block text-caption text-fg-3">
            Answer this to run it.
          </span>
        ) : null}
      </label>
      <KeyHints enter={enterHint(input, last, text)} />
    </div>
  );
}
