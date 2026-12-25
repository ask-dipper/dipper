import { createHash } from "node:crypto";
import { Value } from "typebox/value";
import { columnLabel, formatCell } from "@dipper/contracts";
import type { Access, Person } from "../access/access.ts";
import type { Commands, Context } from "../command.ts";
import { membersOf } from "../cube/client.ts";
import { cubeForRequest, visibleMeta } from "../cube/request.ts";
import { QueryResult, type CubeQuery } from "../cube/schema.ts";
import { CommandError } from "../errors.ts";
import { canonical } from "../json.ts";
import { metricDescriptions } from "../model/metric-list.ts";
import { maskContacts } from "../privacy/mask.ts";
import { availableChat, needsAnswerFrom } from "./store.ts";
import { asItStands } from "./progress.ts";
import { canReadTargets } from "./requests.ts";
import { personOf } from "../access/person.ts";
import { addressedToModel, workspace } from "./access.ts";
import { commonViewer, sharedRead } from "./audience.ts";
import type { InboxItem, InboxMessage } from "./schema.ts";

/** A support account counts only on its own, in its notes: nobody shares a thread with one. */
export function audience(access: Access, participants: readonly string[]): Person[] {
  return participants.map((email) => {
    const person = access.people.find((p) => p.email.toLowerCase() === email);
    if (!person || (person.support && participants.length > 1)) {
      throw new CommandError(
        "forbidden",
        "A participant no longer has access. Start a new thread.",
      );
    }
    return person;
  });
}

/** A proof is valid for one set of effective access policies, never simply for a thread ID. */
export function stamp(people: readonly Person[]): string {
  const keys = people.map(({ email, groups, scopes }) => ({
    email,
    groups: groups.toSorted(),
    scopes: scopes?.toSorted(),
  }));
  return createHash("sha256").update(canonical(keys)).digest("hex");
}

async function permittedQueries(context: Context, item: InboxItem, access: Access) {
  if (!item.messages.some((message) => message.proof !== undefined)) {
    return undefined;
  }
  // A Cube policy can change independently of access.yaml. Always check current membership
  // and the live catalog before showing a stored answer, even inside the same request.
  try {
    const people = audience(access, item.participants);
    const visible = await catalog({ ...context, cube: cubeForRequest(context.cube) }, people);
    return { key: stamp(people), ...visible };
  } catch {
    return undefined;
  }
}

function unavailable(message: InboxMessage): InboxMessage {
  const { author, id, at } = message;
  return {
    author,
    id,
    at,
    text: "Access changed. Ask @Dipper again with the current participants.",
  };
}

function stillVisible(stored: InboxMessage, allowed: Awaited<ReturnType<typeof permittedQueries>>) {
  if (!allowed || allowed.key !== stored.proof || !stored.query) {
    return false;
  }
  if (membersOf(stored.query).some((name) => !allowed.names.has(name))) {
    return false;
  }
  const attachment = stored.attachments?.[0];
  if (attachment?.kind !== "chart") {
    return true;
  }
  const current = allowed.charts.get(attachment.measure);
  return current?.date === attachment.date && current.title === attachment.title;
}

async function visibleMessage(
  context: Context,
  stored: InboxMessage,
  allowed: Awaited<ReturnType<typeof permittedQueries>>,
): Promise<InboxMessage> {
  const { proof, query, request: asked, ...message } = stored;
  if (proof !== undefined && !stillVisible(stored, allowed)) {
    return unavailable(message);
  }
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
      request: { to, state, target: "", description: "This target is no longer available to you." },
    };
  }
  const { investigationConversation, ...shared } = request;
  return { ...message, request: owner ? request : shared };
}

export async function publicItem(context: Context, item: InboxItem): Promise<InboxItem> {
  return addressedToModel(context, await rendered(context, item));
}

async function rendered(context: Context, item: InboxItem): Promise<InboxItem> {
  if (item.source === "alert") {
    return availableChat(item);
  }
  if (!item.messages.some((m) => m.proof !== undefined || m.request !== undefined)) {
    return item;
  }
  const access = await workspace(context);
  const proof = await permittedQueries(context, item, access);
  const person = audience(access, [personOf(context)])[0];
  if (!person) {
    throw new CommandError("forbidden", "You no longer have access.");
  }
  const messages = await Promise.all(
    item.messages.map(async (stored) => visibleMessage({ ...context, person }, stored, proof)),
  );
  return { ...item, messages, needsAnswer: needsAnswerFrom(messages, personOf(context)) };
}

interface ChartMetric {
  readonly name: string;
  readonly date: string;
  readonly title: string;
  readonly aliases: string[];
}
interface Catalog {
  readonly names: Set<string>;
  readonly charts: Map<string, ChartMetric>;
}

async function catalogFor(context: Context, person: Person): Promise<Catalog> {
  const meta = await visibleMeta({ ...context, person });
  const names = new Set(
    meta.cubes.flatMap(({ measures, dimensions, segments }) =>
      [...measures, ...dimensions, ...(segments ?? [])].map(({ name }) => name),
    ),
  );
  const charts = new Map<string, ChartMetric>();
  for (const { name, title, aliases, date, unlisted } of metricDescriptions(meta)) {
    if (unlisted !== true && date !== undefined) {
      charts.set(name, {
        name,
        date,
        title: maskContacts(title).slice(0, 160),
        aliases: aliases.map((alias) => maskContacts(alias)),
      });
    }
  }
  return { names, charts };
}

/** Names and chart descriptions must be visible independently to everyone. */
export async function catalog(context: Context, people: Person[]): Promise<Catalog> {
  const common = await catalogFor(context, commonViewer(people));
  for (const person of people) {
    const visible = await catalogFor(context, person);
    for (const name of common.names) {
      if (!visible.names.has(name)) {
        common.names.delete(name);
      }
    }
    for (const [name, metric] of common.charts) {
      if (!Value.Equal(metric, visible.charts.get(name))) {
        common.charts.delete(name);
      }
    }
  }
  return common;
}

function display({ columns, rows, truncated }: QueryResult): string {
  if (rows.length === 0) {
    return "No matching rows.";
  }
  const useShort = new Set(columns.map(columnLabel)).size === columns.length;
  const fields = columns.map((column) => ({
    title: useShort ? columnLabel(column) : column.title,
    column,
  }));
  const lines = rows.map((row) =>
    fields
      .map(({ title, column }) => `${title}: ${formatCell(row[column.name], column)}`)
      .join(" · "),
  );
  if (truncated || rows.length === 25) {
    lines.push("Showing up to 25 rows.");
  }
  return maskContacts(lines.join("\n")).slice(0, 12000);
}

/** No ungoverned reads, SQL or independent model claims about the answer. */
export async function dataReply(
  context: Context,
  commands: Commands,
  people: Person[],
  query: CubeQuery,
  chart = false,
): Promise<string | undefined> {
  const visible = await catalog(context, people);
  if (
    (query.measures?.length ?? 0) === 0 ||
    membersOf(query).some((name) => !visible.names.has(name))
  ) {
    return undefined;
  }
  const input = chart ? query : { ...query, limit: Math.min(query.limit ?? 25, 25) };
  const result = await sharedRead(people, async (person) => {
    const reply = await commands.run("query.run", input, {
      ...context,
      person,
      surface: { name: "chat" },
    });
    return reply.ok && Value.Check(QueryResult, reply.result) ? reply.result : undefined;
  });
  return result && (chart ? chartTitle(result, query, visible) : display(result));
}

// Check the complete series, but keep only the common catalog’s label and definition.
function chartTitle(result: QueryResult, query: CubeQuery, visible: Catalog) {
  const name = query.measures?.[0];
  const metric = name === undefined ? undefined : visible.charts.get(name);
  if (!metric || metric.date !== query.timeDimensions?.[0]?.dimension || result.truncated) {
    return undefined;
  }
  return result.columns.some((column) => column.name === name) ? metric.title : undefined;
}

/** A newly added person will see all history. Re-run every governed answer before granting access. */
export async function expandedHistory(
  context: Context,
  commands: Commands,
  messages: InboxMessage[],
  people: Person[],
): Promise<InboxMessage[]> {
  const verified: InboxMessage[] = [];
  for (const message of messages) {
    if (message.request) {
      for (const person of people) {
        if (!(await canReadTargets({ ...context, person }, message.request))) {
          throw new CommandError(
            "forbidden",
            "Someone can’t open an earlier request. Start a new thread instead.",
          );
        }
      }
    }
    if (message.proof === undefined) {
      verified.push(message);
      continue;
    }
    if (
      !message.query ||
      (await dataReply(
        context,
        commands,
        people,
        message.query,
        message.attachments?.[0]?.kind === "chart",
      )) !== message.text
    ) {
      throw new CommandError(
        "forbidden",
        "Dipper can’t verify an earlier answer for everyone. Start a new thread instead.",
      );
    }
    verified.push({ ...message, proof: stamp(people) });
  }
  return verified;
}
