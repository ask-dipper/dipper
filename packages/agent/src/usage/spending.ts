// AI model spend (concept/models-and-usage.md): each run's own use goes to the usage ledger once the
// conversation is idle. A new message is refused once the month's spend reaches the workspace's
// limit, the person's own, or, for a model on the host's AI key, the host's. Crossing 80% or 100%
// of fair use, or a limit, goes to the host's alert handler.
// The ledger books one record of a month at a time, from any process, so each alert fires once.
import {
  alertsCrossed,
  hostKeysUsedUp,
  limitCheck,
  limitMessage,
  monthIn,
  type Context,
  type HostKeyLimits,
  type LedgerRun,
  type LedgerTotals,
  type LimitReached,
  type UsageLedger,
} from "@dipper/core";
import type { Usage } from "@earendil-works/pi-ai";
import type { ModelRef } from "@earendil-works/pi-durable";
import type { UsageAlert } from "../types.ts";
import { UsageCeilingReached } from "../errors.ts";

/** What spend tracking needs from the open agent. */
export interface Spending {
  readonly ledger: UsageLedger;
  /** The command context of the person sending, for the limit check. */
  readonly contextOf: (email: string) => Promise<Pick<Context, "timezone" | "caps">>;
  /**
   * The client's reporting time zone and AI spending caps, for recording a run. They are the
   * client's, not the person's, so a run is recorded after its person has left access.yaml.
   */
  readonly clientOf: () => Promise<Pick<Context, "timezone" | "caps">>;
  readonly now: () => Date;
  /** The host's limit for their own AI keys, in US dollars a month. Left out, there is none. */
  readonly hostLimitUsd?: number | undefined;
  /**
   * The workspace's limit from when Dipper last ran on the host's key, which still holds for it
   * while the host set none of their own. Left out, there is none.
   */
  readonly heldLimitUsd?: (() => Promise<number | undefined>) | undefined;
  /** Whether the model's next request would go out on a host's key. Left out, none does. */
  readonly onHostKey?: ((model: ModelRef) => boolean) | undefined;
  /** What runs still under way used that isn't in the ledger yet. Left out, nothing. */
  readonly unbooked?: () => Promise<readonly Unbooked[]>;
  /** Whether an admin may raise the workspace's limit now. Left out, they may. */
  readonly mayRaise?: ((email: string) => Promise<boolean>) | undefined;
  readonly onAlert: ((alert: UsageAlert) => void) | undefined;
  /**
   * A conversation's use from before this process, for a ledger that doesn't outlast it
   * (baselines.ts). Left out, the ledger's rows are all that came before.
   */
  readonly baseline?: (conversation: string) => Promise<ConversationUsage | undefined>;
}

/** What a run still under way used since its conversation's last ledger rows. */
export interface Unbooked {
  readonly person: string;
  /** When it ran, for one the last process left. Left out, now. */
  readonly at?: Date | undefined;
  readonly costUsd: number;
  /** The part that ran on a host's key. */
  readonly hostUsd: number;
}

/**
 * The month's spend with that of the runs under way, so one that people keep busy with new messages
 * can't go on past a limit. It is read before the ledger: a run booked in between counts twice for
 * a moment, and is never missed.
 */
function spendNow(
  { ledger, unbooked = async () => Promise.resolve([]), now }: Spending,
  timezone: string,
): Pick<UsageLedger, "spend" | "hostSpend"> {
  const running = async (month: string) =>
    (await unbooked()).filter(({ at }) => monthIn(timezone, at ?? now()) === month);
  return {
    spend: async (month) => {
      const more = await running(month);
      return [
        ...(await ledger.spend(month)),
        ...more.map(({ person, costUsd }) => ({ person, costUsd, runs: 0 })),
      ];
    },
    hostSpend: async (month) => {
      const more = await running(month);
      return more.reduce((sum, { hostUsd }) => sum + hostUsd, await ledger.hostSpend(month));
    },
  };
}

/** What holds for the host's keys now. */
async function hostKeyLimits({ hostLimitUsd, heldLimitUsd }: Spending): Promise<HostKeyLimits> {
  return { limitUsd: hostLimitUsd, heldUsd: await heldLimitUsd?.() };
}

/** Whether the model's next request would go out on a host's key, whose limits then hold. */
const isOnHostKey = ({ onHostKey }: Spending, model: ModelRef | undefined): boolean =>
  model !== undefined && onHostKey?.(model) === true;

/**
 * The limit that stops the person's next run on the model: the workspace's, the host's, or theirs.
 * Undefined for none.
 */
export async function reachedLimit(
  spending: Spending | undefined,
  email: string,
  model: ModelRef | undefined,
): Promise<LimitReached | undefined> {
  if (spending === undefined) {
    return undefined;
  }
  const { caps, timezone } = await spending.contextOf(email);
  const month = monthIn(timezone, spending.now());
  const onHostKey = isOnHostKey(spending, model) ? await hostKeyLimits(spending) : {};
  return limitCheck(spendNow(spending, timezone), caps, month, email, onHostKey);
}

/** Whether the model would run on a host's key that has nothing left to spend this month. */
export async function hostUsedUp(
  spending: Spending | undefined,
  model: ModelRef,
): Promise<boolean> {
  return (
    spending !== undefined && isOnHostKey(spending, model) && (await hostLimitReached(spending))
  );
}

/** Whether nothing more may be spent on the host's keys this month. */
export async function hostLimitReached(spending: Spending): Promise<boolean> {
  const { clientOf, now } = spending;
  const { timezone } = await clientOf();
  const month = monthIn(timezone, now());
  return hostKeysUsedUp(spendNow(spending, timezone), month, await hostKeyLimits(spending));
}

/** What the person is told of the limit that stopped them, and what an admin can do about it. */
export async function whyStopped(
  spending: Spending | undefined,
  email: string,
  reached: LimitReached,
): Promise<string> {
  const canRaise = reached !== "workspace" || ((await spending?.mayRaise?.(email)) ?? true);
  return limitMessage(reached, { canRaise });
}

/** Throws UsageCeilingReached when a limit stops the person's next run on the model. */
export async function checkLimits(
  spending: Spending | undefined,
  email: string,
  model: ModelRef | undefined,
): Promise<void> {
  const reached = await reachedLimit(spending, email, model);
  if (reached !== undefined) {
    throw new UsageCeilingReached(await whyStopped(spending, email, reached));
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
  conversation: string,
): Promise<Record<string, LedgerTotals>> {
  const before = { ...(await spending.ledger.conversation(conversation)) };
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
export async function newUse(
  spending: Spending,
  { conversation, usage }: Pick<Ended, "conversation" | "usage">,
): Promise<[string, LedgerTotals][]> {
  const before = await usedBefore(spending, conversation);
  return bucketsOf(usage)
    .map(([model, totals]): [string, LedgerTotals] => [model, combine(totals, before[model], -1)])
    .filter(([, totals]) => used(totals));
}

/** Use by AI model, and by tool as tool:<name>. */
export type Rows = readonly (readonly [string, LedgerTotals])[];

/**
 * What was used and isn't in what was counted, by AI model. An amount counted for more than it came
 * to leaves nothing.
 */
export function uncounted(all: ReadonlyMap<string, LedgerTotals>, counted: Rows): Rows {
  const known = new Map(counted);
  return [...all]
    .map(([model, totals]) => [model, atLeastNone(combine(totals, known.get(model), -1))] as const)
    .filter(([, { costUsd: _cost, ...tokens }]) => Object.values(tokens).some((each) => each > 0));
}

const atLeastNone = (totals: LedgerTotals): LedgerTotals => ({
  costUsd: Math.max(0, totals.costUsd),
  inputTokens: Math.max(0, totals.inputTokens),
  outputTokens: Math.max(0, totals.outputTokens),
  cacheReadTokens: Math.max(0, totals.cacheReadTokens),
  cacheWriteTokens: Math.max(0, totals.cacheWriteTokens),
});

/** A conversation whose run just ended, with its use so far. */
export interface Ended {
  readonly conversation: string;
  /** The person whose conversation it is, in lowercase. */
  readonly person: string;
  readonly usage: ConversationUsage | undefined;
  /**
   * Whether any of the row's use ran on a host's key, for an AI model or a tool as tool:<name>.
   * Left out, all of it counts as the host's.
   */
  readonly onHost?: ((row: string) => boolean) | undefined;
  /**
   * What stopped requests used on a host's key that Pi Durable dropped, given the use it kept since
   * the last ledger rows. Left out, nothing.
   */
  readonly dropped?: ((kept: Rows) => Rows) | undefined;
  /** When the run happened, for one recorded late. Left out, now. */
  readonly at?: Date;
}

/**
 * Writes the rows of the run that just ended, and sends the alerts its spend crossed. The ledger
 * books them against the month's spend just before, as no other record of the month comes in
 * between, so each crossing is seen once. Dropped use goes under a name of its own, as the next
 * record is read against the conversation's rows. Returns the use that Pi Durable kept.
 */
export async function recordRun(spending: Spending | undefined, ended: Ended): Promise<Rows> {
  if (spending === undefined) {
    return [];
  }
  const { ledger } = spending;
  const { conversation, person, onHost = () => true } = ended;
  const rows = await newUse(spending, ended);
  const dropped = ended.dropped?.(rows) ?? [];
  if (rows.length + dropped.length === 0) {
    return rows;
  }
  const { caps, timezone } = await spending.clientOf();
  const at = ended.at ?? spending.now();
  const month = monthIn(timezone, at);
  const shared = { at: at.toISOString(), month, person, surface: "chat" } as const;
  const booked = await ledger.book([
    ...rows.map(([model, totals]): LedgerRun => ({
      ...shared,
      conversation,
      model,
      ...totals,
      hostKey: onHost(model),
    })),
    ...dropped.map(([model, totals]): LedgerRun => ({
      ...shared,
      conversation: `stopped:${conversation}`,
      model,
      ...totals,
      hostKey: true,
    })),
  ]);
  for (const alert of alertsCrossed(booked, caps, {
    month,
    email: person,
    hostLimitUsd: spending.hostLimitUsd,
  })) {
    spending.onAlert?.(alert);
  }
  return rows;
}
