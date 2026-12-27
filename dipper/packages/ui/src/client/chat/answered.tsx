// Questions the person has answered (concept/chat.md#asking-questions): the form gives way to a
// quiet record of each question and what was chosen, which stays in the conversation.
import { CheckIcon } from "lucide-react";
import type { ReactNode } from "react";
import type { Answer, AnsweredSet } from "@dipper/agent/browser";

/** What was chosen for a question: the picked labels, then the typed answer. */
function chosenOf(answer: Answer | undefined): string[] {
  const other = answer?.other?.trim();
  return [...(answer?.picked ?? []), ...(other === undefined || other === "" ? [] : [other])];
}

function Chosen({ label }: { readonly label: string }): ReactNode {
  return (
    <li className="flex min-w-0 items-start gap-2 text-body font-medium">
      <span
        aria-hidden
        className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full bg-brand text-brand-foreground"
      >
        <CheckIcon className="size-3" strokeWidth={3} />
      </span>
      <span className="min-w-0 flex-1 wrap-anywhere">{label}</span>
    </li>
  );
}

/** One question with its choices, or "Left blank" for one skipped. */
function Answered({ question, chosen }: { readonly question: string; readonly chosen: string[] }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5 py-3">
      <p className="text-caption wrap-anywhere text-fg-2">{question}</p>
      {chosen.length === 0 ? (
        <p className="text-body text-fg-3">Left blank</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {chosen.map((label) => (
            <Chosen key={label} label={label} />
          ))}
        </ul>
      )}
    </div>
  );
}

/** Every question of the sets answered together, with the choices made. */
export function AnsweredQuestions({
  sets,
  by,
}: {
  readonly sets: readonly AnsweredSet[];
  /** Who answered, when someone else did. */
  readonly by?: string | undefined;
}): ReactNode {
  return (
    <div
      role="group"
      aria-label={by === undefined ? "Your answers" : `${by}’s answers`}
      className="flex min-w-0 flex-col divide-y rounded-card border px-4 text-foreground"
    >
      {sets.flatMap((set, at) =>
        set.questions.map((question, index) => (
          <Answered
            key={`${String(at)}-${question.header}`}
            question={question.question}
            chosen={chosenOf(set.answers.find((answer) => answer.question === index))}
          />
        )),
      )}
    </div>
  );
}
