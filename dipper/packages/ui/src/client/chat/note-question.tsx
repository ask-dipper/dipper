// Keep preview text out of the session cache. A mounted card asks once for its
// own preview, aborting the request on close or when a different card replaces it.
import type { Answer, OpenQuestions } from "@dipper/agent/browser";
import { useMemo, type ReactNode } from "react";
import { ApiError } from "../api.ts";
import { useLoad } from "../data/load.ts";
import { readNoteCard } from "./chat-api.ts";
import { QuestionsForm } from "./questions.tsx";

interface Props {
  readonly conversation: string | undefined;
  readonly open: OpenQuestions;
  readonly onAnswer: (answers: Answer[]) => Promise<void>;
  readonly read?: typeof readNoteCard;
}

export function QuestionCard({
  conversation,
  open,
  onAnswer,
  read = readNoteCard,
}: Props): ReactNode {
  const { id } = open;
  const checking = open.questions[0]?.checkingNote === true;
  const request = useMemo(() => {
    if (!checking || conversation === undefined) {
      return undefined;
    }
    return async (signal: AbortSignal) => {
      const card = await read(conversation, id, signal);
      const question = card?.questions[0];
      if (question?.retryNote === true) {
        throw new ApiError(question.effect ?? question.question);
      }
      return card;
    };
  }, [checking, conversation, id, read]);
  const preview = useLoad(request, { followWrites: false });
  if (preview.state === "loaded") {
    return preview.value ? (
      <QuestionsForm note={checking} open={preview.value} onAnswer={onAnswer} />
    ) : null;
  }
  if (preview.state === "failed") {
    const questions = open.questions.map((q) => ({
      ...q,
      effect: preview.message,
      retryNote: true,
    }));
    return (
      <QuestionsForm
        note={checking}
        open={{ ...open, questions }}
        onAnswer={onAnswer}
        onRetryNote={preview.retry}
      />
    );
  }
  return <QuestionsForm note={checking} open={open} onAnswer={onAnswer} />;
}
