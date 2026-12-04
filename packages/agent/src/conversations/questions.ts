// The `ask` contract (concept/chat.md#asking-questions): one to four multiple-choice questions,
// asked together, and the person's answers, checked against them before they are accepted. The
// shapes are browser.ts's, strict here: these check what the AI model and any client send.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { strictQuestions, type Answer, type Question } from "../browser.ts";

/** The choice Dipper adds to every question, with a text box. */
const OTHER = "Other";

export const AskInput = Type.Object(
  { questions: Type.Array(strictQuestions.Question, { minItems: 1, maxItems: 4 }) },
  { additionalProperties: false },
);

/** The questions, or why they can't be asked. */
export function checkQuestions(input: Static<typeof AskInput>): string | undefined {
  for (const { header, options } of input.questions) {
    const clash = options.find(({ label }) => label.trim().toLowerCase() === OTHER.toLowerCase());
    if (clash !== undefined) {
      return `${header}: Dipper adds the "${OTHER}" choice itself, so no option may be called ${clash.label}.`;
    }
  }
  return undefined;
}

/** The person's answer to one question, by its position. */
export const AnswerSchema = strictQuestions.Answer;

const Answers = Type.Array(AnswerSchema, { minItems: 1 });

/**
 * Checks untrusted answers against the questions, since they may come from any client
 * (concept/chat.md#asking-questions).
 */
export function checkAnswers(
  questions: readonly Question[],
  answers: unknown,
): { readonly answers: Answer[] } | { readonly problem: string } {
  if (!Value.Check(Answers, answers)) {
    return { problem: "The answers aren't in the expected shape." };
  }
  const seen = new Set<number>();
  for (const answer of answers) {
    const question = questions[answer.question];
    if (question === undefined || seen.has(answer.question)) {
      return { problem: `There is no question ${String(answer.question + 1)} to answer.` };
    }
    seen.add(answer.question);
    const problem = checkAnswer(question, answer);
    if (problem !== undefined) {
      return { problem };
    }
  }
  return { answers };
}

function checkAnswer(question: Question, { picked = [], other }: Answer): string | undefined {
  const labels = new Set(question.options.map(({ label }) => label));
  const unknown = picked.find((label) => !labels.has(label));
  if (unknown !== undefined) {
    return `${question.header} has no option called ${unknown}.`;
  }
  const chosen = picked.length + (other === undefined ? 0 : 1);
  if (chosen === 0) {
    return `Pick an option for ${question.header}, or leave it out.`;
  }
  if (question.multiSelect !== true && chosen > 1) {
    return `${question.header} takes one choice.`;
  }
  return undefined;
}

/**
 * The answers as the person's message ("Revenue: Net revenue. Channels: Online store, Amazon."),
 * naming the questions left blank so the agent can tell "not decided" from "decided".
 */
export function answerText(questions: readonly Question[], answers: readonly Answer[]): string {
  const byQuestion = new Map(answers.map((answer) => [answer.question, answer]));
  const parts = questions.map((question, index) => {
    const answer = byQuestion.get(index);
    if (answer === undefined) {
      return `${question.header}: left blank.`;
    }
    const chosen = [
      ...(answer.picked ?? []),
      ...(answer.other === undefined ? [] : [answer.other]),
    ];
    const note = answer.note === undefined || answer.note === "" ? "" : ` (${answer.note})`;
    return `${question.header}: ${chosen.join(", ")}${note}.`;
  });
  return parts.join(" ");
}
