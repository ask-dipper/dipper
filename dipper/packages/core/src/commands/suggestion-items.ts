// Suggestions in the Inbox: what each one says is read and checked again as it is shown.
import type { Context } from "../command.ts";
import type { StoredSuggestion } from "../discovery/store.ts";
import type { InboxItem, InboxRow, InboxSuggestion } from "../inbox/schema.ts";
import { SUGGESTION_GONE, SUGGESTION_SUBJECT, suggestionThread } from "../inbox/suggestion.ts";
import { looking, standingOf, type Looking } from "../inbox/repeated-work.ts";

const isSuggestion = ({ source }: Pick<InboxRow, "source">): boolean => source === "suggestion";

const rowOf = ({ person, rows }: Looking, id: string): StoredSuggestion | undefined =>
  rows.find(({ patternKey }) => suggestionThread(person, patternKey) === id);

async function suggestionIn(at: Looking, id: string): Promise<InboxSuggestion> {
  const row = rowOf(at, id);
  const standing = row === undefined ? undefined : await standingOf(row, at);
  if (standing === undefined) {
    return { state: "gone" };
  }
  if ("pattern" in standing) {
    const { kind, title, count, dates, commands, summary, schedule } = standing.pattern;
    const pattern = { kind, title, count, dates, commands };
    return {
      state: standing.state,
      pattern: {
        ...pattern,
        ...(summary === undefined ? {} : { summary }),
        ...(schedule === undefined ? {} : { schedule }),
      },
    };
  }
  if ("preference" in standing) {
    const { state, preference } = standing;
    return { state, preference: { ...preference, dates: [...preference.dates] } };
  }
  return standing;
}

const ENDED = {
  taken: "You took this up.",
  declined: "You turned this down.",
  gone: SUGGESTION_GONE,
} as const;

/** What a list row and the item's own heading say. */
function wordsOf({ state, pattern, preference }: InboxSuggestion) {
  const subject =
    pattern === undefined
      ? preference === undefined
        ? SUGGESTION_SUBJECT
        : "Use this by default?"
      : `You keep coming back to ${pattern.title}`;
  if (state !== "open") {
    return { subject, preview: ENDED[state] };
  }
  const offer = pattern?.kind === "routine" ? "Dipper can do this for you" : "Save it as a skill";
  return { subject, preview: preference?.value ?? offer };
}

/** The rows with each suggestion's own words, or none of them where it can't be shown now. */
export async function withSuggestions(context: Context, rows: InboxRow[]): Promise<InboxRow[]> {
  if (context.origin?.shared) {
    return rows.filter((row) => !isSuggestion(row));
  }
  if (!rows.some(isSuggestion)) {
    return rows;
  }
  const at = await looking(context);
  return Promise.all(
    rows.map(async (row) =>
      isSuggestion(row) ? { ...row, ...wordsOf(await suggestionIn(at, row.id)) } : row,
    ),
  );
}

export async function withSuggestion(context: Context, item: InboxItem): Promise<InboxItem> {
  if (!isSuggestion(item)) {
    return item;
  }
  const suggestion = await suggestionIn(await looking(context), item.id);
  const { subject, preview } = wordsOf(suggestion);
  const messages = item.messages.map((message) => ({ ...message, text: preview }));
  return { ...item, subject, messages, suggestion };
}
