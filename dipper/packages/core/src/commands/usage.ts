// usage.status and usage.limits.set (concept/models-and-usage.md#caps): the month's AI model spend
// so far, and the limits it stops at. Admins see the client's total against its fair-use amount and
// limit, and each person's share; anyone else sees only their own spend and limit. No one sees what
// was asked. Nor does any command change what the host lets their own AI keys be used for.
import { parseAccess } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { hostLimitUsd } from "../ai/host.ts";
import { mayRaiseWorkspace, usesHostKey } from "../ai/host-key.ts";
import { NOTHING } from "../strict.ts";
import { defineCommand, type Context } from "../command.ts";
import { type Caps, ownLimit, personLimit } from "../usage/caps.ts";
import { readClientConfig, type ClientConfig } from "../client-config/file.ts";
import { kept } from "../kept.ts";
import { setLimits } from "../settings/limits.ts";
import { monthIn, type PersonSpend } from "../usage/ledger.ts";
import { isRoutineKey, personKey } from "../access/person.ts";
import { UsageLimitsInput, UsageStatus } from "../usage/status.ts";

const NO_CAPS = { fairUseUsd: null, ceilingUsd: null, percentOfCeiling: null, overageUsd: 0 };

/** How much of the limit is spent, to a tenth of a percent. All of it for a limit of zero. */
function percentOf(spentUsd: number, limitUsd: number): number {
  return limitUsd === 0 ? 100 : Math.round((spentUsd / limitUsd) * 1000) / 10;
}

/** The month's spend against the workspace's amounts, those the config names. */
function measured(spentUsd: number, { fairUseUsd, ceilingUsd }: Partial<Caps>) {
  return {
    ...NO_CAPS,
    ...(fairUseUsd === undefined
      ? {}
      : { fairUseUsd, overageUsd: Math.max(0, spentUsd - fairUseUsd) }),
    ...(ceilingUsd === undefined
      ? {}
      : { ceilingUsd, percentOfCeiling: percentOf(spentUsd, ceilingUsd) }),
  };
}

/**
 * The person's own spend this month, nothing when they haven't asked the agent. The ledger keeps
 * a person by personKey, whatever case access.yaml writes their email in.
 */
function spendOf(people: readonly PersonSpend[], email: string): PersonSpend {
  const person = personKey(email);
  return people.find((each) => each.person === person) ?? { person, costUsd: 0, runs: 0 };
}

/**
 * Everyone who spent, most first, then everyone else in access.yaml's order. Dipper's support
 * account is there only once it spent, since it isn't one of the client's people.
 */
function peopleRows(
  spend: readonly PersonSpend[],
  accessYaml: string,
  caps: Caps | undefined,
): NonNullable<UsageStatus["people"]> {
  const { people, routines } = parseAccess(accessYaml);
  const known = new Set([...people, ...routines].map(({ email }) => personKey(email)));
  const spent = new Set(spend.map(({ person }) => person));
  const others = people
    .filter(({ email, support }) => !support && !spent.has(personKey(email)))
    .map(({ email }) => spendOf([], email));
  return [...spend, ...others].map((row) => {
    const listed = known.has(row.person);
    const routine = routines.find(({ email }) => email === row.person)?.routine;
    return {
      ...row,
      ...(isRoutineKey(row.person) ? { routine: routine ?? "A routine" } : {}),
      limitUsd: listed ? (personLimit(caps, row.person) ?? null) : null,
      ownLimit: listed && ownLimit(caps, row.person) !== undefined,
      listed,
    };
  });
}

/** What went on the host's keys, or null when no model in use runs on one and nothing did. */
async function hostUsage(
  context: Context,
  config: ClientConfig,
  spentUsd: number,
): Promise<UsageStatus["host"]> {
  if (spentUsd === 0 && !(await usesHostKey(context, config))) {
    return null;
  }
  const limitUsd = hostLimitUsd(context.aiHost) ?? null;
  return { spentUsd, limitUsd, used: limitUsd !== null && spentUsd >= limitUsd };
}

/** The month so far, as much of it as the person may see, against the config's limits. */
async function monthSoFar(context: Context, config: ClientConfig): Promise<UsageStatus> {
  const { person } = context;
  const { caps } = config;
  const ledger = kept(context.ledger, "AI model use is");
  const month = monthIn(context.timezone, context.now());
  const spend = await ledger.spend(month);
  const yourLimitUsd = personLimit(caps, person.email) ?? null;
  if (!person.admin) {
    const spentUsd = spendOf(spend, person.email).costUsd;
    return {
      month,
      spentUsd,
      yours: true,
      ...NO_CAPS,
      perPersonUsd: null,
      yourLimitUsd,
      host: null,
      canRaiseWorkspace: false,
    };
  }
  const spentUsd = spend.reduce((sum, { costUsd }) => sum + costUsd, 0);
  return {
    month,
    spentUsd,
    ...measured(spentUsd, caps ?? {}),
    perPersonUsd: caps?.perPersonUsd ?? null,
    yourLimitUsd,
    host: await hostUsage(context, config, await ledger.hostSpend(month)),
    canRaiseWorkspace: await mayRaiseWorkspace(context, config),
    people: peopleRows(spend, await readAccessFile(context.repoDir), caps),
  };
}

export const usageStatus = defineCommand({
  name: "usage.status",
  description:
    "Shows this month's AI model spend for the in-app agent, in US dollars. Admins see the client's total against its fair-use amount and limit, what went on the host's own AI keys, and each person's spend and limit; anyone else sees only their own.",
  input: NOTHING,
  output: UsageStatus,
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  run: async (_input, context) => ({
    result: await monthSoFar(context, await readClientConfig(context.repoDir)),
  }),
});

export const usageLimitsSet = defineCommand({
  name: "usage.limits.set",
  description:
    "Sets where the in-app agent stops each month, in US dollars: for the whole workspace, for each person, and for one person who needs a different amount. A field left out stays as it is, null takes a limit away, and 0 means no AI use.",
  example: { personUsd: 20, people: [{ email: "sam@acme.com", usd: 40 }] },
  guidance:
    "Read usage.status first and say what each limit is now. Set only the amounts the person named. A limit below what is already spent stops the agent at once, until next month. While canRaiseWorkspace is false, the workspace's limit can only go down, and an admin can't put it back up: say so before lowering it.",
  input: UsageLimitsInput,
  output: UsageStatus,
  effects: "write",
  role: "viewer",
  admin: true,
  mcp: "developer",
  run: async (input, context) => {
    // Before the write: without a ledger nothing is counted, so a limit would stop nobody.
    kept(context.ledger, "AI model use is");
    await setLimits(context, input);
    return { result: await monthSoFar(context, await readClientConfig(context.repoDir)) };
  },
});
