// Ends people's part in others' shared chats when they leave, and again before their address is
// listed for someone new, which also covers a removal made by hand in Git
// (concept/chat.md#shared-chats). The access.edit that does it is what the audit keeps.
import { stat } from "node:fs/promises";
import { parse } from "yaml";
import { groupFiles } from "../access/group-files.ts";
import { personKey } from "../access/person.ts";
import { editYaml } from "../apps/edit.ts";
import type { Context } from "../command.ts";
import { CommandError, ifMissing } from "../errors.ts";
import { untilAborted } from "../in-turn.ts";
import { forgetFrom } from "../kernel/runs.ts";
import { needsWebServer } from "../kept.ts";
import { listed } from "../listed.ts";
import type { RepoChange } from "../repo/files.ts";
import { originOf } from "../routines/history.ts";
import { callerOf, openWork } from "../tasks/open.ts";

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

async function forgetConnections(context: Context, people: ReadonlySet<string>): Promise<void> {
  const { connections } = context;
  if (connections === undefined || people.size === 0) {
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

function ownerOf(text: string): string | undefined {
  try {
    const parsed: unknown = parse(text);
    if (typeof parsed === "object" && parsed !== null && "owner" in parsed) {
      return typeof parsed.owner === "string" ? parsed.owner : undefined;
    }
  } catch {
    return undefined;
  }
  return undefined;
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

async function forgetPersonState(context: Context, emails: ReadonlySet<string>): Promise<void> {
  if (emails.size === 0) {
    return;
  }
  const keys = new Set([...emails].map(personKey));
  await Promise.all([
    forgetConnections(context, keys),
    ...[...keys].map(async (person) => {
      await Promise.all([
        context.inbox?.forgetPerson(person),
        context.homeDesks?.forgetPerson(person),
        context.pulse?.forgetPerson(person),
        context.mcpChoices?.forgetPerson(person),
        context.functionApprovals?.forgetPerson(person),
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
      `Dipper couldn't make sure ${listed([...emails])} starts without the shared chats of whoever had the address before, so access.yaml didn't change. Try again shortly.`,
      { cause: error },
    );
  }
}

/** After the emails were taken off. Never throws: a removal stands, and this says what is left. */
export async function endChatsOf(
  context: Context,
  emails: ReadonlySet<string>,
): Promise<string | undefined> {
  try {
    await leaveChats(context, emails);
    await forgetPersonState(context, emails);
    return undefined;
  } catch {
    return `Dipper couldn't take ${listed([...emails])} out of the shared chats others invited them to. They can't open them while they are off access.yaml. Adding the address again through Dipper takes it out of them first, but adding it by hand in Git gives them back.`;
  }
}
