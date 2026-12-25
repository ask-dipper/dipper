// Tells admins, once, about work that needs someone (concept/work.md#work-that-needs-someone).
import { parseAccess } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { personKey } from "../access/person.ts";
import type { InboxStore } from "../inbox/store.ts";
import { told } from "../kernel/runs.ts";
import type { Run } from "../kernel/schema.ts";
import type { Kernel } from "../kernel/types.ts";
import { kindOf, whyOf } from "../tasks/needing.ts";

function wordsOf(run: Run): string {
  const next = run.stuck
    ? "Give them their access back and they can try again with run.retry. Or carry on as you with run.take_over, where that is allowed, or stop it with run.cancel."
    : "Check what it did, then say so with run.settle. Dipper never repeats it by itself.";
  return `${kindOf(run)} that runs as ${run.person} needs someone. ${whyOf(run)}\n\n${next}\n\nIts id is ${run.id}. run.needing lists all such work.`;
}

/** Gives an admin the notice in their own Inbox. One they already have is left as it is. */
async function tell(inbox: InboxStore, admin: string, run: Run, at: string): Promise<void> {
  const id = `work-${run.id}-${admin}`;
  await inbox.save({
    ...{ id, source: "work", subject: run.stuck ? "Work is stuck" : "Check a change" },
    ...{ starter: admin, updatedAt: at, version: 1 },
    messages: [{ id, at, author: "Dipper", text: wordsOf(run) }],
  });
}

export async function tellAdmins(k: Kernel, inbox: InboxStore, repoDir: string): Promise<void> {
  const runs = await k.store.needing({ untold: true });
  if (runs.length === 0) {
    return;
  }
  const at = k.now().toISOString();
  const { people } = parseAccess(await readAccessFile(repoDir));
  const admins = people.filter(({ admin }) => admin).map(({ email }) => personKey(email));
  if (admins.length === 0) {
    return;
  }
  for (const run of runs) {
    await Promise.all(admins.map(async (admin) => tell(inbox, admin, run, at)));
    await told(k, run.id);
  }
}
