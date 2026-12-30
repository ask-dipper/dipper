// Suggestions in the Inbox: what each one says is read and checked again as it is shown, and an
// answer counts once, for the version the person saw.
import { Value } from "typebox/value";
import { personOf } from "../access/person.ts";
import type { Commands, Context } from "../command.ts";
import type { StoredSuggestion } from "../discovery/store.ts";
import { CommandError } from "../errors.ts";
import { changed, inboxOf, mine } from "../inbox/access.ts";
import type { InboxAnswer } from "../inbox/content.ts";
import type { InboxItem, InboxRow, InboxSuggestion } from "../inbox/schema.ts";
import { SUGGESTION_GONE, SUGGESTION_SUBJECT, suggestionThread } from "../inbox/suggestion.ts";
import { MemoryLearned } from "./memory.ts";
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

/** Saves the preference under the rules for any Dipper learns: never while memory is off, or forgotten. */
async function learn(
  commands: Commands,
  context: Context,
  preference: { readonly category: string; readonly value: string },
): Promise<void> {
  const reply = await commands.run(
    "memory.learn",
    { ...preference, title: `Preference: ${preference.category}` },
    context,
  );
  if (!reply.ok) {
    throw new CommandError(reply.error.code, reply.error.message);
  }
  if (!Value.Check(MemoryLearned, reply.result) || !reply.result.saved) {
    throw new CommandError("conflict", "Dipper no longer saves this preference.");
  }
}

async function takeUp(
  context: Context,
  commands: Commands,
  { value, version }: InboxAnswer,
  { at, row }: { readonly at: Looking; readonly row: StoredSuggestion },
): Promise<void> {
  const standing = await standingOf(row, at);
  if (standing.state !== "open") {
    throw new CommandError("conflict", SUGGESTION_GONE);
  }
  const preference = "preference" in standing ? standing.preference : undefined;
  if (value !== undefined && preference === undefined) {
    throw new CommandError("invalid_input", "Only a suggested preference takes your own words.");
  }
  const { store, workspace, person } = at;
  const decision = { at: context.now().toISOString(), taken: true, version };
  if (!(await store.decide(workspace, person, row.patternKey, decision))) {
    throw changed();
  }
  if (preference === undefined) {
    return;
  }
  try {
    const { category } = preference;
    await learn(commands, context, { category, value: value ?? preference.value });
  } catch (error) {
    await store.reopen(workspace, person, row.patternKey);
    throw error;
  }
}

/** The person's own yes or no. A yes to a routine or skill only lets them ask for it in chat. */
export async function answerSuggestion(
  context: Context,
  commands: Commands,
  input: InboxAnswer,
): Promise<InboxItem> {
  const item = await mine(context, input.id);
  if (item.version !== input.version) {
    throw changed();
  }
  const at = await looking(context);
  const row = rowOf(at, input.id);
  if (row === undefined) {
    throw new CommandError("conflict", SUGGESTION_GONE);
  }
  if (input.decision === "allow") {
    await takeUp(context, commands, input, { at, row });
  } else {
    const decision = { at: context.now().toISOString(), taken: false, version: input.version };
    if (!(await at.store.decide(at.workspace, at.person, row.patternKey, decision))) {
      throw changed();
    }
  }
  await inboxOf(context).mark(personOf(context), { id: input.id, done: true });
  return mine(context, input.id);
}
