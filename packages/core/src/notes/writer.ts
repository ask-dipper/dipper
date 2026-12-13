import type { CapAlert } from "../usage/caps.ts";
import type { LedgerTotals } from "../usage/ledger.ts";

/** A host can offer one text-only call to the configured lower-cost model.
 * The command checks the evidence, caps and access, then books the reported use. */
export interface OverviewWriter {
  available(model: string): boolean;
  generate(model: string, facts: string): Promise<{ text: string; usage: LedgerTotals }>;
  alert?(event: {
    alert: CapAlert;
    month: string;
    spentUsd: number;
    fairUseUsd: number;
    ceilingUsd: number;
  }): void;
}
