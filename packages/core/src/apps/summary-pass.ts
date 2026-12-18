import { dynamicSummary, type Weekday } from "@dipper/contracts";
import type { Context } from "../command.ts";
import { dynamicResult } from "./dynamic-result.ts";
import { listAppIds, readApp } from "./files.ts";
import { placedComponents } from "./tree.ts";

interface SummaryPass {
  readonly repoDir: string;
  readonly weekStart: Weekday;
  readonly contextOf: (owner: string) => Promise<Context | undefined>;
  readonly report: (error: unknown) => void;
}

/** Warm published defaults as the owner. A different audience or filter combination is
 * filled on demand. Drafts, archived apps, and manual-only components never start a timer. */
export async function runDueSummaries(pass: SummaryPass): Promise<number> {
  let checked = 0;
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
    const ctx = await pass.contextOf(read.app.owner);
    if (!ctx) {
      continue;
    }
    for (const card of cards) {
      try {
        await dynamicResult(ctx, { app: id, component: card.id }, "open");
        checked++;
      } catch (error) {
        pass.report(error);
      }
    }
  }
  return checked;
}
