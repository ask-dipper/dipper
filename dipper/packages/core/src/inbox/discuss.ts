import { personOf } from "../access/person.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { changed, inboxOf, mine } from "./access.ts";

/** Open without a model turn. The private chat can read the current, governed thread on demand. */
export async function discuss(context: Context, id: string): Promise<string> {
  const item = await mine(context, id);
  if (item.source !== "approval") {
    throw new CommandError("invalid_input", "Open the conversation on the alert or routine.");
  }
  const chats = context.conversations;
  if (!chats?.notice) {
    throw new CommandError("not_set_up", "Chat isn't set up here.");
  }
  const owner = personOf(context);
  const store = inboxOf(context);
  const old = await store.discussion(owner, id);
  if (old !== undefined && (await chats.get(owner, old))) {
    return old;
  }
  if (chats.offReason()) {
    throw new CommandError("not_set_up", "Chat isn't available right now.");
  }
  const created = await chats.notice(owner, {
    title: item.subject,
    thread: id,
    investigation: true,
    requestId: `inbox:${id}`,
    text: "You’re reviewing this request privately. Only you and Dipper can see this chat.",
  });
  if (await store.linkDiscussion(owner, id, old, created)) {
    return created;
  }
  // Two tabs can open a thread together. Retire only the unclaimed empty chat we just made.
  // Nobody was ever invited to it, so there is no one whose access to audit.
  await chats.remove(owner, created, async () => Promise.resolve());
  const current = await store.discussion(owner, id);
  if (current === undefined) {
    throw changed();
  }
  return current;
}
