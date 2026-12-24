import { randomUUID } from "node:crypto";
import { personOf } from "../access/person.ts";
import type { Commands, Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { advance, changed, inboxOf, mine, recipient, workspace } from "./access.ts";
import type { InboxAdd, InboxItem } from "./schema.ts";
import { audience, expandedHistory, stamp } from "./shared-data.ts";

/** Confirm against an exact thread revision. A concurrent reply invalidates the consent. */
export async function addPeople(
  context: Context,
  commands: Commands,
  input: InboxAdd,
): Promise<InboxItem> {
  const item = await mine(context, input.id);
  if (item.version !== input.version) {
    throw changed();
  }
  if (item.source !== "message") {
    throw new CommandError("forbidden", "This conversation is private.");
  }
  const access = await workspace(context);
  const added = Array.from(new Set(input.people.map((name) => recipient(access, name)))).filter(
    (email) => !item.participants.includes(email),
  );
  if (!added.length) {
    throw new CommandError("invalid_input", "Choose someone outside this thread.");
  }
  const participants = [...item.participants, ...added];
  const people = audience(access, participants);
  const messages = await expandedHistory(context, commands, item.messages, people);
  const thread = advance(item, context);
  const author = personOf(context);
  messages.push({
    id: randomUUID(),
    author: "Dipper",
    at: thread.updatedAt,
    text: `${author} added ${added.join(", ")}. They can see the entire conversation.`,
  });
  if (stamp(audience(await workspace(context), participants)) !== stamp(people)) {
    throw changed();
  }
  if (!(await inboxOf(context).save({ ...thread, participants, messages }, author))) {
    throw changed();
  }
  return mine(context, item.id);
}
