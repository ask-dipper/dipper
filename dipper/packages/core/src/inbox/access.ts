import type { InboxStore } from "./store.ts";
import { randomUUID } from "node:crypto";
import { Value } from "typebox/value";
import { parseAccess, type Access, type Person } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { personOf } from "../access/person.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { kept } from "../kept.ts";
import { connectionOf, contactsMaskedFor } from "../surface.ts";
import type { InboxGrant, InboxPeople, InboxPermission } from "./content.ts";
import { InboxSend, type InboxItem, type InboxThread, type InboxRow } from "./schema.ts";
import type { InboxRoutine, InboxRoutines } from "./triggers.ts";

export function inboxOf(context: Context): InboxStore {
  const surface = connectionOf(context.surface);
  if ("via" in surface && (surface.via === "token" || surface.via === "render")) {
    throw new CommandError("forbidden", "An inbox needs a signed-in person.");
  }
  return kept(context.inbox, "Messages are");
}

export async function mine(context: Context, id: string): Promise<InboxItem> {
  const item = await inboxOf(context).get(personOf(context), id);
  if (!item) {
    throw new CommandError("not_found", "There is no such thread in your inbox.");
  }
  return item;
}

export function changed(): CommandError {
  return new CommandError("conflict", "The thread changed. Read it again with inbox.get.");
}

export function advance(item: InboxItem, context: Context): InboxThread {
  const { unread, done, needsAnswer, ...thread } = item;
  return { ...thread, version: thread.version + 1, updatedAt: context.now().toISOString() };
}

/** Give an agent without the pii scope usable names without unmasking people's email addresses. */
export function directory(access: Access): InboxPeople {
  const used = new Set(["@dipper"]);
  const people = access.people
    .filter((person) => !person.support)
    .map((person) => {
      const email = person.email.toLowerCase();
      const base = `@${email.split("@")[0]?.replaceAll(/[^a-z0-9_-]/g, "-") ?? "person"}`;
      let handle = base;
      for (let i = 2; used.has(handle); i++) {
        handle = `${base}-${String(i)}`;
      }
      used.add(handle);
      return { email, handle };
    });
  return { people, groups: access.groups.map(({ name }) => name) };
}

export async function workspace(context: Context): Promise<Access> {
  return parseAccess(await readAccessFile(context.repoDir));
}

export function recipient(access: Access, name: string): string {
  const key = name.trim().toLowerCase();
  const listed = directory(access).people.find(
    ({ email, handle }) => email === key || handle === key,
  );
  if (!listed) {
    throw new CommandError("invalid_input", "Choose a current coworker from inbox.people.");
  }
  return listed.email;
}

/** Whom a message names. A support account has no address to reply to, so it can name nobody. */
function named(access: Access, to: readonly string[], sender: string): string[] {
  const people = to.map((name) => recipient(access, name));
  if (
    people.length > 0 &&
    access.people.some((p) => p.support && p.email.toLowerCase() === sender)
  ) {
    throw new CommandError(
      "forbidden",
      "A support account can only write notes to itself. Coworkers couldn't reply.",
    );
  }
  return people;
}

/** A reply must name exactly the audience the sender saw, including for a stored chat approval. */
export function recipients(
  access: Access,
  to: readonly string[],
  self: string,
  thread?: InboxItem,
): string[] {
  const people = Array.from(new Set([self, ...named(access, to, self)]));
  if (!thread) {
    return people;
  }
  if (thread.source !== "message") {
    throw new CommandError(
      "invalid_input",
      "Reply to this private conversation with conversation.send.",
    );
  }
  if (
    people.length !== thread.participants.length ||
    people.some((email) => !thread.participants.includes(email))
  ) {
    throw new CommandError(
      "conflict",
      "Name everyone else in this thread. Read it again with inbox.get.",
    );
  }
  return thread.participants;
}

function groupGrant(access: Access, group: string, self: string): string[] {
  const people = access.people
    .filter((p) => !p.support && p.groups.includes(group))
    .map((p) => p.email.toLowerCase())
    .filter((email) => email !== self);
  if (people.length === 0) {
    throw new CommandError("invalid_input", "Choose a group with coworkers in it.");
  }
  return people;
}

async function checkRoutine(
  routines: InboxRoutines | undefined,
  routine: string | undefined,
  owner: string,
) {
  if (routine !== undefined) {
    const chosen = await routines?.get(routine);
    if (chosen?.owner !== owner || chosen.kind !== "recurring") {
      throw new CommandError("not_found", "Choose one of your recurring routines.");
    }
  }
}

export async function givePermission(
  context: Context,
  input: InboxGrant,
): Promise<InboxPermission> {
  const store = inboxOf(context);
  const owner = personOf(context);
  const { routine, group } = input;
  await checkRoutine(context.routines, routine, owner);
  if ((group === undefined) === (input.people === undefined)) {
    throw new CommandError("invalid_input", "Choose people or a group.");
  }
  const access = await workspace(context);
  const people =
    group === undefined
      ? (input.people ?? []).map((name) => recipient(access, name))
      : groupGrant(access, group, owner);
  const permission = {
    id: randomUUID(),
    people,
    ...(routine !== undefined ? { routine } : {}),
    ...(group !== undefined ? { group } : {}),
  };
  await store.grant(owner, permission);
  return permission;
}

function covers(grant: InboxPermission, person: Person, scope: string | undefined): boolean {
  return (
    grant.routine === scope &&
    grant.people.includes(person.email.toLowerCase()) &&
    (grant.group === undefined || person.groups.includes(grant.group))
  );
}

export async function sendingRoutine(context: Context): Promise<InboxRoutine | undefined> {
  const conversation = context.origin?.conversation;
  const routines: InboxRoutines | undefined = context.routines;
  if (conversation === undefined || !routines) {
    return undefined;
  }
  const matches = await routines.list({ conversation, owner: personOf(context) });
  if (context.origin?.routine !== undefined) {
    return matches.find((r) => r.id === context.origin?.routine);
  }
  return (
    matches.find(({ kind }) => kind === "recurring") ??
    matches.find((routine) => routine.state === "active")
  );
}

/** Called by the approval hook and again at execution. An expired permission never authorizes a send. */
export async function maySendUnasked(context: Context, raw: unknown): Promise<boolean> {
  if (context.origin?.fromMessage === true || !Value.Check(InboxSend, raw)) {
    return false;
  }
  const owner = personOf(context);
  const access = await workspace(context);
  const thread = raw.id === undefined ? undefined : await mine(context, raw.id);
  const people = recipients(access, raw.to ?? [], owner, thread).filter((email) => email !== owner);
  const routine = await sendingRoutine(context);
  if (context.origin?.routine !== undefined && !routine) {
    return false;
  }
  const grants = await inboxOf(context).permissions(owner);
  return people.every((email) => {
    const person = access.people.find((p) => p.email.toLowerCase() === email);
    return person !== undefined && grants.some((grant) => covers(grant, person, routine?.id));
  });
}

/** Bind handles to the actual addresses before the human reviews the message. */
export async function addressed(context: Context, raw: unknown): Promise<InboxSend> {
  if (!Value.Check(InboxSend, raw)) {
    throw new CommandError("invalid_input", "Check the message with command.describe.");
  }
  const access = await workspace(context);
  const to = named(access, raw.to ?? [], personOf(context));
  const request = raw.request && { ...raw.request, to: recipient(access, raw.request.to) };
  return { ...raw, to, ...(request ? { request } : {}) };
}

/** Model-side routing fields must still identify people after the ordinary contact mask. */
async function handleFor(context: Context) {
  const { people } = directory(await workspace(context));
  const handles = new Map(people.map((p) => [p.email, p.handle]));
  return (email: string) => handles.get(email) ?? email;
}
function names(item: InboxRow | InboxItem, handle: (email: string) => string) {
  return { starter: handle(item.starter), participants: item.participants.map(handle) };
}
export async function listedFor(context: Context, items: InboxRow[]): Promise<InboxRow[]> {
  if (!contactsMaskedFor(context) || items.length === 0) {
    return items;
  }
  const handle = await handleFor(context);
  return items.map((item) => ({ ...item, ...names(item, handle) }));
}
export async function addressedToModel(context: Context, item: InboxItem): Promise<InboxItem> {
  if (!contactsMaskedFor(context)) {
    return item;
  }
  const handle = await handleFor(context);
  const messages = item.messages.map(({ author, request, ...rest }) => ({
    ...rest,
    author: handle(author),
    ...(request ? { request: { ...request, to: handle(request.to) } } : {}),
  }));
  return { ...item, ...names(item, handle), messages };
}
