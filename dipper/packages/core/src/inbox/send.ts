import { randomUUID } from "node:crypto";
import type { Access } from "../access/access.ts";
import { personOf } from "../access/person.ts";
import type { Commands, Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import {
  advance,
  changed,
  directory,
  inboxOf,
  maySendUnasked,
  mine,
  recipient,
  recipients,
  sendingRoutine,
  workspace,
} from "./access.ts";
import { replyTo } from "./group.ts";
import { notifyRecipient } from "./notify.ts";
import { outsideThread } from "./mentions.ts";
import { arrivalsFor } from "./triggers.ts";
import { checkAttachment } from "./attachments.ts";
import type { InboxRequest, Proposal } from "./content.ts";
import { review } from "./requests.ts";
import type { InboxItem, InboxMessage, InboxSend, InboxThread } from "./schema.ts";
import { openRunOf, withRun } from "./task.ts";

async function requestFor(
  context: Context,
  commands: Commands,
  proposal: Proposal,
  access: Access,
  participants: string[],
): Promise<InboxRequest> {
  const to = recipient(access, proposal.to);
  const person = access.people.find((p) => p.email.toLowerCase() === to);
  if (!person || !participants.includes(to)) {
    throw new CommandError(
      "invalid_input",
      "Name one person in this thread to answer the request.",
    );
  }
  return review(context, commands, { ...proposal, to }, person);
}

async function threadFor(context: Context, input: InboxSend, access: Access): Promise<InboxThread> {
  const starter = personOf(context);
  const item = input.id === undefined ? undefined : await mine(context, input.id);
  const participants = recipients(access, input.to ?? [], starter, item);
  const missing = outsideThread(input.text, directory(access), participants);
  if (missing.length) {
    throw new CommandError(
      "conflict",
      `Confirm who can see the history before adding ${missing.map((p) => p.handle).join(", ")}.`,
    );
  }
  if (item) {
    return advance(item, context);
  }
  const subject =
    input.subject?.trim() ?? (participants.length === 1 ? "Note to yourself" : "New message");
  return {
    id: randomUUID(),
    subject,
    starter,
    participants,
    source: "message",
    version: 1,
    updatedAt: context.now().toISOString(),
    messages: [],
  };
}

async function checkedSend(context: Context, input: InboxSend): Promise<void> {
  input.attachments?.forEach(checkAttachment);
  if (
    context.surface.name === "chat" &&
    context.inboxApproved !== true &&
    !(await maySendUnasked(context, input))
  ) {
    throw new CommandError("forbidden", "Ask before sending to these people.");
  }
}

async function messageFor(
  context: Context,
  input: InboxSend,
  at: string,
  request: InboxRequest | undefined,
): Promise<InboxMessage> {
  const routine = context.origin?.routine ?? (await sendingRoutine(context))?.id;
  return {
    id: randomUUID(),
    text: input.text,
    at,
    author: personOf(context),
    ...(routine !== undefined ? { routine } : {}),
    ...(input.attachments ? { attachments: input.attachments } : {}),
    ...(request ? { request } : {}),
  };
}

export async function sendMessage(
  context: Context,
  commands: Commands,
  input: InboxSend,
): Promise<InboxItem> {
  const inbox = inboxOf(context);
  await checkedSend(context, input);
  const access = await workspace(context);
  const thread = await threadFor(context, input, access);
  const author = personOf(context);
  const request =
    input.request &&
    (await requestFor(context, commands, input.request, access, thread.participants));
  const message = withRun(await messageFor(context, input, thread.updatedAt, request));
  const messages = [...thread.messages, message];
  const readBy = thread.participants.length === 1 ? undefined : author;
  const arrivals = await arrivalsFor(context.routines, thread, message);
  if (!(await inbox.save({ ...thread, messages }, readBy, arrivals))) {
    throw changed();
  }
  await openRunOf(context, commands, thread.id, message);
  const saved = await replyTo(context, commands, await mine(context, thread.id), message);
  if (request && request.to !== author) {
    return notifyRecipient(context, saved, message.id, request.to);
  }
  return saved;
}
