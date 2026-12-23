import type { UsageAlert } from "../usage/caps.ts";
import type { LedgerTotals } from "../usage/ledger.ts";

/** One app briefing on the workspace's fast model. The caller books its usage. */
export interface SummaryWriter {
  readonly model: string;
  readonly supportsImages: boolean;
  generate(input: {
    readonly prompt: string;
    readonly data: string;
    /** JPEG screenshots as raw base64. */
    readonly images: readonly string[];
  }): Promise<{ text: string; usage: LedgerTotals }>;
  alert?(event: UsageAlert): void;
}
