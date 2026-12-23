// What the ai.* commands reach (concept/models-and-usage.md#setting-up-chat). The web server
// implements it, since it runs the agent and only it can open or close chat.
import type { CapAlert } from "../usage/caps.ts";
import type { LedgerTotals } from "../usage/ledger.ts";
import type { AiProviderId, AiSetupView, AiTestProblem } from "./schema.ts";

/** One connection test: whether the provider answered, and what it charged. */
export interface AiTestOutcome {
  readonly problem?: AiTestProblem;
  readonly usage: LedgerTotals;
}

export interface AiSetup {
  /** Chat as it stands. The command adds the workspace's ceiling. */
  readonly view: () => Promise<Omit<AiSetupView, "ceilingUsd">>;
  readonly saveKey: (provider: AiProviderId, key: string, email: string) => Promise<void>;
  readonly removeKey: (provider: AiProviderId) => Promise<void>;
  /** Asks the model for one short reply with the saved key. */
  readonly test: (model: string) => Promise<AiTestOutcome>;
  /** Opens, reopens, or closes chat to fit the saved settings and keys. */
  readonly apply: () => Promise<void>;
  readonly alert?: (event: {
    alert: CapAlert;
    month: string;
    spentUsd: number;
    fairUseUsd: number;
    ceilingUsd: number;
  }) => void;
}
