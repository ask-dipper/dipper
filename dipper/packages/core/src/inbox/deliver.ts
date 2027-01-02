import { CommandError } from "../errors.ts";
import type { InboxItem, InboxMessage, InboxThread } from "./schema.ts";
import type { InboxStore } from "./store.ts";

interface Notice {
  readonly source: "routine" | "alert" | "chat" | "comment";
  readonly id: string;
  readonly subject: string;
  readonly owner: string;
  readonly conversation?: string | null | undefined;
  readonly message: InboxMessage;
}

function noticeThread(
  notice: Notice,
  id: string,
  old: InboxItem | undefined,
  messages: InboxMessage[],
): InboxThread {
  const { owner, message, source, subject } = notice;
  const conversation = notice.conversation ?? old?.conversation;
  return {
    id,
    source,
    subject,
    starter: owner,

    updatedAt: message.at,
    version: (old?.version ?? 0) + 1,
    ...(conversation !== undefined ? { conversation } : {}),
    messages,
  };
}

/**
 * An alert's messages with this one. One that is sent again, as its run is done again after a failed
 * save, takes the place of the first. Undefined when it would change nothing the person sees.
 */
function withMessage(old: InboxItem | undefined, message: InboxMessage) {
  const messages = old?.messages ?? [];
  const before = messages.find(({ id }) => id === message.id);
  if (before === undefined) {
    return [...messages, message];
  }
  const nowInChat = before.pendingNotice === true && message.pendingNotice !== true;
  return nowInChat ? messages.map((each) => (each.id === message.id ? message : each)) : undefined;
}

/** An alert keeps its notices together. A routine already has its history in chat. */
export async function deliverNotice(store: InboxStore, notice: Notice): Promise<void> {
  const { owner } = notice;
  const id = `${notice.source}-${notice.id}`;
  for (let attempt = 0; attempt < 3; attempt++) {
    const old = await store.get(owner, id);
    // A routine's thread holds its newest report, so one that comes late says nothing.
    if (notice.source === "routine" && (old?.messages.at(-1)?.at ?? "") > notice.message.at) {
      return;
    }
    const messages =
      notice.source === "alert" ? withMessage(old, notice.message) : [notice.message];
    if (messages === undefined || (await store.save(noticeThread(notice, id, old, messages)))) {
      return;
    }
  }
  throw new CommandError("conflict", "The inbox changed during delivery.");
}
