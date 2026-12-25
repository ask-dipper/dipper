import type { Context } from "../command.ts";
import { advance, inboxOf, mine } from "./access.ts";
import type { InboxItem } from "./schema.ts";

/** Tells someone by email that a thread of theirs waits for an answer, without what it says. */
export async function emailRequest(
  context: Pick<Context, "inboxMail" | "pagesUrl">,
  id: string,
  to: string,
): Promise<"sent" | "failed" | "unavailable"> {
  const { inboxMail, pagesUrl } = context;
  if (!inboxMail || pagesUrl === undefined || pagesUrl.length === 0) {
    return "unavailable";
  }
  try {
    const link = new URL(`/inbox/${encodeURIComponent(id)}`, pagesUrl);
    await inboxMail({
      to,
      subject: "A request needs your answer in Dipper",
      text: `Review and answer this request in Dipper.\n\n${link.href}`,
      what: "an inbox request",
    });
    return "sent";
  } catch {
    // Delivery is already committed. Never tell a caller to resend the message.
    return "failed";
  }
}

/** Send only once after the request commits. Retry only the metadata write, never the email. */
export async function notifyRecipient(
  context: Context,
  saved: InboxItem,
  message: string,
  to: string,
): Promise<InboxItem> {
  const email = await emailRequest(context, saved.id, to);
  let item = saved;
  for (let attempt = 0; attempt < 4; attempt++) {
    const messages = item.messages.map((m) => (m.id === message ? { ...m, email } : m));
    const next = { ...advance(item, context), messages, updatedAt: item.updatedAt };
    if (await inboxOf(context).save(next, { preserve: true })) {
      return { ...item, messages, version: next.version };
    }
    item = await mine(context, saved.id);
  }
  return item;
}
