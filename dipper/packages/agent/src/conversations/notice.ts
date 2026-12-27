// An alert is a stored entry, never a message from the person or a request for a model turn.
import Type from "typebox";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Conversation } from "@earendil-works/pi-durable";
import { maskContacts, type Conversations } from "@dipper/core";
import { labeledText } from "../content/result-label.ts";
import {
  createConversation,
  findConversation,
  ownConversation,
  type Store,
} from "./conversations.ts";

export const NOTICE = "dipper.notice";
export const ThreadNotice = Type.Object({
  text: Type.String(),
  inbox: Type.String(),
  message: Type.Optional(Type.String()),
});

/** Adds Dipper's own line to the chat, which the AI model isn't sent. */
export async function noteLine(conversation: Conversation, text: string): Promise<void> {
  await conversation.submit(
    { type: "write", entry: { kind: NOTICE, data: text } },
    BACKGROUND_CONTEXT,
  );
}

export function notices(store: Store): NonNullable<Conversations["notice"]> {
  return async (
    email,
    { conversation, title, text, requestId, investigation, thread: inbox, message },
  ) => {
    const old =
      conversation === undefined || investigation
        ? undefined
        : await findConversation(store, email, conversation);
    const thread =
      old ??
      (await ownConversation(
        store,
        email,
        (
          await createConversation(
            store,
            email,
            investigation ? { title, approval: "manual", investigation } : { title },
          )
        ).id,
      ));
    const facts = inbox === undefined ? text : JSON.stringify({ thread: inbox, message, text });
    const content = labeledText("inbox.get", maskContacts(facts));
    const model = [{ role: "user" as const, content, timestamp: store.now().getTime() }];
    const data =
      inbox === undefined ? text : { text, inbox, ...(message !== undefined ? { message } : {}) };
    await thread.submit(
      {
        type: "write",
        entry: { kind: NOTICE, data, model },
        requestId,
      },
      BACKGROUND_CONTEXT,
    );
    return String(thread.id);
  };
}
