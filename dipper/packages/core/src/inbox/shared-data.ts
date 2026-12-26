import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { availableChat, needsAnswerFrom } from "./store.ts";
import { asItStands } from "./progress.ts";
import { withWork } from "./notice.ts";
import { canReadTargets } from "./requests.ts";
import { personOf } from "../access/person.ts";
import { addressedToModel, workspace } from "./access.ts";
import type { InboxItem, InboxMessage } from "./schema.ts";

async function visibleMessage(context: Context, stored: InboxMessage): Promise<InboxMessage> {
  const { request: asked, ...message } = stored;
  if (!asked) {
    return message;
  }
  const request = await asItStands(context.work, asked);
  const owner = personOf(context) === request.to;
  if (!(await canReadTargets(context, request))) {
    if (!owner) {
      return { ...message, text: "You don’t have access to this request." };
    }
    const { to, state } = request;
    return {
      ...message,
      request: {
        to,
        state,
        commands: [],
        target: "",
        description: "This target is no longer available to you.",
      },
    };
  }

  return { ...message, request };
}
export async function publicItem(context: Context, item: InboxItem): Promise<InboxItem> {
  return addressedToModel(context, await rendered(context, item));
}

async function rendered(context: Context, item: InboxItem): Promise<InboxItem> {
  if (item.source === "alert") {
    return availableChat(item);
  }
  if (item.source === "work") {
    return withWork(context.work, item);
  }
  if (!item.messages.some((m) => m.request !== undefined)) {
    return item;
  }
  const access = await workspace(context);
  const person = access.people.find((p) => p.email.toLowerCase() === personOf(context));
  if (!person) {
    throw new CommandError("forbidden", "You no longer have access.");
  }
  const messages = await Promise.all(
    item.messages.map(async (stored) => visibleMessage({ ...context, person }, stored)),
  );
  return { ...item, messages, needsAnswer: needsAnswerFrom(messages, personOf(context)) };
}
