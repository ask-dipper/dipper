// AI model spend (concept/models-and-usage.md): each run's own use goes to the usage ledger once the
// conversation is idle, a new message is refused once the month's spend reaches the client's
// ceiling, and crossing 80% or 100% of fair use, or the ceiling, goes to the host's alert handler.
// The ledger books one record of a month at a time, from any process, so each alert fires once.
import {
  alertsCrossed,
  ceilingCheck,
  ceilingMessage,
  monthIn,
  type Context,
  type LedgerRun,
  type LedgerTotals,
  type UsageLedger,
} from "@dipper/core";
import type { Usage } from "@earendil-works/pi-ai";
import type { UsageAlert } from "../types.ts";

/** A new message was refused because the month's AI model spend reached the client's ceiling. */
export class UsageCeilingReached extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UsageCeilingReached";
  }
}

/** What spend tracking needs from the open agent. */
export interface Spending {
  readonly ledger: UsageLedger | undefined;
  /** The command context of the person sending, for the ceiling check. */
  readonly contextOf: (email: string) => Promise<Pick<Context, "timezone" | "caps">>;
  /**
   * The client's reporting time zone and AI spending caps, for recording a run. They are the
   * client's, not the person's, so a run is recorded after its person has left access.yaml.
   */
  readonly clientOf: () => Promise<Pick<Context, "timezone" | "caps">>;
  readonly now: () => Date;
  readonly onAlert: ((alert: UsageAlert) => void) | undefined;
  /**
   * A conversation's use from before this process, for a ledger that doesn't outlast it
   * (baselines.ts). Left out, the ledger's rows are all that came before.
   */
  readonly baseline?: (conversation: string) => Promise<ConversationUsage | undefined>;
}

/** Throws UsageCeilingReached when the month's spend is at or over the client's ceiling. */
export async function checkCeiling(spending: Spending, email: string): Promise<void> {
  if (spending.ledger === undefined) {
    return;
  }
  const { caps, timezone } = await spending.contextOf(email);
  if (caps === undefined) {
    return;
  }
  const month = monthIn(timezone, spending.now());
  if ((await ceilingCheck(spending.ledger, caps, month)).reached) {
    throw new UsageCeilingReached(ceilingMessage());
  }
}

/** Whether the month's spend is at or over the client's ceiling, as checkCeiling refuses it. */
export async function overCeiling(spending: Spending, email: string): Promise<boolean> {
  try {
    await checkCeiling(spending, email);
    return false;
  } catch (error) {
    if (error instanceof UsageCeilingReached) {
      return true;
    }
    throw error;
  }
}

/** One model's or tool's use, as Pi Durable's pi.usage document keeps it. */
export type Bucket = Pick<Usage, "input" | "output" | "cacheRead" | "cacheWrite"> & {
  readonly cost: { readonly total: number };
};

/** A conversation's use so far, as Pi Durable's pi.usage document keeps it. */
export interface ConversationUsage {
  readonly models: Readonly<Record<string, Bucket>>;
  readonly tools: Readonly<Record<string, Bucket>>;
}

/** A bucket's use as totals. */
export function totalsOf(usage: Bucket): LedgerTotals {
  return {
    costUsd: usage.cost.total,
    inputTokens: usage.input,
    outputTokens: usage.output,
    cacheReadTokens: usage.cacheRead,
    cacheWriteTokens: usage.cacheWrite,
  };
}

/** No use at all. */
export const NONE: LedgerTotals = {
  costUsd: 0,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

/** Each total of `a` with `b`'s added, or taken away when `sign` is -1. */
export function combine(a: LedgerTotals, b: LedgerTotals | undefined, sign: 1 | -1): LedgerTotals {
  const { costUsd, inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens } = b ?? NONE;
  return {
    costUsd: a.costUsd + sign * costUsd,
    inputTokens: a.inputTokens + sign * inputTokens,
    outputTokens: a.outputTokens + sign * outputTokens,
    cacheReadTokens: a.cacheReadTokens + sign * cacheReadTokens,
    cacheWriteTokens: a.cacheWriteTokens + sign * cacheWriteTokens,
  };
}

/** The use by AI model, and by tool as tool:<name>. */
function bucketsOf(usage: ConversationUsage | undefined): [string, LedgerTotals][] {
  return [
    ...Object.entries(usage?.models ?? {}),
    ...Object.entries(usage?.tools ?? {}).map(([tool, each]): [string, Bucket] => [
      `tool:${tool}`,
      each,
    ]),
  ].map(([model, each]) => [model, totalsOf(each)]);
}

/** What the conversation used before this record: its ledger rows, and any baseline. */
async function usedBefore(
  spending: Spending,
  ledger: UsageLedger,
  conversation: string,
): Promise<Record<string, LedgerTotals>> {
  const before = { ...(await ledger.conversation(conversation)) };
  for (const [model, totals] of bucketsOf(await spending.baseline?.(conversation))) {
    before[model] = combine(totals, before[model], 1);
  }
  return before;
}

const used = (totals: LedgerTotals): boolean => Object.values(totals).some((value) => value > 0);

/**
 * The conversation's use since its last ledger rows, by AI model, and by tool as tool:<name>. It is
 * read against what the ledger already holds, so a run the agent missed lands in the next row.
 */
async function newUse(
  spending: Spending,
  ledger: UsageLedger,
  { conversation, usage }: Ended,
): Promise<[string, LedgerTotals][]> {
  const before = await usedBefore(spending, ledger, conversation);
  return bucketsOf(usage)
    .map(([model, totals]): [string, LedgerTotals] => [model, combine(totals, before[model], -1)])
    .filter(([, totals]) => used(totals));
}

/** A conversation whose run just ended, with its use so far. */
export interface Ended {
  readonly conversation: string;
  /** The person whose conversation it is, in lowercase. */
  readonly person: string;
  readonly usage: ConversationUsage | undefined;
  /** When the run happened, for one recorded late. Left out, now. */
  readonly at?: Date;
}

/**
 * Writes the rows of the run that just ended, and sends the alerts its spend crossed. The ledger
 * books them against the month's spend just before, as no other record of the month comes in
 * between, so each crossing is seen once.
 */
export async function recordRun(spending: Spending, ended: Ended): Promise<void> {
  const { ledger } = spending;
  if (ledger === undefined) {
    return;
  }
  const { conversation, person } = ended;
  const rows = await newUse(spending, ledger, ended);
  if (rows.length === 0) {
    return;
  }
  const { caps, timezone } = await spending.clientOf();
  const at = ended.at ?? spending.now();
  const month = monthIn(timezone, at);
  const runs = rows.map(([model, totals]): LedgerRun => ({
    at: at.toISOString(),
    month,
    person,
    surface: "chat",
    conversation,
    model,
    ...totals,
  }));
  const { before, after } = await ledger.book(runs);
  if (caps === undefined) {
    return;
  }
  for (const alert of alertsCrossed(before, after, caps)) {
    spending.onAlert?.({ alert, month, spentUsd: after, ...caps });
  }
}
