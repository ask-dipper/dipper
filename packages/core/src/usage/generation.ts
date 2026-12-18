// One metered model call outside a conversation: guard and book it against the same ledger
// as chat. A single server owns a workspace; the next writer sees the last one's charge.
import { randomUUID } from "node:crypto";
import { personOf } from "../access/person.ts";
import type { Context } from "../command.ts";
import type { OverviewWriter } from "../notes/writer.ts";
import { alertsCrossed, ceilingCheck } from "./caps.ts";
import { monthIn, type LedgerTotals, type UsageLedger } from "./ledger.ts";

const queues = new Map<string, Promise<undefined>>();
export async function withWriter<T>(libraryDir: string, run: () => Promise<T>): Promise<T> {
  const previous = queues.get(libraryDir);
  const ready = Promise.withResolvers<undefined>();
  queues.set(libraryDir, ready.promise);
  try {
    await previous;
    return await run();
  } finally {
    ready.resolve(undefined);
    if (queues.get(libraryDir) === ready.promise) {
      queues.delete(libraryDir);
    }
  }
}

export async function atLimit(ctx: Context, ledger: UsageLedger): Promise<boolean> {
  if (ctx.caps === undefined) {
    return false;
  }
  return (await ceilingCheck(ledger, ctx.caps, monthIn(ctx.timezone, ctx.now()))).reached;
}

export async function bookGeneration(
  {
    ctx,
    ledger,
    writer,
    model,
  }: {
    ctx: Context;
    ledger: UsageLedger;
    writer: Pick<OverviewWriter, "alert">;
    model: string;
  },
  kind: "overview" | "summary",
  usage: LedgerTotals,
): Promise<void> {
  const at = ctx.now();
  const month = monthIn(ctx.timezone, at);
  const { before, after } = await ledger.book([
    {
      ...usage,
      model,
      month,
      person: personOf(ctx),
      at: at.toISOString(),
      surface: "chat",
      conversation: `${kind}:${randomUUID()}`,
    },
  ]);
  if (ctx.caps) {
    for (const alert of alertsCrossed(before, after, ctx.caps)) {
      writer.alert?.({ alert, month, spentUsd: after, ...ctx.caps });
    }
  }
}
