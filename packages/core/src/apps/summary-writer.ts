import type { OverviewWriter } from "../notes/writer.ts";
import type { LedgerTotals } from "../usage/ledger.ts";

/** One app briefing on the workspace's fast model. The caller books its usage. */
export interface SummaryWriter extends Pick<OverviewWriter, "alert"> {
  readonly model: string;
  readonly supportsImages: boolean;
  generate(input: {
    readonly prompt: string;
    readonly data: string;
    /** JPEG screenshots as raw base64. */
    readonly images: readonly string[];
  }): Promise<{ text: string; usage: LedgerTotals }>;
}
