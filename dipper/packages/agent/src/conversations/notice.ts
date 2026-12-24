// An alert is a stored entry, never a message from the person or a request for a model turn.
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { maskContacts, type Conversations } from "@dipper/core";
import { labeledText } from "../command-runtime/result-label.ts";
import {
  createConversation,
  findConversation,
  ownConversation,
  type Store,
} from "./conversations.ts";

export const NOTICE = "dipper.notice";

export function notices(store: Store): NonNullable<Conversations["notice"]> {
  return async (email, { conversation, title, text, requestId, investigation, thread: inbox }) => {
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
    const facts = inbox === undefined ? text : JSON.stringify({ thread: inbox, text });
    const content = labeledText("inbox.get", maskContacts(facts));
    const model = [{ role: "user" as const, content, timestamp: store.now().getTime() }];
    await thread.submit(
      {
        type: "write",
        entry: { kind: NOTICE, data: text, model },
        requestId,
      },
      BACKGROUND_CONTEXT,
    );
    return String(thread.id);
  };
}
