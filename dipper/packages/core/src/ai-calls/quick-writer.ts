import type { TSchema } from "typebox";
import type { UsageAlert } from "../usage/caps.ts";
import type { LedgerTotals } from "../usage/ledger.ts";

export interface QuickRequest {
  /** Dipper's own words to the model. */
  readonly rules: string;
  /** What the person asked for, in their words. */
  readonly ask?: string;
  /** What the data is called on the label it is sent inside, such as "ai.ask". */
  readonly source: string;
  readonly data: string;
  /** The shape the answer should have. A provider may not hold the model to it. */
  readonly answer: TSchema;
  readonly maxTokens: number;
  readonly signal: AbortSignal;
  /** What was wrong with the model's first answer, when this asks again. */
  readonly problem?: string;
}

/** What came of a request: an answer in any shape, or a cut-off or failed one, which still costs. */
export interface QuickReply {
  /** Undefined when the model answered some other way. */
  readonly value?: unknown;
  readonly failed?: true;
  readonly usage: LedgerTotals;
  /** Whether the request went out on the host's key. */
  readonly hostKey: boolean;
}

/** One request to a fast model, which can call nothing. ai-calls/quick.ts checks and books it. */
export interface QuickWriter {
  readonly model: string;
  /** `refused` says why the request was never sent. */
  readonly ask: (request: QuickRequest) => Promise<QuickReply | { readonly refused: string }>;
  readonly alert?: ((event: UsageAlert) => void) | undefined;
}
