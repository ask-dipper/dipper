// The agent's questions (concept/chat.md#asking-questions): tabs labeled by their headers, buttons
// for a single choice, checkboxes for several, an "Other" box, and Submit. With several questions,
// Next moves to the following one and the last one has Submit. A single-choice question answers on
// one click when it is the only question, or the last one with every earlier question answered;
// the last one keeps Submit so it can be left blank. A question left blank is sent as left blank.
// The form takes one answer, and another only if the first didn't reach the server. An allowed
// write runs before its answer returns, so the form gives way at once to the choices made and a
// line saying Dipper is working on it. When the form appears, its first option takes keyboard
// focus, so Enter picks it, unless the person is typing somewhere.
import { CheckIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";
import { Problem } from "../states/problem.tsx";
import { useWarehousePreview } from "./warehouse-preview.tsx";
import { ApprovalWords } from "../components/approval-words.tsx";
import { useAction } from "../data/action.ts";
import { AnsweredQuestions } from "./answered.tsx";
import { ProgressLine } from "./messages.tsx";
import { Input } from "../../vendor/shadcn/input.tsx";
import type { Answer, OpenQuestions, Question } from "@dipper/agent/browser";

interface Choice {
  readonly picked: readonly string[];
  /** The text typed under Other, or undefined while Other isn't chosen. */
  readonly other: string | undefined;
}

const NONE: Choice = { picked: [], other: undefined };

/** The answers to send: one for each question with a choice. */
function answersOf(choices: readonly Choice[]): Answer[] {
  return choices.flatMap((choice, question) => {
    const other = choice.other?.trim();
    const typed = other === undefined || other === "" ? {} : { other };
    return choice.picked.length === 0 && !("other" in typed)
      ? []
      : [
          {
            question,
            ...(choice.picked.length === 0 ? {} : { picked: [...choice.picked] }),
            ...typed,
          },
        ];
  });
}

/** The choice after clicking an option: one replaces another, or several toggle. */
function pick(question: Question, choice: Choice, label: string): Choice {
  if (question.multiSelect !== true) {
    return { picked: [label], other: undefined };
  }
  const has = choice.picked.includes(label);
  return {
    ...choice,
    picked: has ? choice.picked.filter((each) => each !== label) : [...choice.picked, label],
  };
}

/** Whether the shown question's new choice, an option and not Other, sends the answers. */
function sendsOnClick(
  questions: readonly Question[],
  shown: number,
  choices: readonly Choice[],
): boolean {
  const choice = choices[shown];
  const picked = choice?.other === undefined && (choice?.picked.length ?? 0) > 0;
  if (!picked || questions[shown]?.multiSelect === true || shown !== questions.length - 1) {
    return false;
  }
  const answered = new Set(answersOf(choices).map((answer) => answer.question));
  return questions.every((_, index) => index >= shown || answered.has(index));
}

interface OptionProps {
  readonly disabled?: boolean;
  readonly label: string;
  readonly description?: string | undefined;
  readonly chosen: boolean;
  readonly multi: boolean;
  readonly onClick: () => void;
}

function OptionButton({
  disabled,
  label,
  description,
  chosen,
  multi,
  onClick,
}: OptionProps): ReactNode {
  return (
    <button
      type="button"
      disabled={disabled}
      role={multi ? "checkbox" : "radio"}
      aria-checked={chosen}
      onClick={onClick}
      className={cn(
        "flex w-full min-w-0 items-start gap-2.5 rounded-control border bg-card px-3 py-2 text-left hover:bg-hover focus-visible:border-ring",
        chosen && "border-brand bg-brand-tint hover:bg-brand-tint",
        disabled === true && "cursor-not-allowed opacity-50",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "mt-0.5 flex size-4 shrink-0 items-center justify-center border",
          multi ? "rounded-chip" : "rounded-full",
          chosen && "border-brand bg-brand text-brand-foreground",
        )}
      >
        {chosen ? <CheckIcon className="size-3" strokeWidth={3} /> : null}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-body font-medium wrap-anywhere">{label}</span>
        {description === undefined || description === "" ? null : (
          <span className="max-h-60 overflow-y-auto text-caption wrap-anywhere whitespace-pre-line text-fg-2">
            {description}
          </span>
        )}
      </span>
    </button>
  );
}

interface QuestionProps {
  readonly note: boolean;
  readonly question: Question;
  readonly choice: Choice;
  readonly onChange: (choice: Choice) => void;
  /** Shows the following question, or undefined on the last one. */
  readonly onNext: (() => void) | undefined;
}

/** Whether plain buttons say it all, as for Allow and Don't allow, with no words of their own. */
const isDecision = ({ effect, multiSelect, options }: Question): boolean =>
  effect !== undefined &&
  multiSelect !== true &&
  options.every(({ description }) => description === "");

interface ChoicesProps extends Pick<QuestionProps, "question" | "choice" | "onChange" | "note"> {
  /** Until a preview of the change is ready, it can't be allowed. */
  readonly blocked: boolean;
}

/** The choice after clicking Other, which opens or closes its text box. */
const toggleOther = (multi: boolean, choice: Choice): Choice => ({
  picked: multi ? choice.picked : [],
  other: choice.other === undefined ? "" : undefined,
});

/** Allow, Don't allow and Other, as the buttons they are: a click on either of the first answers. */
function Decision({ question, choice, onChange, blocked, note }: ChoicesProps): ReactNode {
  const ownWords = choice.other !== undefined;
  // Reserve Allow's position while checking and on retry. A click aimed at
  // Don't allow must never land on Allow as the preview arrives.
  const checking = note && !question.options.some((option) => option.label === "Allow");
  const options = checking ? [{ label: "Allow" }, ...question.options] : question.options;
  return (
    <div className="flex min-w-0 flex-wrap gap-2 pt-1">
      {options.map(({ label }, index) => (
        <Button
          key={label}
          type="button"
          size="sm"
          data-choice={label}
          // Submit is the filled button while the person types their own answer.
          variant={index === 0 && !ownWords ? "default" : "outline"}
          disabled={(checking || blocked) && label === "Allow"}
          onClick={() => {
            onChange(pick(question, choice, label));
          }}
        >
          {label}
        </Button>
      ))}
      <Button
        type="button"
        size="sm"
        variant="ghost"
        aria-expanded={ownWords}
        onClick={() => {
          onChange(toggleOther(false, choice));
        }}
      >
        Other
      </Button>
    </div>
  );
}

function Options({ question, choice, onChange, blocked }: ChoicesProps): ReactNode {
  const multi = question.multiSelect === true;
  return (
    <div role={multi ? "group" : "radiogroup"} className="flex min-w-0 flex-col gap-1.5">
      {question.options.map((option) => (
        <OptionButton
          key={option.label}
          disabled={blocked && option.label === "Allow"}
          label={option.label}
          description={option.description}
          chosen={choice.picked.includes(option.label)}
          multi={multi}
          onClick={() => {
            onChange(pick(question, choice, option.label));
          }}
        />
      ))}
      <OptionButton
        label="Other"
        chosen={choice.other !== undefined}
        multi={multi}
        onClick={() => {
          onChange(toggleOther(multi, choice));
        }}
      />
    </div>
  );
}

/** From this many characters or lines on, what would be sent shows in part, until asked for. */
const LONG = 700;
const TALL = 12;

/**
 * All that a call to an outside service would send. It stays out of the options, so reading or
 * selecting it answers nothing, and says so when there is more than it shows.
 */
function Sends({
  text,
  note = false,
}: {
  readonly text: string;
  readonly note?: boolean;
}): ReactNode {
  const [all, setAll] = useState(false);
  const cut = !all && (text.length > LONG || text.split("\n").length > TALL);
  return (
    <div className="flex min-w-0 flex-col items-start gap-1">
      <p className="text-caption font-medium">{note ? "Note preview" : "What it sends"}</p>
      <pre
        className={cn(
          "w-full rounded-control bg-sunken px-3 py-2 wrap-anywhere whitespace-pre-wrap text-foreground",
          note ? "font-sans text-body" : "font-mono text-caption",
          cut && "max-h-40 overflow-hidden",
        )}
      >
        {text}
      </pre>
      {cut ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => {
            setAll(true);
          }}
        >
          Show all {text.length.toLocaleString("en-US")} characters{note ? "" : " it sends"}
        </Button>
      ) : null}
    </div>
  );
}

/** What a permission question asks the person to allow. The agent's own questions have none. */
function Allowing({ question: { effect, summary, details } }: Pick<QuestionProps, "question">) {
  return effect === undefined ? null : (
    <ApprovalWords effect={effect} summary={summary} details={details} />
  );
}

function QuestionFields(props: QuestionProps): ReactNode {
  const { question, choice, onChange, onNext } = props;
  const preview = useWarehousePreview(question.warehouse);
  const Choices = isDecision(question) ? Decision : Options;
  return (
    // A fieldset is never narrower than its longest line unless told it may be.
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend
        className={cn(
          "mb-2 max-w-full wrap-anywhere",
          question.effect === undefined ? "text-body font-medium" : "text-lead font-semibold",
        )}
      >
        {question.question}
      </legend>
      {preview.card}
      <Allowing question={question} />
      {question.sends === undefined ? null : <Sends text={question.sends} />}
      {question.notePreview === undefined ? null : <Sends text={question.notePreview} note />}
      <Choices
        note={props.note}
        question={question}
        choice={choice}
        onChange={onChange}
        blocked={preview.blocked}
      />
      {choice.other === undefined ? null : (
        <Input
          aria-label={`Other answer to: ${question.question}`}
          value={choice.other}
          onChange={(event) => {
            onChange({ ...choice, other: event.target.value });
          }}
          // Enter in a form's text box submits the form. Before the last question it means Next.
          onKeyDown={(event) => {
            if (event.key === "Enter" && onNext !== undefined) {
              event.preventDefault();
              onNext();
            }
          }}
          placeholder="Type your answer"
        />
      )}
    </fieldset>
  );
}

interface TabsProps {
  readonly questions: readonly Question[];
  readonly shown: number;
  readonly answered: (index: number) => boolean;
  readonly onShow: (index: number) => void;
}

function HeaderTabs({ questions, shown, answered, onShow }: TabsProps): ReactNode {
  return (
    <div role="tablist" className="flex flex-wrap gap-1.5">
      {questions.map((question, index) => (
        <button
          key={question.header}
          type="button"
          role="tab"
          aria-selected={index === shown}
          onClick={() => {
            onShow(index);
          }}
          className={cn(
            "flex h-7 max-w-full items-center gap-1 rounded-chip border px-2.5 text-caption font-medium text-fg-2 hover:bg-hover",
            index === shown && "border-line-strong bg-sunken text-foreground",
          )}
        >
          {answered(index) ? <CheckIcon className="size-3 shrink-0" /> : null}
          <span className="min-w-0 truncate">{question.header}</span>
        </button>
      ))}
    </div>
  );
}

interface QuestionsFormProps {
  readonly note?: boolean;
  readonly open: OpenQuestions;
  readonly onRetryNote?: (() => void) | undefined;
  /** Rejects when the answer didn't reach the server. */
  readonly onAnswer: (answers: Answer[]) => Promise<void>;
}

/** Whether the focused element is a box that holds text the person typed. */
function typing(): boolean {
  const active = document.activeElement;
  if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
    return active.value !== "";
  }
  return (
    active instanceof HTMLElement && active.isContentEditable && active.textContent.trim() !== ""
  );
}

/** A ref for the form, whose first option takes focus when the form appears, or comes back. */
function useFocusFirstOption(sent: boolean, note: boolean): RefObject<HTMLFormElement | null> {
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (!typing()) {
      // Never focus Allow automatically, even after an unsuccessful submission.
      const selector = note
        ? `[data-choice="Don't allow"]`
        : '[role="radio"], [role="checkbox"], [data-choice]';
      form.current?.querySelector<HTMLElement>(selector)?.focus();
    }
  }, [sent, note]);
  return form;
}

interface StepProps {
  /** Shows the following question, or undefined on the last one, which submits. */
  readonly onNext: (() => void) | undefined;
  readonly disabled: boolean;
}

/**
 * Next on every question but the last, and Submit on the last. The keys make them two buttons on
 * the page: were Next to turn into Submit during its own click, the browser would finish that
 * click on a submit button and send the form.
 */
function StepButton({ onNext, disabled }: StepProps): ReactNode {
  return onNext === undefined ? (
    <Button key="submit" type="submit" size="sm" className="self-end" disabled={disabled}>
      Submit
    </Button>
  ) : (
    <Button
      key="next"
      type="button"
      size="sm"
      className="self-end"
      disabled={disabled}
      onClick={onNext}
    >
      Next
    </Button>
  );
}

/** Shows the question after `shown`, or undefined on the last one. */
function nextStep(
  shown: number,
  count: number,
  show: (index: number) => void,
): (() => void) | undefined {
  return shown < count - 1
    ? () => {
        show(shown + 1);
      }
    : undefined;
}

function ChoiceProblem({ problem }: { readonly problem: string | undefined }): ReactNode {
  if (problem === undefined) {
    return null;
  }
  return (
    <Problem
      text={`Couldn’t send your choice. Try submitting it again. ${problem}`}
      className="text-body"
    />
  );
}

/** The choices on their way, in place of the form. */
function Sent({
  open: { kind, questions },
  answers,
}: Pick<QuestionsFormProps, "open"> & { readonly answers: Answer[] }): ReactNode {
  return (
    <>
      <AnsweredQuestions sets={[{ kind, questions, answers }]} />
      <ProgressLine text="Working on it…" />
    </>
  );
}

/** Questions in a shared chat that only someone else can answer, since their message led to them. */
export function OthersQuestions({
  open: { kind, questions },
  name,
}: Pick<QuestionsFormProps, "open"> & { readonly name: string }): ReactNode {
  return (
    <section
      aria-label={`Questions for ${name}`}
      className="flex min-w-0 flex-col gap-3 rounded-card bg-card p-4 shadow-card"
    >
      {questions.map((question) => (
        <div key={question.header} className="flex min-w-0 flex-col gap-2">
          <h3
            className={cn(
              "wrap-anywhere",
              question.effect === undefined ? "text-body font-medium" : "text-lead font-semibold",
            )}
          >
            {question.question}
          </h3>
          <Allowing question={question} />
          {question.sends === undefined ? null : <Sends text={question.sends} />}
        </div>
      ))}
      <p className="text-label text-fg-2">
        Only {name} can {kind === "write" ? "allow" : "answer"} this, because {name} asked for it.
      </p>
    </section>
  );
}

// Keep retry and failure messages above the note. In a bottom-following chat
// a disappearing control below the row would put Allow under a second press.
function QuestionBody({
  problem,
  retry,
  ...fields
}: QuestionProps & {
  readonly problem: string | undefined;
  readonly retry: (() => void) | undefined;
}) {
  return (
    <>
      {retryButton(fields.question, retry)}
      {fields.note ? <ChoiceProblem problem={problem} /> : null}
      <QuestionFields {...fields} />
      {fields.note ? null : <ChoiceProblem problem={problem} />}
    </>
  );
}

export function QuestionsForm({ open, onAnswer, ...props }: QuestionsFormProps): ReactNode {
  const { questions } = open;
  const [choices, setChoices] = useState<Choice[]>(() => questions.map(() => NONE));
  const [shown, setShown] = useState(0);
  const { busy: sent, problem, run } = useAction();
  const form = useFocusFirstOption(sent, props.note === true);
  const question = questions[shown];
  if (question === undefined) {
    return null;
  }
  // One single-choice question has no Submit, since a click answers it, unless Other needs typing.
  const oneClick = questions.length === 1 && question.multiSelect !== true;
  const change = (choice: Choice): void => {
    const next = choices.map((each, index) => (index === shown ? choice : each));
    if (sendsOnClick(questions, shown, next)) {
      run(async () => {
        setChoices(next);
        await onAnswer(answersOf(next));
      });
    } else {
      setChoices(next);
    }
  };
  const answers = answersOf(choices);
  if (sent) {
    return <Sent open={open} answers={answers} />;
  }
  const next = nextStep(shown, questions.length, setShown);
  return (
    <form
      ref={form}
      aria-label="The agent's questions"
      className="flex min-w-0 flex-col gap-3 rounded-card bg-card p-4 shadow-card"
      onSubmit={(event) => {
        event.preventDefault();
        run(async () => onAnswer(answers));
      }}
    >
      {questions.length > 1 ? (
        <HeaderTabs
          questions={questions}
          shown={shown}
          answered={(index) => answers.some((answer) => answer.question === index)}
          onShow={setShown}
        />
      ) : null}
      <QuestionBody
        note={props.note === true}
        question={question}
        choice={choices[shown] ?? NONE}
        onChange={change}
        onNext={next}
        problem={problem}
        retry={props.onRetryNote}
      />
      {oneClick && choices[shown]?.other === undefined ? null : (
        <StepButton onNext={next} disabled={next === undefined && answers.length === 0} />
      )}
    </form>
  );
}

function retryButton(question: Question, retry: (() => void) | undefined): ReactNode {
  return question.retryNote === true && retry ? (
    <Button type="button" onClick={retry}>
      Try again
    </Button>
  ) : null;
}
