// Groups named outside the client repo: who may use a connection, who a personal skill is shared
// with, and who sees an event. They can't change in the commit that changes access.yaml, so each
// step here leaves, if the next one fails, at most a name nobody holds. Creating a group clears its
// name first, so that name never gives a later group anything (concept/access.md#renaming-and-removing-a-group).
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import type { EventRecord } from "../events/store.ts";
import { listed } from "../listed.ts";
import { regroupPersonal } from "../skills/personal.ts";
import { sharedConnections } from "./access-chats.ts";
import type { Move } from "./access-change.ts";

/** The caller, as an event's history keeps who changed it. */
const actorOf = ({ person, principalId = null }: Context) => ({
  person: principalId,
  email: person.email.toLowerCase(),
});

/** The names in place of the old one, or undefined when the list doesn't have it. */
function swapped(
  names: readonly string[],
  from: string,
  to: readonly string[],
): string[] | undefined {
  return names.includes(from)
    ? [...new Set(names.flatMap((name) => (name === from ? to : [name])))]
    : undefined;
}

/**
 * What an event only a gone group saw is left to. No group can have the name, so nobody sees the
 * event, as before. Without any group, everyone would.
 */
const formerGroup = (name: string): string => `${name} (former)`;

async function regroupEvent(
  context: Context,
  { id, slug, version, revision, reporter, body }: EventRecord,
  from: string,
  to: readonly string[],
): Promise<void> {
  if (body?.access === undefined) {
    return;
  }
  const groups = swapped(body.access.groups, from, to);
  if (groups === undefined) {
    return;
  }
  const saved = await context.events?.save({
    ...{ id, slug, version, expectedRevision: revision, reporter },
    body: { ...body, access: { groups: groups.length === 0 ? [formerGroup(from)] : groups } },
    actor: actorOf(context),
    operation: context.auditOperation?.() ?? null,
  });
  if (saved === undefined) {
    throw new CommandError("conflict", `The event ${slug} changed just now. Try again.`);
  }
}

async function regroupConnections(
  context: Context,
  from: string,
  to: readonly string[],
): Promise<void> {
  const connections = await sharedConnections(context, "Changing the groups a connection names");
  for (const { id, users } of (await connections?.list())?.connections ?? []) {
    const groups = swapped(users?.groups ?? [], from, to);
    if (users !== undefined && groups !== undefined) {
      await connections?.share(id, { people: users.people, groups });
    }
  }
}

/** Puts these names in place of the old one wherever it is kept. Doing it again changes nothing. */
async function regroup(context: Context, from: string, to: readonly string[]): Promise<void> {
  await regroupConnections(context, from, to);
  regroupPersonal(context, (groups) => swapped(groups, from, to));
  for (const event of (await context.events?.list()) ?? []) {
    await regroupEvent(context, event, from, to);
  }
}

/** Before the names are given to new groups or scopes. Throws, so none is, when one might remain. */
export async function freeNames(context: Context, names: ReadonlySet<string>): Promise<void> {
  try {
    for (const name of names) {
      await regroup(context, name, []);
    }
  } catch (error) {
    if (error instanceof CommandError && error.code === "not_set_up") {
      throw error;
    }
    throw new CommandError(
      "upstream",
      `Dipper couldn't make sure ${listed([...names])} starts without what an earlier group of that name could see, so access.yaml didn't change. Try again shortly.`,
      { cause: error },
    );
  }
}

/** Refuses to remove a name that is all an event is for, as for a skill in the client repo. */
async function checkEventsKeepOne(context: Context, name: string): Promise<void> {
  const only = ((await context.events?.list()) ?? []).filter(
    ({ body }) => body?.access?.groups.every((group) => group === name) === true,
  );
  if (only.length > 0) {
    throw new CommandError(
      "conflict",
      `Only ${name} sees the event${only.length === 1 ? "" : "s"} ${listed(only.map(({ slug }) => slug))}. Someone in ${name} has to give each another group or remove it first.`,
    );
  }
}

/**
 * Before access.yaml changes. A rename has both names for now, so its members keep what they had
 * whether or not the commit or the step after it fails: nobody holds the new name yet.
 */
export async function readyMove(context: Context, { name, to }: Move): Promise<void> {
  if (to === undefined) {
    await checkEventsKeepOne(context, name);
    return;
  }
  await freeNames(context, new Set([to]));
  try {
    await regroup(context, name, [name, to]);
  } catch (error) {
    if (error instanceof CommandError) {
      throw error;
    }
    throw new CommandError(
      "upstream",
      `Dipper couldn't rename ${name} in every connection, personal skill, and event that names it, so access.yaml didn't change. Try again shortly.`,
      { cause: error },
    );
  }
}

/** After the commit. Never throws: the change stands, and this says what is left. */
export async function finishMove(
  context: Context,
  { name, to }: Move,
): Promise<string | undefined> {
  try {
    await regroup(context, name, to === undefined ? [] : [to]);
    return undefined;
  } catch {
    return `Dipper couldn't take ${name} out of every connection, personal skill, and event that names it. Nobody is in ${name} now, so it gives nobody anything. Adding a group of that name through Dipper clears it first, but adding one by hand in Git gives it back.`;
  }
}
