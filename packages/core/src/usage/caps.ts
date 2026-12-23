// A client's monthly AI model amounts (concept/models-and-usage.md#caps): fair use, above which use
// is overage; the workspace's limit, at which new agent runs stop until the next month; and each
// person's limit, which stops only them. Every one is optional. Alerts at 80% and 100% of fair use
// and at each limit go to whoever hosts the stack, through the caller's logger.
import { personKey, type Booked, type UsageLedger } from "./ledger.ts";

/** A client's monthly AI model amounts in US dollars. One left out isn't set. */
export interface Caps {
  /** Use above it keeps working and is overage. */
  readonly fairUseUsd?: number;
  /** At it, new agent runs stop for everyone until the next month. */
  readonly ceilingUsd?: number;
  /** At it, new agent runs stop for that person, unless `people` gives them their own. */
  readonly perPersonUsd?: number;
  /** The people with a limit of their own, higher or lower, by email in lowercase. */
  readonly people: Readonly<Record<string, number>>;
}

/** A line of spend crossed: 80% or 100% of fair use, the workspace's limit, or a person's. */
type CapAlert = "fair_use_80" | "fair_use_100" | "ceiling" | "person_limit";

/** Which limit stops a new run: everyone's, or only this person's. */
export type LimitReached = "workspace" | "person";

/** What the host is told when spend crosses a line. It never says who, since a host logs it. */
export interface UsageAlert {
  readonly alert: CapAlert;
  /** The month, in the client's time zone, such as 2026-11. */
  readonly month: string;
  /** The month's spend so far, in US dollars: the person's for person_limit, else everyone's. */
  readonly spentUsd: number;
  readonly fairUseUsd?: number;
  readonly ceilingUsd?: number;
  /** The limit the person reached, for person_limit. */
  readonly personLimitUsd?: number;
}

/** The limit of the person's own that `people` gives them, whatever the default is. */
export function ownLimit(caps: Caps | undefined, email: string): number | undefined {
  const key = personKey(email);
  return caps !== undefined && Object.hasOwn(caps.people, key) ? caps.people[key] : undefined;
}

/** The person's limit a month: their own, else everyone's default, else undefined for none. */
export function personLimit(caps: Caps | undefined, email: string): number | undefined {
  return ownLimit(caps, email) ?? caps?.perPersonUsd;
}

/**
 * The limit that stops the person's next run this month, or undefined when none does. When both
 * are reached it is the workspace's, since raising the person's alone wouldn't help.
 */
export async function limitCheck(
  ledger: UsageLedger,
  caps: Caps | undefined,
  month: string,
  email: string,
): Promise<LimitReached | undefined> {
  const ceiling = caps?.ceilingUsd ?? Infinity;
  const own = personLimit(caps, email) ?? Infinity;
  if (ceiling === Infinity && own === Infinity) {
    return undefined;
  }
  const people = await ledger.spend(month);
  if (people.reduce((sum, { costUsd }) => sum + costUsd, 0) >= ceiling) {
    return "workspace";
  }
  const key = personKey(email);
  const spent = people.find(({ person }) => person === key)?.costUsd ?? 0;
  return spent >= own ? "person" : undefined;
}

/** The workspace's lines a month's spend crossed going from `before` to `after`. */
function linesCrossed(before: number, after: number, caps: Caps): CapAlert[] {
  const { fairUseUsd, ceilingUsd } = caps;
  const lines: readonly [CapAlert, number | undefined][] = [
    ["fair_use_80", fairUseUsd === undefined ? undefined : fairUseUsd * 0.8],
    ["fair_use_100", fairUseUsd],
    ["ceiling", ceilingUsd],
  ];
  return lines
    .filter(([, line]) => line !== undefined && before < line && after >= line)
    .map(([alert]) => alert);
}

/**
 * The alerts for the lines one record's spend crossed, the workspace's and the person's. The
 * ledger books one record of a month at a time, so each fires once. A line that isn't set is
 * never crossed.
 */
export function alertsCrossed(
  { before, after, person }: Booked,
  caps: Caps | undefined,
  { month, email }: { readonly month: string; readonly email: string },
): UsageAlert[] {
  if (caps === undefined) {
    return [];
  }
  const { fairUseUsd, ceilingUsd } = caps;
  const shared = {
    month,
    ...(fairUseUsd === undefined ? {} : { fairUseUsd }),
    ...(ceilingUsd === undefined ? {} : { ceilingUsd }),
  };
  const alerts: UsageAlert[] = linesCrossed(before, after, caps).map((alert) => ({
    alert,
    spentUsd: after,
    ...shared,
  }));
  const limit = personLimit(caps, email);
  if (limit !== undefined && person.before < limit && person.after >= limit) {
    alerts.push({
      alert: "person_limit",
      spentUsd: person.after,
      personLimitUsd: limit,
      ...shared,
    });
  }
  return alerts;
}

const MESSAGES: Readonly<Record<LimitReached, string>> = {
  workspace:
    "This workspace has reached its AI limit for this month, so the agent can't answer new messages. An admin can raise it in Settings, or it starts over next month. Apps keep working.",
  person:
    "You've reached your AI limit for this month, so the agent can't answer you. An admin can raise it in Settings, or it starts over next month. Apps keep working.",
};

/**
 * What a person is told when a new run can't start, in plain words. It leaves the amount out,
 * since only admins may see the workspace's limit.
 */
export function limitMessage(reached: LimitReached): string {
  return MESSAGES[reached];
}
