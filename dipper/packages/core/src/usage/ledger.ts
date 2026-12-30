// The usage ledger (concept/models-and-usage.md#measuring-use): one row for each run of the in-app
// agent, with its AI model cost in US dollars at list price and its tokens, by person, surface, and
// month in the client's time zone. A row holds no text of the conversation.
import Type, { type Static } from "typebox";
import { todayIn } from "../dates/calendar.ts";

/** One run's AI model use on one AI model. */
export interface LedgerRun {
  /** When the run ended, as an ISO 8601 instant. */
  readonly at: string;
  /** The month the run ended in, in the client's time zone, such as 2026-11. */
  readonly month: string;
  /** The person whose conversation it was, in lowercase. */
  readonly person: string;
  readonly surface: "chat";
  readonly conversation: string;
  /** The AI model as provider/model, or tool:<name> for use a tool reported. */
  readonly model: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
  readonly costUsd: number;
  /** Whether any of it ran on the key whoever hosts Dipper set on the server. */
  readonly hostKey: boolean;
}

/** What a run used, as the ledger adds it up. */
export const LedgerTotals = Type.Object({
  costUsd: Type.Number(),
  inputTokens: Type.Integer(),
  outputTokens: Type.Integer(),
  cacheReadTokens: Type.Integer(),
  cacheWriteTokens: Type.Integer(),
});
export type LedgerTotals = Static<typeof LedgerTotals>;

/** One person's spend in a month. */
export const PersonSpend = Type.Object({
  person: Type.String(),
  costUsd: Type.Number(),
  runs: Type.Integer(),
});
export type PersonSpend = Static<typeof PersonSpend>;

/** Spend in a month just before and just after a record's rows, as the write that added them saw. */
interface Around {
  readonly before: number;
  readonly after: number;
}

/** Everyone's spend around a record, the part on the host's keys, and that of the record's person. */
export interface Booked extends Around {
  readonly host: Around;
  readonly person: Around;
}

/** The usage ledger: in the stack's Postgres (sql.ts), or in memory where there is none. */
export interface UsageLedger {
  /** Whether its rows outlast the process. The ledger in memory's go with it. */
  readonly lasts: boolean;
  readonly add: (run: LedgerRun) => Promise<void>;
  /**
   * Writes one record's rows, all one person's in one month, and returns the spend around them.
   * Records of one month book one at a time, from any process, so no two see the same spend
   * before them, and each crossing of a cap is seen once.
   */
  readonly book: (runs: readonly LedgerRun[]) => Promise<Booked>;
  /** Each person's spend in the month, most first. */
  readonly spend: (month: string) => Promise<PersonSpend[]>;
  /** Everyone's spend in the month on the host's keys. */
  readonly hostSpend: (month: string) => Promise<number>;
  /** Keeps the person's rows under another name, so what they spent still counts for everyone. */
  readonly retirePerson: (person: string, former: string) => Promise<void>;
  /** What the conversation's rows add up to, by model, so a run's row holds only its own use. */
  readonly conversation: (conversation: string) => Promise<Record<string, LedgerTotals>>;
}

/** The month of the instant in the time zone, such as 2026-11. */
export function monthIn(timezone: string, now: Date): string {
  return todayIn(timezone, now).slice(0, 7);
}

/**
 * The one month a record's rows are in, and the one person they are of. Throws for no rows, or
 * rows of more than one month or person.
 */
export function bookedFor(runs: readonly LedgerRun[]): {
  readonly month: string;
  readonly person: string;
} {
  const months = new Set(runs.map(({ month }) => month));
  const [month] = months;
  if (month === undefined || months.size > 1) {
    throw new Error(`A record books rows of one month, not ${[...months].join(", ") || "none"}.`);
  }
  const [person, ...others] = new Set(runs.map((run) => run.person));
  if (person === undefined || others.length > 0) {
    throw new Error("A record books rows of one person.");
  }
  return { month, person };
}

/** The spend around the rows, from the month's spend before them. */
export function bookedAround(
  before: { readonly all: number; readonly host: number; readonly person: number },
  runs: readonly LedgerRun[],
): Booked {
  const cost = costOf(runs);
  return {
    before: before.all,
    after: before.all + cost,
    host: { before: before.host, after: before.host + costOf(onHostKeys(runs)) },
    person: { before: before.person, after: before.person + cost },
  };
}

/** The rows whose use was on the host's keys. */
export function onHostKeys(runs: readonly LedgerRun[]): LedgerRun[] {
  return runs.filter(({ hostKey }) => hostKey);
}

/** What the rows cost together. */
export function costOf(runs: readonly LedgerRun[]): number {
  return runs.reduce((sum, { costUsd }) => sum + costUsd, 0);
}
