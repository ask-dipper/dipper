// Both channels use the same PII-safe message. A failure on one never prevents the other.
import type { Conversations } from "../../chat/conversations.ts";
import { type Config, pagesUrlOf } from "../../config.ts";
import { CommandError } from "../../errors.ts";
import { readClientConfig } from "../../client-config/file.ts";
import type { SendMail } from "../../email.ts";
import { deliverNotice } from "../../inbox/deliver.ts";
import type { InboxItem } from "../../inbox/schema.ts";
import type { InboxStore } from "../../inbox/store.ts";
import { writeMessage, type WrittenMessage } from "./message.ts";
import type { AlertMessage, SentBy } from "./run.ts";

/** Why an alert that goes only by email told nobody, on a Dipper with none set up. */
const NO_EMAIL =
  "Email isn't set up for this Dipper, so nothing was sent. Choose Inbox, or ask whoever hosts Dipper to set email up.";

interface Channels {
  readonly inbox: InboxStore;
  readonly conversations: () => Promise<Pick<Conversations, "notice"> | undefined>;
  readonly mail: SendMail | undefined;
  readonly sent: (kind: AlertMessage["kind"], channel: "inbox" | "email") => void;
  readonly report: (error: unknown) => void;
}

function backlog(current: InboxItem | undefined) {
  const messages = current?.messages ?? [];
  const last = messages.findLastIndex((message) => !message.pendingNotice);
  return messages.slice(last + 1);
}

async function post(
  channels: Channels,
  { alert }: AlertMessage,
  { text }: WrittenMessage,
  { at, run: requestId }: SentBy,
): Promise<void> {
  const { id, name, owner } = alert;
  const current = await channels.inbox.get(owner, `alert-${id}`);
  let conversation = current?.conversation;
  let synced = false;
  try {
    const notice = (await channels.conversations())?.notice;
    if (notice) {
      // Replaying the same request ID in the conversation is idempotent after an outage.
      for (const missing of backlog(current)) {
        conversation = await notice(owner, {
          title: name,
          conversation,
          text: missing.text,
          requestId: missing.id,
        });
      }
      conversation = await notice(owner, { title: name, conversation, text, requestId });
      synced = true;
    }
  } catch (error) {
    // A chat outage must never cost someone their alert. The inbox holds its own copy.
    channels.report(error);
  }
  await deliverNotice(channels.inbox, {
    id,
    owner,
    source: "alert",
    subject: name,
    conversation,
    message: {
      id: requestId,
      at: at.toISOString(),
      author: "Dipper",
      text,
      ...(!synced ? { pendingNotice: true } : {}),
    },
  });
}

export function alertDelivery(
  config: Config,
  channels: Channels,
): (message: AlertMessage, by: SentBy) => Promise<void> {
  return async (message, by) => {
    const { timezone } = await readClientConfig(config.repoDir);
    const written = writeMessage(message, { timezone, pagesUrl: pagesUrlOf(config) });
    const { owner: to, channel } = message.alert;
    const deliveries: Promise<void>[] = [];
    if (channel !== "email") {
      deliveries.push(
        post(channels, message, written, by).then(() => {
          channels.sent(message.kind, "inbox");
        }),
      );
    }
    if (channel !== "inbox" && channels.mail) {
      const email = channels.mail({ to, ...written, what: "an alert's email" });
      deliveries.push(
        email.then(() => {
          channels.sent(message.kind, "email");
        }),
      );
    }
    if (!deliveries.length) {
      throw new CommandError("not_set_up", NO_EMAIL);
    }
    const results = await Promise.allSettled(deliveries);
    const failures = results.filter((result) => result.status === "rejected");
    if (failures.length === results.length) {
      throw failures[0]?.reason;
    }
    for (const failure of failures) {
      channels.report(failure.reason);
    }
  };
}
