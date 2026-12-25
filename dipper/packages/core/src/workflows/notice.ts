// What a workflow leaves in its person's Inbox: what a step asks, and why it stopped.
import { deliverNotice } from "../inbox/deliver.ts";
import type { InboxMessage } from "../inbox/schema.ts";
import { needsAnswerFrom, type InboxStore } from "../inbox/store.ts";
import { workflowThread } from "../inbox/task.ts";
import type { Told } from "./task.ts";

function messageOf({ owner, step, why, at }: Told): InboxMessage {
  const said = { id: `${step.id}:${at.toISOString()}`, at: at.toISOString(), author: "Dipper" };
  if (step.asks === null) {
    return { ...said, text: why ?? "It stopped." };
  }
  const { words: description, target } = step.asks;
  return {
    ...said,
    text: "A step waits for your yes.",
    request: { to: owner, description, target, state: "pending", run: step.id },
  };
}

/** Whether the thread already asks this, so a run that was cut off here asks it once. */
async function asksAlready(store: InboxStore, { owner, run, step }: Told): Promise<boolean> {
  const thread = await store.get(owner, workflowThread(run));
  const last = thread?.messages.findLast(({ request }) => request?.run === step.id);
  return (
    step.asks !== null &&
    last?.request?.target === step.asks.target &&
    needsAnswerFrom([last], owner)
  );
}

export async function workflowNotice(store: InboxStore, told: Told): Promise<void> {
  if (await asksAlready(store, told)) {
    return;
  }
  const { owner, title: subject, run: id } = told;
  await deliverNotice(store, {
    ...{ source: "workflow", id, subject, owner, message: messageOf(told) },
  });
}
