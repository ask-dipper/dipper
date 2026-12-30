import { Proposal } from "./content.ts";
import type { InboxStore } from "./store.ts";
import { Value } from "typebox/value";
import { parseAccess, type Access } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { personOf } from "../access/person.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { kept } from "../kept.ts";
import { connectionOf, contactsMaskedFor } from "../surface.ts";
import type { InboxItem, InboxThread, InboxRow } from "./schema.ts";

export function inboxOf(context: Context): InboxStore {
  const surface = connectionOf(context.surface);
  if ("via" in surface && (surface.via === "token" || surface.via === "render")) {
    throw new CommandError("forbidden", "An inbox needs a signed-in person.");
  }
  return kept(context.inbox, "Inbox is");
}

export async function mine(context: Context, id: string): Promise<InboxItem> {
  const item = await inboxOf(context).get(personOf(context), id);
  if (!item || (context.origin?.shared && item.source === "suggestion")) {
    throw new CommandError("not_found", "There is no such item in your inbox.");
  }
  return item;
}

export function changed(): CommandError {
  return new CommandError("conflict", "The item changed. Read it again with inbox.get.");
}

export function advance(item: InboxItem, context: Context): InboxThread {
  const { unread, done, needsAnswer, ...thread } = item;
  return { ...thread, version: thread.version + 1, updatedAt: context.now().toISOString() };
}

/** Give an agent without the pii scope usable names without unmasking people's email addresses. */
function directory(access: Access) {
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
  return { people };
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
    throw new CommandError("invalid_input", "Name a current approver by email or handle.");
  }
  return listed.email;
}

export async function addressed(context: Context, raw: unknown): Promise<Proposal> {
  if (!Value.Check(Proposal, raw)) {
    throw new CommandError("invalid_input", "Specify one approver and exact actions.");
  }
  return { ...raw, to: recipient(await workspace(context), raw.to) };
}
/** Model-side routing fields must still identify people after the ordinary contact mask. */
async function handleFor(context: Context) {
  const { people } = directory(await workspace(context));
  const handles = new Map(people.map((p) => [p.email, p.handle]));
  return (email: string) => handles.get(email) ?? email;
}
function names(item: InboxRow | InboxItem, handle: (email: string) => string) {
  return { starter: handle(item.starter) };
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
