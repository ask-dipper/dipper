// usage.status (concept/models-and-usage.md#caps): the month's AI model spend so far. Admins see
// the client's total against its fair-use amount and ceiling, and each person's share; anyone else
// sees only their own spend. No one sees what was asked.
import { NOTHING } from "../strict.ts";
import { defineCommand, type Caps } from "../command.ts";
import { kept } from "../kept.ts";
import { monthIn, personKey, type PersonSpend } from "../usage/ledger.ts";
import { UsageStatus } from "../usage/status.ts";

/** The month's spend against the caps, when the config names any. */
function measured(spentUsd: number, caps: Caps | undefined) {
  if (caps === undefined) {
    return { fairUseUsd: null, ceilingUsd: null, percentOfCeiling: null, overageUsd: 0 };
  }
  const percent = caps.ceilingUsd === 0 ? 100 : (spentUsd / caps.ceilingUsd) * 100;
  return {
    fairUseUsd: caps.fairUseUsd,
    ceilingUsd: caps.ceilingUsd,
    percentOfCeiling: Math.round(percent * 10) / 10,
    overageUsd: Math.max(0, spentUsd - caps.fairUseUsd),
  };
}

/**
 * The person's own spend this month, nothing when they haven't asked the agent. The ledger keeps
 * a person by personKey, whatever case access.yaml writes their email in.
 */
function spendOf(people: readonly PersonSpend[], email: string): number {
  return people.find(({ person }) => person === personKey(email))?.costUsd ?? 0;
}

export const usageStatus = defineCommand({
  name: "usage.status",
  description:
    "Shows this month's AI model spend for the in-app agent, in US dollars. Admins see the client's total against its fair-use amount and ceiling, and each person's spend; anyone else sees only their own.",
  input: NOTHING,
  output: UsageStatus,
  effects: "read",
  role: "viewer",
  run: async (_input, context) => {
    const ledger = kept(context.ledger, "AI model use is");
    const month = monthIn(context.timezone, context.now());
    const people = await ledger.spend(month);
    if (!context.person.admin) {
      const spentUsd = spendOf(people, context.person.email);
      const own: UsageStatus = { month, spentUsd, yours: true, ...measured(spentUsd, undefined) };
      return { result: own };
    }
    const spentUsd = people.reduce((sum, { costUsd }) => sum + costUsd, 0);
    return { result: { month, spentUsd, ...measured(spentUsd, context.caps), people } };
  },
});
