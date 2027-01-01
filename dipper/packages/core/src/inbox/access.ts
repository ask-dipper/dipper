import { parseAccess, type Access } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { personOf } from "../access/person.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { kept } from "../kept.ts";
import { connectionOf, contactsMaskedFor } from "../surface.ts";
import type { InboxItem, InboxRow } from "./schema.ts";
import type { InboxStore } from "./store.ts";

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

/** Model-side routing fields must still identify people after the ordinary contact mask. */
async function handleFor(context: Context) {
  const { people } = directory(parseAccess(await readAccessFile(context.repoDir)));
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
  const messages = item.messages.map(({ author, ...rest }) => ({
    ...rest,
    author: handle(author),
  }));
  return { ...item, ...names(item, handle), messages };
}
