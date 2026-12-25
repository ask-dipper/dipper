// Dipper's own work that needs someone (concept/work.md#work-that-needs-someone): it is stuck, or
// nobody knows whether its change happened. Admins see everyone's, and nobody's own words.
import { personOf } from "../access/person.ts";
import type { CallContext } from "../calls/caller.ts";
import type { Run } from "../kernel/schema.ts";
import { kept } from "../kept.ts";
import type { WorkPlace } from "./open.ts";
import type { WorkNeeding } from "./schema.ts";

const KINDS: Readonly<Record<string, string>> = {
  inbox: "An Inbox request",
  alert: "An alert",
  chat: "A change in a chat",
  routine: "A routine",
};

/** What the work is, from what it came from, without anyone's words. */
export const kindOf = ({ origin }: Pick<Run, "origin">): string =>
  KINDS[origin?.split(":")[0] ?? ""] ?? "Work";

/** Why it needs someone, in words that hold nobody's data. */
export const whyOf = ({ stuck, person }: Pick<Run, "stuck" | "person">): string =>
  stuck
    ? `${person} can no longer do it.`
    : "It was cut off, so its change may or may not have happened.";

export async function workNeeding(
  context: Pick<CallContext, "person" | "surface"> & WorkPlace,
): Promise<WorkNeeding[]> {
  const store = kept(context.work, "Work that waits is");
  const of = context.person.admin ? undefined : personOf(context);
  const runs = await store.needing({ of });
  return Promise.all(
    runs.map(async (run) => {
      const { id, task, person, created } = run;
      const what = run.stuck ? "stuck" : "unknown";
      const since = (await store.lines(id)).findLast((line) => line.what === what)?.at ?? created;
      return { id, task, about: kindOf(run), person, needs: what, why: whyOf(run), since };
    }),
  );
}
