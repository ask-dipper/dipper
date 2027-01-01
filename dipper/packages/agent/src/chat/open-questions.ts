// The questions waiting for an answer, as the chat shows them.
import type { OpenQuestions } from "../browser.ts";
import type { OpenSet } from "../conversations/docs.ts";

export const displayedQuestions = ({ id, kind, questions }: OpenSet): OpenQuestions => ({
  id,
  kind,
  questions,
});
