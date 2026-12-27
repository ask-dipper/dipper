import { randomUUID } from "node:crypto";
import { personOf } from "../access/person.ts";
import type { Commands, Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { changed, inboxOf, mine, recipient, workspace } from "./access.ts";
import type { InboxItem, InboxThread } from "./schema.ts";
import { inboxAction, type InboxRequest, type Proposal } from "./content.ts";
import { notifyRecipient } from "./notify.ts";
import { explainChange } from "../ai-calls/explain.ts";
import { review } from "./requests.ts";
import { linkWork } from "../tasks/activity.ts";
import { runId } from "../kernel/runs.ts";
import { openRun, requestKernel } from "./task.ts";

async function reviewed(
  context: Context,
  commands: Commands,
  input: Proposal,
): Promise<InboxRequest> {
  const access = await workspace(context);
  const to = recipient(access, input.to);
  const person = access.people.find((p) => p.email.toLowerCase() === to);
  if (!person || to === personOf(context) || context.person.support) {
    throw new CommandError("forbidden", "Choose another eligible person to approve this work.");
  }
  if (context.surface.name === "chat" && context.inboxApproved !== true) {
    throw new CommandError("forbidden", "Confirm this request first.");
  }
  return review(context, commands, { ...input, to }, person);
}

export async function createRequest(
  context: Context,
  commands: Commands,
  input: Proposal,
): Promise<InboxItem> {
  const inbox = inboxOf(context);
  const starter = personOf(context);
  const request = await reviewed(context, commands, input);
  const summary = await explainChange(commands, context, {
    question: `Allow this request from ${starter}?`,
    effect: request.description,
    details: request.details ?? "",
  });
  const id = randomUUID();
  const at = context.now().toISOString();
  const first = request.commands[0];
  const subject = first ? inboxAction[first.command] : "Approval requested";
  const notice = {
    id,
    at,
    author: "Dipper",
    text: "Approval requested",
    request: { ...request, ...(summary === undefined ? {} : { summary }), run: runId(id) },
  };
  // Persist the reviewed proposal first. An interrupted start can resume with the same work key.
  const thread: InboxThread = {
    id,
    source: "approval",
    starter,
    subject,
    updatedAt: at,
    version: 1,
    messages: [notice],
  };
  if (!(await inbox.save(thread, starter))) {
    throw changed();
  }
  await linkWork(context, runId(id));
  // The recipient can already see the proposal. If an answer won, don't open
  // work behind it or email them a request they have already dealt with.
  const k = requestKernel(context, commands);
  const started = await inbox.save(
    { ...thread, version: thread.version + 1 },
    { preserve: true },
    async (store = k.store) => openRun({ ...k, store }, id, starter, request),
  );
  const item = await mine(context, id);
  return started ? notifyRecipient(context, item, id, request.to) : item;
}
