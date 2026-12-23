// What Dipper knows of AI models, and how it asks one, which only packages/agent can answer, since
// only it imports Pi. The host hands it to commands as context.aiCatalog.
import type { LedgerTotals } from "../usage/ledger.ts";
import type { AiModel } from "./schemas.ts";

/** What one tiny question to a model came to. The caller books its use. */
export type AiTrial =
  | { readonly ok: true; readonly usage: LedgerTotals }
  | {
      readonly ok: false;
      /** Why, in plain words, with nothing of the provider's reply. */
      readonly problem: string;
      /** What the provider charged before it failed, if anything. */
      readonly usage?: LedgerTotals;
    };

export interface AiCatalog {
  /** The chat models Dipper knows of a provider, the newest and most capable first. */
  readonly known: (provider: string) => readonly AiModel[];
  /** What Dipper knows of a model, as provider/model. */
  readonly find: (model: string) => AiModel | undefined;
  /** Asks the model one tiny question with the settings and keys as they are now. */
  readonly test: (model: string, signal?: AbortSignal) => Promise<AiTrial>;
  /** The model the server was started with, which overrides the chosen ones. */
  readonly pinnedModel?: string;
}
