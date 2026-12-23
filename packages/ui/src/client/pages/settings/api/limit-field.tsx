// A monthly limit in US dollars, edited where it shows. Save and Cancel appear beside it once it
// changes, in a place kept for them. Enter saves and Escape puts it back. Blank is no limit.
import { useRef, useState, type ReactNode, type SyntheticEvent } from "react";
import { Button } from "../../../../vendor/shadcn/button.tsx";
import { cn } from "../../../../vendor/shadcn/utils.ts";
import { onEscape } from "../../../components/key-entry.tsx";
import { useAction } from "../../../data/action.ts";
import { Problem } from "../../../states/problem.tsx";
import { AmountInput } from "./amount-input.tsx";
import { amountText, numberOf } from "./amounts.ts";

interface LimitFieldProps {
  readonly id?: string;
  readonly label: string;
  readonly amount: number | null;
  /** What a blank field means here, such as "No limit". */
  readonly blank: string;
  /** What the limit does, under the field. */
  readonly says?: ReactNode;
  /** What saving this amount does, when it is worth saying first. */
  readonly warn?: (amount: number | null) => string | undefined;
  readonly onSave: (amount: number | null) => Promise<void>;
  /** Where the field opens in place of an amount: closes it, saved or not. */
  readonly onDone?: () => void;
}

const NOT_AMOUNT = "Enter an amount in dollars, such as 150, or leave it blank.";

export function LimitField(props: LimitFieldProps): ReactNode {
  const { id, label, amount, blank, says, warn, onSave, onDone } = props;
  const [typed, setTyped] = useState<string>();
  /** What was last entered, so a problem shows only beside the amount that had it. */
  const [sent, setSent] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  const { busy, problem, run } = useAction({ again: true });
  const text = typed ?? amountText(amount);
  const next = amountOf(text);
  const wrong = sent === text && next === undefined;
  const changed = next !== amount;
  const shown = changed || onDone !== undefined;
  const done = (): void => {
    setTyped(undefined);
    setSent(undefined);
    input.current?.focus();
    onDone?.();
  };
  const submit = (event: SyntheticEvent): void => {
    event.preventDefault();
    setSent(text);
    if (next === undefined) {
      return;
    }
    run(async () => {
      if (changed) {
        await onSave(next);
      }
      done();
    });
  };
  return (
    <form
      className="flex flex-col gap-1.5"
      onSubmit={submit}
      onKeyDown={(event) => {
        onEscape(done)(event);
      }}
    >
      <span className="flex items-center gap-1.5">
        <AmountInput
          id={id}
          ref={input}
          aria-label={label}
          aria-invalid={wrong}
          className="w-28"
          placeholder={blank}
          value={text}
          readOnly={busy}
          autoFocus={onDone !== undefined}
          onValue={setTyped}
        />
        <SaveOrCancel shown={shown} busy={busy} changed={changed} onCancel={done} />
      </span>
      <Consequence warning={changed && next !== undefined ? warn?.(next) : undefined} says={says} />
      <Problem text={wrong ? NOT_AMOUNT : sent === text ? problem : undefined} />
    </form>
  );
}

/** The buttons beside a changed amount. Their place is kept, so nothing moves as they come. */
function SaveOrCancel(props: {
  readonly shown: boolean;
  readonly busy: boolean;
  readonly changed: boolean;
  readonly onCancel: () => void;
}): ReactNode {
  const { shown, busy, changed, onCancel } = props;
  return (
    <span className={shown ? "flex gap-1" : "invisible flex gap-1"}>
      <Button type="submit" size="sm" variant="outline" disabled={busy || !changed}>
        {busy ? "Saving…" : "Save"}
      </Button>
      <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
        Cancel
      </Button>
    </span>
  );
}

interface ConsequenceProps {
  readonly warning: string | undefined;
  readonly says: ReactNode;
}

/** What the limit does. A warning about the typed amount takes its place, so nothing moves. */
function Consequence({ warning, says }: ConsequenceProps): ReactNode {
  const text = warning ?? says;
  return text === undefined ? null : (
    <p
      role="status"
      className={cn(
        "text-[12.5px] text-pretty",
        warning === undefined ? "text-fg-3" : "text-warning",
      )}
    >
      {text}
    </p>
  );
}

/** What was typed as an amount: null for a blank field, and undefined when it isn't one. */
const amountOf = (text: string): number | null | undefined =>
  text.trim() === "" ? null : numberOf(text);
