// One metered model call outside a conversation: guard and book it against the same ledger
// as chat. A single server owns a workspace; the next writer sees the last one's charge.
import { randomUUID } from "node:crypto";
import { personOf } from "../access/person.ts";
import type { Context } from "../command.ts";
import { inTurn } from "../in-turn.ts";
import type { SummaryWriter } from "../apps/summary-writer.ts";
import { alertsCrossed, limitCheck, type LimitReached } from "./caps.ts";
import { monthIn, type LedgerTotals, type UsageLedger } from "./ledger.ts";

export async function withWriter<T>(
  libraryDir: string,
  run: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  return inTurn(`writer:${libraryDir}`, signal, run);
}

/** The limit that stops the person the call runs as, the workspace's or theirs, if one does. */
export async function atLimit(
  ctx: Context,
  ledger: UsageLedger,
): Promise<LimitReached | undefined> {
  return limitCheck(ledger, ctx.caps, monthIn(ctx.timezone, ctx.now()), personOf(ctx));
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
    writer: Pick<SummaryWriter, "alert">;
    model: string;
  },
  kind: "overview" | "summary" | "test",
  usage: LedgerTotals,
): Promise<void> {
  const at = ctx.now();
  const month = monthIn(ctx.timezone, at);
  const person = personOf(ctx);
  const booked = await ledger.book([
    {
      ...usage,
      model,
      month,
      person,
      at: at.toISOString(),
      surface: "chat",
      conversation: `${kind}:${randomUUID()}`,
    },
  ]);
  for (const alert of alertsCrossed(booked, ctx.caps, { month, email: person })) {
    writer.alert?.(alert);
  }
}
