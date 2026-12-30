// One run of everything the ledger does, for tests: the unit test checks what the ledger in memory
// answers, and the stack test checks that Postgres answers the same.
import type { Booked, LedgerRun, LedgerTotals, PersonSpend, UsageLedger } from "./ledger.ts";

const SAM = "sam@acme.com";
const MAYA = "maya@acme.com";

function run(at: string, rest: Partial<LedgerRun> = {}): LedgerRun {
  return {
    at,
    month: at.slice(0, 7),
    person: SAM,
    surface: "chat",
    conversation: "c-1",
    model: "fireworks/deepseek-v4",
    inputTokens: 1000,
    outputTokens: 200,
    cacheReadTokens: 500,
    cacheWriteTokens: 0,
    costUsd: 0.25,
    hostKey: true,
    ...rest,
  };
}

const RUNS: readonly LedgerRun[] = [
  run("2026-10-31T23:00:00.000Z", { month: "2026-10", costUsd: 4 }),
  run("2026-11-02T10:00:00.000Z"),
  run("2026-11-02T11:00:00.000Z", { costUsd: 0.5, inputTokens: 3000, hostKey: false }),
  run("2026-11-03T09:00:00.000Z", {
    model: "anthropic/claude-5",
    costUsd: 1.5,
    cacheWriteTokens: 40,
  }),
  run("2026-11-04T09:00:00.000Z", { person: MAYA, conversation: "c-2", costUsd: 3 }),
];

/** What the ledger answers in the scenario. */
interface LedgerAnswers {
  readonly november: PersonSpend[];
  readonly october: PersonSpend[];
  readonly december: PersonSpend[];
  readonly samsConversation: Record<string, LedgerTotals>;
  readonly none: Record<string, LedgerTotals>;
  /** What went on the host's keys in October, November, and December. */
  readonly host: readonly number[];
  /** A record of a dollar on the host's key and two on the workspace's own. */
  readonly booked: Booked;
  readonly hostAfter: number;
  /** After Sam left and someone else got the address. */
  readonly reused: PersonSpend[];
}

/** Adds the runs and returns what the ledger answers. */
export async function playLedger(ledger: UsageLedger): Promise<LedgerAnswers> {
  for (const each of RUNS) {
    await ledger.add(each);
  }
  const answers = {
    november: await ledger.spend("2026-11"),
    october: await ledger.spend("2026-10"),
    december: await ledger.spend("2026-12"),
    samsConversation: await ledger.conversation("c-1"),
    none: await ledger.conversation("c-9"),
    host: [
      await ledger.hostSpend("2026-10"),
      await ledger.hostSpend("2026-11"),
      await ledger.hostSpend("2026-12"),
    ],
    booked: await ledger.book([
      run("2026-11-05T09:00:00.000Z", { conversation: "c-3", costUsd: 1 }),
      run("2026-11-05T09:00:00.000Z", { conversation: "c-3", costUsd: 2, hostKey: false }),
    ]),
    hostAfter: await ledger.hostSpend("2026-11"),
  };
  await ledger.retirePerson(SAM, "sam (former)");
  await ledger.add(run("2026-11-06T09:00:00.000Z"));
  return { ...answers, reused: await ledger.spend("2026-11") };
}

/** What every ledger answers for the scenario. */
export const LEDGER_ANSWERS = {
  november: [
    { person: MAYA, costUsd: 3, runs: 1 },
    { person: SAM, costUsd: 2.25, runs: 3 },
  ],
  october: [{ person: SAM, costUsd: 4, runs: 1 }],
  december: [],
  samsConversation: {
    "anthropic/claude-5": {
      costUsd: 1.5,
      inputTokens: 1000,
      outputTokens: 200,
      cacheReadTokens: 500,
      cacheWriteTokens: 40,
    },
    "fireworks/deepseek-v4": {
      costUsd: 4.75,
      inputTokens: 5000,
      outputTokens: 600,
      cacheReadTokens: 1500,
      cacheWriteTokens: 0,
    },
  },
  none: {},
  host: [4, 4.75, 0],
  booked: {
    before: 5.25,
    after: 8.25,
    host: { before: 4.75, after: 5.75 },
    person: { before: 2.25, after: 5.25 },
  },
  hostAfter: 5.75,
  reused: [
    { person: "sam (former)", costUsd: 5.25, runs: 5 },
    { person: MAYA, costUsd: 3, runs: 1 },
    { person: SAM, costUsd: 0.25, runs: 1 },
  ],
};
