import type { SummaryWriter } from "../apps/summary-writer.ts";

/** One metered, tool-free answer. The writer sees only the public messages and common catalog. */
export interface InboxWriter extends Pick<SummaryWriter, "alert" | "model"> {
  readonly plan: (data: string) => ReturnType<SummaryWriter["generate"]>;
}
