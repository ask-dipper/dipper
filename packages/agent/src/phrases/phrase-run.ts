// Settling a phrase without the AI model (concept/agent-runtime.md#phrases). Dipper runs the
// phrase's command as the person and writes one entry: the person's message, with a note saying
// what Dipper did, for the AI model to read later, and the step and reply the chat draws. No run
// starts and no AI model is asked, so nothing pretends to be the AI model's.
import { randomUUID } from "node:crypto";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { UserMessage } from "@earendil-works/pi-ai";
import { InboxDoc, LiveDoc, type Conversation } from "@earendil-works/pi-durable";
import { escapeClosingTag } from "@dipper/core";
import { ownConversation, type Store } from "../conversations/conversations.ts";
import { labeled } from "../command-runtime/result-label.ts";
import { alreadySent, commitMessage, type Message } from "../conversations/messages.ts";
import { dipperNote } from "../content/notes.ts";
import { matchPhrase, PHRASE_ENTRY, type Phrase, type SettledPhrase } from "./phrases.ts";
import { chatContext, type Runtime } from "../runtime.ts";
import { textBlocks } from "../content/blocks.ts";
import { RUN_COMMAND } from "../command-runtime/command-names.ts";
import { ranCommand } from "../command-runtime/run.ts";

const context = BACKGROUND_CONTEXT;

/**
 * Whether the conversation is working on something, or has messages waiting. A phrase then goes to
 * the AI model like any message, so its step never lands in the middle of a run.
 */
async function busy(store: Store, conversation: Conversation): Promise<boolean> {
  const live = await store.harness.snapshot(LiveDoc, conversation.id, context);
  const inbox = await store.harness.snapshot(InboxDoc, conversation.id, context);
  return live?.run !== undefined || (inbox?.items.length ?? 0) > 0;
}

/** What the AI model reads of a settled phrase, after the person's words, in a note the chat leaves out. */
function noteOf(
  text: string,
  { command, input, reply }: Phrase,
  blocks: readonly string[],
): string {
  const result = escapeClosingTag(blocks.join("\n"), "dipper-note");
  const call = escapeClosingTag(`${command} with ${JSON.stringify(input)}`, "dipper-note");
  return `${text}${dipperNote(`Dipper settled this message itself, without you: it ran ${call} as the person, and it worked. It told the person: ${reply} Its result:\n${result}`)}`;
}

/** Runs the phrase's command as the person. Its result's text blocks when it worked, else undefined. */
async function ranPhrase(
  runtime: Runtime,
  { email, conversation, phrase }: { email: string; conversation: Conversation; phrase: Phrase },
): Promise<{ readonly callId: string; readonly blocks: string[] } | undefined> {
  const person = await chatContext(runtime, email);
  const as = { ...person, origin: { conversation: String(conversation.id) } };
  const { command: name, input } = phrase;
  const { envelope, result } = await ranCommand(runtime, { name, input, as });
  if (!envelope.ok) {
    return undefined;
  }
  const callId = `phrase_${randomUUID()}`;
  const call = { id: callId, name: RUN_COMMAND, arguments: { command: name } };
  return { callId, blocks: textBlocks(labeled(call, result).output ?? []) };
}

/**
 * Settles the message itself when it is exactly a phrase, the conversation is idle, and the
 * command works. Returns false when it didn't, and the message is then for the AI model, as any
 * other. A message with images is never a phrase.
 */
export async function settlePhrase(
  runtime: Runtime,
  store: Store,
  {
    email,
    id,
    message,
  }: { readonly email: string; readonly id: string; readonly message: Message },
): Promise<boolean> {
  const attached = (message.images ?? []).length + (message.files ?? []).length;
  const phrase = attached > 0 ? undefined : matchPhrase(message.text);
  if (phrase === undefined) {
    return false;
  }
  const conversation = await ownConversation(store, email, id);
  if (await alreadySent(conversation, message.requestId)) {
    return true;
  }
  if (await busy(store, conversation)) {
    return false;
  }
  const ran = await ranPhrase(runtime, { email, conversation, phrase });
  if (ran === undefined) {
    return false;
  }
  const cutOff = await commitMessage(store, email, conversation, message);
  const data: SettledPhrase = {
    ...ran,
    command: phrase.command,
    reply: phrase.reply,
    ...(message.requestId === undefined ? {} : { requestId: message.requestId }),
  };
  const said: UserMessage = {
    role: "user",
    content: `${noteOf(message.text, phrase, ran.blocks)}${cutOff}`,
    timestamp: store.now().getTime(),
  };
  await conversation.submit(
    {
      type: "write",
      entry: { kind: PHRASE_ENTRY, model: [said], data },
      ...(message.requestId === undefined ? {} : { requestId: message.requestId }),
    },
    context,
  );
  return true;
}
