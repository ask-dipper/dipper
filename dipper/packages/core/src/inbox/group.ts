import { randomUUID } from "node:crypto";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import type { Access, Person } from "../access/access.ts";
import type { Commands, Context } from "../command.ts";
import { CubeQuery } from "../cube/schema.ts";
import { todayIn } from "../dates/calendar.ts";
import { CommandError } from "../errors.ts";
import { maskContacts } from "../privacy/mask.ts";
import { strict } from "../strict.ts";
import { advance, directory, inboxOf, mine, recipient, workspace } from "./access.ts";
import { Proposal } from "./content.ts";
import { ChartPlan, directChart, groupChart } from "./group-chart.ts";
import { mentions } from "./mentions.ts";
import { notifyRecipient } from "./notify.ts";
import { eligible, review } from "./requests.ts";
import type { InboxItem, InboxMessage } from "./schema.ts";
import { audience, catalog, dataReply, stamp } from "./shared-data.ts";
import { groupPlan } from "./writer.ts";

const Change = Type.Object(
  {
    ...Proposal.properties,
    kind: Type.Literal("request"),
    to: Type.Optional(Proposal.properties.to),
  },
  strict,
);
type Change = Static<typeof Change>;
const Plan = Type.Union([
  Change,
  ChartPlan,
  Type.Object({ kind: Type.Literal("query"), query: CubeQuery }, strict),
  Type.Object(
    { kind: Type.Literal("answer"), text: Type.String({ pattern: "\\S", maxLength: 6000 }) },
    strict,
  ),
]);

interface Discussion {
  readonly context: Context;
  readonly commands: Commands;
  readonly item: InboxItem;
  readonly access: Access;
  readonly people: Person[];
}
type Reply = Pick<InboxMessage, "text" | "request" | "proof" | "query" | "attachments">;
const hidden = {
  text: "I can only share data everyone in this thread can see. Try a different question.",
};
const unavailable = { text: "I can’t answer here right now. Your message was delivered." };

function approver({ access, commands, item, people }: Discussion, change: Change) {
  const possible = people.filter((p) => eligible(commands, change.commands ?? [], p));
  if (change.to !== undefined) {
    const named = recipient(access, change.to);
    return possible.find((p) => p.email.toLowerCase() === named);
  }
  const starter = possible.find((p) => p.email.toLowerCase() === item.starter);
  return starter ?? (possible.length === 1 ? possible[0] : undefined);
}

async function propose(discussion: Discussion, change: Change): Promise<Reply> {
  const { context, commands, people } = discussion;
  const person = approver(discussion, change);
  if (!person) {
    return { text: "Name one person in this thread with permission to do that." };
  }
  const { kind, ...proposal } = change;
  const ask = { ...proposal, to: person.email.toLowerCase() };
  const request = await review(context, commands, ask, person);
  // Don't leak a private app's name or other restricted targets in the generated preview.
  for (const member of people) {
    const checked = await review({ ...context, person: member }, commands, ask, person);
    if (checked.target !== request.target) {
      return hidden;
    }
  }
  return { text: "Please review this request. Nothing has run yet.", request };
}

async function briefing({ access, context, item, people }: Discussion) {
  const handles = directory(access).people.filter((p) => item.participants.includes(p.email));
  const messages = item.messages
    .filter((m) => m.author !== "Dipper")
    .slice(-12)
    .map(({ author, text }) => ({
      from: handles.find(({ email }) => email === author)?.handle,
      text: maskContacts(text).slice(0, 4000),
    }));
  const choices = await catalog(context, people).catch((error: unknown) => {
    if (error instanceof CommandError) {
      return undefined;
    }
    throw error;
  });
  return JSON.stringify({
    participants: handles.map(({ handle }) => handle),
    subject: maskContacts(item.subject),
    messages,
    catalog: choices ? [...choices.names].slice(0, 1500) : [],
    charts: choices ? [...choices.charts.values()].slice(0, 250) : [],
    today: todayIn(context.timezone, context.now()),
    weekStart: context.weekStart,
    timezone: context.timezone,
  });
}

async function withoutModel(discussion: Discussion): Promise<Reply> {
  const { context, commands, people } = discussion;
  const chart = directChart(context, discussion.item.messages.at(-1)?.text ?? "");
  if (chart) {
    return (await groupChart(context, commands, people, chart, true)) ?? hidden;
  }
  return {
    text: "Chat is off. Your message was delivered. You can ask @Dipper again when chat is on.",
  };
}

async function compose(discussion: Discussion): Promise<Reply> {
  const { context, commands, people } = discussion;
  if (!context.inboxWriter) {
    return withoutModel(discussion);
  }
  const raw = await groupPlan(context, await briefing(discussion));
  if (raw === undefined) {
    return unavailable;
  }
  const plan: unknown = JSON.parse(
    raw
      .trim()
      .replace(/^\x60{3}(?:json)?\s*/i, "")
      .replace(/\s*\x60{3}$/, ""),
  );
  if (!Value.Check(Plan, plan)) {
    return unavailable;
  }
  if (plan.kind === "chart") {
    return (await groupChart(context, commands, people, plan)) ?? hidden;
  }
  if (plan.kind === "request") {
    return propose(discussion, plan);
  }
  if (plan.kind === "answer") {
    return { text: maskContacts(plan.text) };
  }
  const text = await dataReply(context, commands, people, plan.query);
  return text !== undefined ? { text, query: plan.query, proof: stamp(people) } : hidden;
}

/** Publish only to the exact revision and audience that the answer was prepared for. */
export async function replyTo(
  context: Context,
  commands: Commands,
  item: InboxItem,
  message: InboxMessage,
): Promise<InboxItem> {
  if (
    message.routine !== undefined ||
    item.messages.at(-1)?.id !== message.id ||
    context.surface.name === "chat" ||
    !mentions(message.text).includes("@dipper")
  ) {
    return item;
  }
  const access = await workspace(context);
  const people = audience(access, item.participants);
  const reply = await compose({ context, commands, item, people, access }).catch(
    (error: unknown) => (error instanceof CommandError ? hidden : unavailable),
  );
  const thread = advance(item, context);
  const current = audience(await workspace(context), item.participants);
  if (stamp(current) !== stamp(people)) {
    return mine(context, item.id);
  }
  const posted = { ...reply, id: randomUUID(), author: "Dipper", at: thread.updatedAt };
  const saved = await inboxOf(context).save({ ...thread, messages: [...thread.messages, posted] });
  if (saved && "request" in reply) {
    return notifyRecipient(context, await mine(context, item.id), posted.id, reply.request.to);
  }
  return mine(context, item.id);
}
