import { dynamicSummary, type Weekday } from "@dipper/contracts";
import type { Context } from "../command.ts";
import { atLimit } from "../usage/generation.ts";
import { dynamicResult } from "./dynamic-result.ts";
import type { DynamicSummaryResult } from "./summary-result.ts";
import { listAppIds, readApp } from "./files.ts";
import { placedComponents } from "./tree.ts";

interface SummaryPass {
  readonly repoDir: string;
  readonly weekStart: Weekday;
  readonly contextOf: (owner: string) => Promise<Context | undefined>;
  readonly now: () => Date;
  readonly report: (error: unknown) => void;
}

/** Whether the summary was written since the instant, rather than read as it was. */
const writtenSince = ({ updatedAt }: DynamicSummaryResult, start: Date): boolean =>
  updatedAt !== null && Date.parse(updatedAt) >= start.getTime();

/** Reads one summary, which writes it if it is due, and says whether it was written. */
async function warm(
  context: Context,
  at: { readonly app: string; readonly component: string },
  start: Date,
  report: SummaryPass["report"],
): Promise<boolean> {
  try {
    return writtenSince(await dynamicResult(context, at, "open"), start);
  } catch (error) {
    report(error);
    return false;
  }
}

/**
 * The owner to write as. None while they are at their own limit: a refusal of theirs isn't saved
 * for the others who read the summary, so each pass would read its data again for nothing.
 */
async function writerOf(pass: SummaryPass, owner: string): Promise<Context | undefined> {
  const ctx = await pass.contextOf(owner);
  const { ledger, summaryWriter: writer } = ctx ?? {};
  const reached =
    ctx === undefined || ledger === undefined || writer === undefined
      ? undefined
      : await atLimit(ctx, ledger, writer.model);
  return reached === "person" ? undefined : ctx;
}

/** Warm published defaults as the owner. A different audience or filter combination is
 * filled on demand. Drafts, archived apps, and manual-only components never start a timer.
 * Resolves with how many summaries were written. */
export async function runDueSummaries(pass: SummaryPass): Promise<number> {
  const start = pass.now();
  let written = 0;
  for (const id of await listAppIds(pass.repoDir)) {
    const read = await readApp(pass.repoDir, id, pass.weekStart);
    if (read?.ok !== true || read.app.archived || read.app.owner === undefined) {
      continue;
    }
    const cards = placedComponents(read.app)
      .map(({ component }) => component)
      .filter(dynamicSummary.is)
      .filter(({ refresh }) => refresh?.kind !== "manual");
    if (!cards.length) {
      continue;
    }
    for (const card of cards) {
      // Asked for each card: writing one takes a while, and an admin may turn chat off meanwhile.
      const ctx = await writerOf(pass, read.app.owner);
      if (!ctx) {
        break;
      }
      written += (await warm(ctx, { app: id, component: card.id }, start, pass.report)) ? 1 : 0;
    }
  }
  return written;
}
