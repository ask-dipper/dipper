import type { InboxItem, InboxPeople, InboxRow } from "@dipper/core/browser";
import { ApiError } from "../../response.ts";
import { hasCode } from "../../data/load.ts";
import type { Api } from "../../api.ts";
import type { Clock } from "../../data/clock.ts";
import type { InboxApi } from "../../inbox-api.ts";
import { nameOf } from "../../data/person.ts";
import type { InboxDrafts } from "./drafts.ts";
import { dayOf } from "../../data/when.ts";

export type Mailbox = InboxApi &
  Pick<
    Api,
    | "calendar"
    | "listRoutines"
    | "pauseRoutine"
    | "resumeRoutine"
    | "runRoutine"
    | "listLoads"
    | "listApps"
    | "listMetrics"
  >;

export interface Reader {
  readonly drafts: InboxDrafts;
  readonly me: string;
  readonly api: Mailbox;
  readonly clock: Clock;
  readonly directory: InboxPeople;
}
export type View = "inbox" | "done";
export type OpenThread = (id: string | undefined) => void;
export type Update = (item: InboxItem) => void;

export const COLUMN = "mx-auto w-full max-w-[720px]";
export function who(email: string, me: string): string {
  if (email === me) {
    return "You";
  }
  if (email === "Dipper") {
    return email;
  }
  const [account] = email.split("@");
  const words = account?.split(/[._-]/u).filter(Boolean) ?? [];
  return words.map((word) => nameOf(undefined, word)).join(" ") || email;
}

export function sections(
  rows: InboxRow[],
  view: View,
  clock: Clock,
): { title: string; rows: InboxRow[] }[] {
  const listed = rows.filter((row) => row.done === (view === "done"));
  const today = dayOf(clock.now.toISOString(), clock.now, clock.timezone);
  const recent = (row: InboxRow) => dayOf(row.updatedAt, clock.now, clock.timezone) === today;
  const rest = listed.filter((row) => row.done || !row.needsAnswer);
  return [
    { title: "Needs you", rows: listed.filter((row) => row.needsAnswer && !row.done) },
    { title: "Today", rows: rest.filter(recent) },
    { title: "Earlier", rows: rest.filter((row) => !recent(row)) },
  ].filter((group) => group.rows.length);
}

/** Refresh a stale thread in place. Keep drafts and never replay the person's action. */
export async function withReview<T>(
  reader: Reader,
  item: InboxItem,
  update: Update,
  action: () => Promise<T>,
  message: string,
): Promise<T> {
  try {
    return await action();
  } catch (error) {
    if (!hasCode(error, "conflict")) {
      throw error;
    }
    const latest = await reader.api.inboxGet(item.id);
    if (latest.version === item.version) {
      throw error;
    }
    update(latest);
    throw new ApiError(message, { code: "conflict" });
  }
}
