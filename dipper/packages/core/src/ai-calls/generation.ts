// One metered model call outside a conversation: guard and book it against the same ledger
// as chat. A single server owns a workspace; the next writer sees the last one's charge.
import { randomUUID } from "node:crypto";
import { personOf } from "../access/person.ts";
import type { Context } from "../command.ts";
import { hostLimitUsd } from "../ai/host.ts";
import { heldLimitUsd, mayRaiseWorkspace, onHostKey } from "../ai/host-key.ts";
import { readClientConfig } from "../client-config/file.ts";
import { inTurn } from "../in-turn.ts";
import {
  alertsCrossed,
  limitCheck,
  type HostKeyLimits,
  type LimitReached,
  type UsageAlert,
} from "../usage/caps.ts";
import { monthIn, type LedgerTotals, type UsageLedger } from "../usage/ledger.ts";

export async function withWriter<T>(
  libraryDir: string,
  run: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  return inTurn(`writer:${libraryDir}`, signal, run);
}

/** What holds for the host's keys, when the model would run on one now. */
async function limitsOnHostKey(ctx: Context, model: string): Promise<HostKeyLimits> {
  const limits = { limitUsd: hostLimitUsd(ctx.aiHost), heldUsd: await heldLimitUsd(ctx) };
  if (limits.limitUsd === undefined && limits.heldUsd === undefined) {
    return {};
  }
  // Read again, as the key and address may have changed since the context was made.
  const { aiProviders } = await readClientConfig(ctx.repoDir);
  return (await onHostKey(ctx, aiProviders, model)) ? limits : {};
}

/** The limit that stops a call to the model as this person: any of the three, if one does. */
export async function atLimit(
  ctx: Context,
  ledger: UsageLedger,
  model: string,
): Promise<LimitReached | undefined> {
  const month = monthIn(ctx.timezone, ctx.now());
  return limitCheck(ledger, ctx.caps, month, personOf(ctx), await limitsOnHostKey(ctx, model));
}

const LIMITS: Readonly<Record<LimitReached, string>> = {
  workspace:
    "This workspace has reached its AI limit for this month. An admin can raise it in Settings.",
  host: "This workspace has used up the AI its host pays for this month. An admin can add the workspace's own key in Settings.",
  person: "You've reached your AI limit for this month. An admin can raise it in Settings.",
};

const ONLY_HOST_RAISES =
  "This workspace has reached its AI limit for this month. An admin can add the workspace's own AI key in Settings to raise it.";

/** Why a limit stops a call outside chat. Chat has words of its own (usage/caps.ts). */
export async function limitWords(ctx: Context, reached: LimitReached): Promise<string> {
  const canRaise =
    reached !== "workspace" || (await mayRaiseWorkspace(ctx, await readClientConfig(ctx.repoDir)));
  return canRaise ? LIMITS[reached] : ONLY_HOST_RAISES;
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
    writer: { readonly alert?: ((event: UsageAlert) => void) | undefined };
    model: string;
  },
  kind: "ask" | "inbox" | "summary" | "test",
  { usage, hostKey }: { readonly usage: LedgerTotals; readonly hostKey: boolean },
): Promise<void> {
  const at = ctx.now();
  const month = monthIn(ctx.timezone, at);
  const person = personOf(ctx);
  const booked = await ledger.book([
    {
      ...usage,
      hostKey,
      model,
      month,
      person,
      at: at.toISOString(),
      surface: "chat",
      conversation: `${kind}:${randomUUID()}`,
    },
  ]);
  for (const alert of alertsCrossed(booked, ctx.caps, {
    month,
    email: person,
    hostLimitUsd: hostLimitUsd(ctx.aiHost),
  })) {
    writer.alert?.(alert);
  }
}
