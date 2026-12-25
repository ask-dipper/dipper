import { CommandError } from "../errors.ts";
import type { InboxItem, InboxMessage, InboxThread } from "./schema.ts";
import type { InboxStore } from "./store.ts";

interface Notice {
  readonly source: "routine" | "alert" | "workflow";
  readonly id: string;
  readonly subject: string;
  readonly owner: string;
  readonly conversation?: string | null | undefined;
  readonly message: InboxMessage;
}

function noticeThread(notice: Notice, id: string, old: InboxItem | undefined): InboxThread {
  const { owner, message, source, subject } = notice;
  const conversation = notice.conversation ?? old?.conversation;
  return {
    id,
    source,
    subject,
    starter: owner,
    participants: [owner],
    updatedAt: message.at,
    version: (old?.version ?? 0) + 1,
    ...(conversation !== undefined ? { conversation } : {}),
    messages: source === "routine" ? [message] : [...(old?.messages ?? []), message],
  };
}

/** An alert, and a run of a workflow, keeps its notices together. A routine already has its history in chat. */
export async function deliverNotice(store: InboxStore, notice: Notice): Promise<void> {
  const { owner } = notice;
  const id = `${notice.source}-${notice.id}`;
  for (let attempt = 0; attempt < 3; attempt++) {
    const old = await store.get(owner, id);
    // A routine's thread holds its newest report, so one that comes late says nothing.
    if (notice.source === "routine" && (old?.messages.at(-1)?.at ?? "") > notice.message.at) {
      return;
    }
    if (await store.save(noticeThread(notice, id, old))) {
      return;
    }
  }
  throw new CommandError("conflict", "The inbox changed during delivery.");
}
