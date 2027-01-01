// The questions waiting for an answer, as the chat shows them to one person.
import type { OpenQuestions } from "../browser.ts";
import type { OpenSet } from "../conversations/docs.ts";

/** In a shared chat each set also says whose it is, as only that person may answer it. */
export function displayedQuestions(
  { id, kind, questions, by }: OpenSet,
  owner: string | undefined,
): OpenQuestions {
  return { id, kind, questions, ...(owner === undefined ? {} : { by: by ?? owner }) };
}
