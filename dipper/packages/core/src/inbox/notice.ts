// The notice an admin gets about work that needs someone (concept/work.md#work-that-needs-someone).
// Its id names the work, so what it offers comes from how the work stands now.
import { needsSomeone } from "../kernel/schema.ts";
import type { WorkStore } from "../kernel/store.ts";
import type { InboxItem } from "./schema.ts";

export const noticeId = (run: string, admin: string): string => `work-${run}-${admin}`;

/** The notice, with the work it is about while that still needs someone. */
export async function withWork(
  store: Pick<WorkStore, "read"> | undefined,
  item: InboxItem,
): Promise<InboxItem> {
  const id = item.id.slice("work-".length, -`-${item.starter}`.length);
  const run = await store?.read(id);
  if (run === undefined || !needsSomeone(run)) {
    return item;
  }
  return { ...item, work: { run: id, needs: run.stuck ? "stuck" : "unknown" } };
}
