// Ends people's part in others' shared chats when they leave, and takes what else they left from
// their address, and again before the address is listed for someone new, which also covers a
// removal made by hand in Git (concept/chat.md#shared-chats). The access.edit that does it is what
// the audit keeps.
import { stat } from "node:fs/promises";
import { accessLacks } from "../access/file.ts";
import { groupFiles } from "../access/group-files.ts";
import { formerKey, personKey } from "../access/person.ts";
import { ownerOf, retireOwner } from "../apps/drafts/retire.ts";
import { editYaml } from "../apps/edit.ts";
import type { Context } from "../command.ts";
import type { Connections } from "../connections/service.ts";
import { CommandError, ifMissing } from "../errors.ts";
import { untilAborted } from "../in-turn.ts";
import { forgetFrom } from "../kernel/runs.ts";
import { needsWebServer } from "../kept.ts";
import { listed } from "../listed.ts";
import type { RepoChange } from "../repo/files.ts";
import { withWriteLock } from "../repo/lock.ts";
import { originOf } from "../routines/history.ts";
import { retireLender } from "../routines/workspace.ts";
import { retirePersonal } from "../skills/personal.ts";
import { callerOf, openWork } from "../tasks/open.ts";
import { KINDS } from "./draft.ts";

/**
 * How long to wait in all. Ending someone's part waits for a turn of theirs to stop, and that turn
 * can itself be waiting for this change. The work goes on after that, and a later call for the same
 * person waits behind it, so nobody is added while an old one could still take chats from them.
 */
const WAIT_MS = 10_000;

async function leaveChats(context: Context, emails: ReadonlySet<string>): Promise<void> {
  const { chatFile, conversations } = context;
  if (emails.size === 0) {
    return;
  }
  if (conversations === undefined) {
    if (chatFile !== undefined && (await stat(chatFile).catch(ifMissing(undefined)))) {
      throw needsWebServer(
        context,
        "Ending old shared chats before adding someone",
        "Dipper's chats aren't open yet, so it can't end old shared chats before adding someone. Try again in a moment.",
      );
    }
    return;
  }
  const leaving = Promise.all([...emails].map(async (email) => conversations.leaveAll(email)));
  await untilAborted(leaving, AbortSignal.timeout(WAIT_MS));
}

async function forgetRoutines(context: Context, person: string): Promise<void> {
  const { routines, work } = context;
  if (routines === undefined) {
    return;
  }
  const owned = await routines.list({ owner: person });
  for (const routine of owned) {
    if (work !== undefined) {
      await forgetFrom(openWork(context, []), callerOf(context), originOf(routine.id));
    }
    await routines.remove(routine.id);
  }
}

/**
 * The connections whose users a change to people or groups clears, or undefined where there are
 * none. Throws where some are kept that this process can't open, since they may name someone.
 */
export async function sharedConnections(
  context: Context,
  what: string,
): Promise<Connections | undefined> {
  if (context.connections === undefined && (await context.keepsConnections?.()) === true) {
    throw needsWebServer(
      context,
      what,
      `${what} needs the server's sign-in secret, which isn't set.`,
    );
  }
  return context.connections;
}

async function forgetConnections(context: Context, people: ReadonlySet<string>): Promise<void> {
  const connections = await sharedConnections(context, "Clearing who may use a connection");
  if (connections === undefined) {
    return;
  }
  const { connections: saved } = await connections.list();
  await Promise.all(
    saved.map(async ({ id, users }) => {
      if (users === undefined || !users.people.some((email) => people.has(personKey(email)))) {
        return;
      }
      const remaining = users.people.filter((email) => !people.has(personKey(email)));
      await connections.share(id, { people: remaining, groups: users.groups });
    }),
  );
}

/** App files whose `owner` matches any of `emails`, rewritten without `owner`. */
export async function clearAppOwners(
  repoDir: string,
  emails: ReadonlySet<string>,
): Promise<RepoChange[]> {
  if (emails.size === 0) {
    return [];
  }
  const keys = new Set([...emails].map(personKey));
  const apps = (await groupFiles(repoDir)).filter(({ kind }) => kind === "app");
  const changes: RepoChange[] = [];
  for (const { file, text } of apps) {
    const owner = ownerOf(text);
    if (owner === undefined || !keys.has(personKey(owner))) {
      continue;
    }
    const next = editYaml(text, [{ key: "owner" }]);
    if (next !== text) {
      changes.push({ file, text: next });
    }
  }
  return changes;
}

/**
 * Takes what these people left from their addresses. Their work, skills, unpublished apps, and
 * drafts stay, under a name nobody signs in with (formerKey), and so does what they spent.
 * Everything else that was theirs is cleared. Doing it again changes nothing more. Callers hold the
 * client repo's write lock, which drafts change under.
 */
async function forgetPersonState(context: Context, emails: ReadonlySet<string>): Promise<void> {
  if (emails.size === 0) {
    return;
  }
  const at = context.now();
  const keys = new Set([...emails].map(personKey));
  await Promise.all([
    forgetConnections(context, keys),
    ...[...keys].map(async (person) => {
      const former = formerKey(person, at);
      retirePersonal(context, person, former);
      await Promise.all([
        context.inbox?.forgetPerson(person),
        context.homeDesks?.forgetPerson(person),
        context.pulse?.forgetPerson(person),
        context.mcpChoices?.forgetPerson(person),
        context.functionApprovals?.forgetPerson(person),
        context.fluency?.forgetPerson(person),
        context.customState?.retirePerson(person, former),
        context.ledger?.retirePerson(person, former),
        context.work?.retirePerson(person, former),
        retireOwner(context.drafts, person, former),
        ...KINDS.map(async (kind) => kind.retire(context, person, former)),
        retireLender(context, person, former),
        forgetRoutines(context, person),
      ]);
    }),
  ]);
}

/** Before the emails are listed. Throws, so nobody is added, when old shared chats might remain. */
export async function freeAddresses(context: Context, emails: ReadonlySet<string>): Promise<void> {
  try {
    await leaveChats(context, emails);
    await forgetPersonState(context, emails);
  } catch (error) {
    if (error instanceof CommandError && error.code === "not_set_up") {
      throw error;
    }
    throw new CommandError(
      "upstream",
      `Dipper couldn't make sure ${listed([...emails])} starts without what whoever had the address before left, such as shared chats, so access.yaml didn't change. Try again shortly.`,
      { cause: error },
    );
  }
}

/**
 * After the emails were taken off. Never throws: a removal stands, and this says what is left.
 * Someone listed again meanwhile is left alone, since listing them cleared what was left.
 */
export async function endChatsOf(
  context: Context,
  emails: ReadonlySet<string>,
): Promise<string | undefined> {
  if (emails.size === 0) {
    return undefined;
  }
  try {
    await leaveChats(context, emails);
    await withWriteLock(context.repoDir, async () =>
      forgetPersonState(context, new Set(await accessLacks(context.repoDir, [...emails]))),
    );
    return undefined;
  } catch {
    return `Dipper couldn't clear everything ${listed([...emails])} left, such as their part in shared chats. They can't open any of it while they are off access.yaml. Adding the address again through Dipper clears it first, but adding it by hand in Git gives it back.`;
  }
}
