import { randomUUID } from "node:crypto";
import { personOf } from "../access/person.ts";
import type { Commands, Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { changed, inboxOf, mine, recipient, workspace } from "./access.ts";
import type { InboxItem } from "./schema.ts";
import { inboxAction, type Proposal } from "./content.ts";
import { notifyRecipient } from "./notify.ts";
import { explainChange } from "../ai-calls/explain.ts";
import { review } from "./requests.ts";
import { linkWork } from "../tasks/activity.ts";
import { runId } from "../kernel/runs.ts";
import { openRun, requestKernel } from "./task.ts";

export async function createRequest(
  context: Context,
  commands: Commands,
  input: Proposal,
): Promise<InboxItem> {
  const inbox = inboxOf(context);
  const starter = personOf(context);
  const access = await workspace(context);
  const to = recipient(access, input.to);
  const person = access.people.find((p) => p.email.toLowerCase() === to);
  if (!person || to === starter || context.person.support) {
    throw new CommandError("forbidden", "Choose another eligible person to approve this work.");
  }
  if (context.surface.name === "chat" && context.inboxApproved !== true) {
    throw new CommandError("forbidden", "Confirm this request first.");
  }
  const request = await review(context, commands, { ...input, to }, person);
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
  if (
    !(await inbox.save(
      {
        id,
        source: "approval",
        starter,
        subject,
        updatedAt: at,
        version: 1,
        messages: [notice],
      },
      starter,
    ))
  ) {
    throw changed();
  }
  await linkWork(context, runId(id));
  await openRun(requestKernel(context, commands), id, starter, request);
  return notifyRecipient(context, await mine(context, id), id, to);
}
