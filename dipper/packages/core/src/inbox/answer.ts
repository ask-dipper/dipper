import { findPerson } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { personOf } from "../access/person.ts";
import type { Commands, Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { fieldsOf } from "../json.ts";
import { advance, changed, inboxOf, mine } from "./access.ts";
import type { InboxAnswer, InboxCall, InboxRequest } from "./content.ts";
import type { InboxItem } from "./schema.ts";
import { review } from "./requests.ts";

function openRequest(item: InboxItem, input: InboxAnswer, person: string): InboxRequest {
  if (item.version !== input.version) {
    throw changed();
  }
  const request = item.messages.find((m) => m.id === input.message)?.request;
  if (!request || request.to !== person) {
    throw new CommandError("forbidden", "Only the person named on this request can answer.");
  }
  if (request.state !== "pending" && request.state !== "changed") {
    throw new CommandError("conflict", "This request already has an answer.");
  }
  return request;
}

function replace(context: Context, item: InboxItem, id: string, request: InboxRequest) {
  const thread = advance(item, context);
  return { ...thread, messages: thread.messages.map((m) => (m.id === id ? { ...m, request } : m)) };
}

type Outcome = Pick<InboxRequest, "state" | "result" | "investigationConversation">;

const uncertain: Outcome = {
  state: "uncertain",
  result:
    "Approved. It may have run. Check the result before taking further action. Dipper won’t retry.",
};

/** Only share the receipt. A command result can contain the approver's private information. */
function receipt(
  command: InboxCall["command"],
  result: unknown,
): { text: string; stopped?: boolean } {
  if (command === "pin.add") {
    return { text: "Pinned to Home." };
  }
  if (command === "pin.remove") {
    return { text: "Unpinned from Home." };
  }
  if (command === "load.schedule") {
    return { text: "Schedule updated." };
  }
  const job = command === "load.history.start" ? "History load" : "Load";
  const fields = fieldsOf(result);
  const run = fieldsOf(fields.get("run") ?? fields.get("historyLoad"));
  const id = run.get("id");
  if (typeof id === "string") {
    // A successful start call can already report an unsuccessful run.
    const status = String(run.get("status"));
    return {
      text: `${job} · ${id} · ${status}`,
      stopped: ["failed", "canceled", "canceling"].includes(status),
    };
  }
  if (command === "load.history.start" && fields.get("runs") === 0) {
    return { text: "All requested days were already loaded. Nothing started." };
  }
  return { text: `${job} requested.` };
}

async function investigate(
  context: Context,
  { id, message }: InboxAnswer,
  text: string,
): Promise<Outcome> {
  const chats = context.conversations;
  if (!chats?.notice || chats.offReason()) {
    return { state: "failed", result: "Approved, but chat is unavailable." };
  }
  const owner = personOf(context);
  const conversation = await chats.notice(owner, {
    title: "Inbox investigation",
    requestId: message,
    thread: id,
    message,
    investigation: true,
    text,
  });
  await chats.send(owner, conversation, {
    text: "Please look into this request using the original thread. Ask me before changing anything or sharing your findings.",
  });
  return {
    state: "succeeded",
    result: "Started a private chat with Dipper.",
    investigationConversation: conversation,
  };
}

async function execute(
  context: Context,
  commands: Commands,
  input: InboxAnswer,
  request: InboxRequest,
): Promise<Outcome> {
  const completed: string[] = [];
  try {
    if (request.investigation !== undefined) {
      return await investigate(context, input, request.investigation);
    }
    const targets = request.target.split(".");
    for (const [index, call] of (request.commands ?? []).entries()) {
      const person = findPerson(await readAccessFile(context.repoDir), personOf(context));
      const fresh = { ...context, person };
      const live = await review(fresh, commands, { to: request.to, commands: [call] }, person);
      if (targets[index] !== live.target) {
        const reason = `The target for ${call.command} changed. This and later commands did not run. Send a new request for the remaining work.`;
        return { state: "failed", result: [...completed, reason].join("\n") };
      }
      const result = await commands.run(call.command, call.input, fresh);
      if (!result.ok) {
        const reason = `Approved, but ${call.command} failed (${result.error.code}). No later commands ran.`;
        return { state: "failed", result: [...completed, reason].join("\n") };
      }
      const step = receipt(call.command, result.result);
      completed.push(step.text);
      if (step.stopped === true) {
        return { state: "failed", result: [...completed, "No later commands ran."].join("\n") };
      }
    }
    return { state: "succeeded", result: completed.join("\n") };
  } catch (error) {
    if (error instanceof CommandError) {
      return {
        state: "failed",
        result: [
          ...completed,
          `Approved, but Dipper couldn’t finish (${error.code}). No later commands ran.`,
        ].join("\n"),
      };
    }
    return { ...uncertain, result: [...completed, uncertain.result].join("\n") };
  }
}

async function finish(context: Context, input: InboxAnswer, outcome: Outcome): Promise<InboxItem> {
  const store = inboxOf(context);
  for (let attempt = 0; attempt < 4; attempt++) {
    const current = await mine(context, input.id);
    const request = current.messages.find((message) => message.id === input.message)?.request;
    if (request?.state !== "uncertain") {
      return current;
    }
    const next = replace(context, current, input.message, { ...request, ...outcome });
    if (await store.save(next, { preserve: personOf(context) })) {
      return mine(context, input.id);
    }
  }
  throw changed();
}

export async function answerRequest(
  context: Context,
  commands: Commands,
  input: InboxAnswer,
): Promise<InboxItem> {
  const owner = personOf(context);
  const item = await mine(context, input.id);
  const request = openRequest(item, input, owner);
  const person = findPerson(await readAccessFile(context.repoDir), owner);
  const answeredAt = context.now().toISOString();
  const save = async (next: InboxRequest) => {
    if (!(await inboxOf(context).save(replace(context, item, input.message, next), owner))) {
      throw changed();
    }
  };
  if (input.decision === "accept") {
    if (request.investigation === undefined || request.commands !== undefined) {
      throw new CommandError(
        "invalid_input",
        "Only questions can be taken on personally. Review the commands before allowing them.",
      );
    }
    await save({ ...request, state: "accepted", answeredAt });
    return mine(context, input.id);
  }
  if (input.decision === "decline") {
    const { result, ...proposal } = request;
    await save({ ...proposal, state: "declined", answeredAt });
    return mine(context, input.id);
  }
  const live = await review({ ...context, person }, commands, request, person);
  if (request.target !== live.target) {
    await save({
      ...live,
      state: "changed",
      result: "The target changed. Review it again before allowing.",
    });
    return mine(context, input.id);
  }
  // This comparison and transition commit *before* any command runs. An interrupted
  // process leaves a terminal receipt, so a second answer can never take over its work.
  await save({ ...request, ...uncertain, answeredAt });
  const outcome = await execute(context, commands, input, request);
  return finish(context, input, outcome);
}
