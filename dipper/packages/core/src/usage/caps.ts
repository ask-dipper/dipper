// A client's monthly AI model amounts (concept/models-and-usage.md#caps): fair use, above which use
// is overage; the workspace's limit, at which new agent runs stop until the next month; and each
// person's limit, which stops only them. Whoever hosts Dipper has a limit of their own, which stops
// the runs on their keys. Every one is optional. Alerts at 80% and 100% of fair use
// and at each limit go to whoever hosts the stack, through the caller's logger.
import type { Booked, PersonSpend, UsageLedger } from "./ledger.ts";
import { isRoutineKey, personKey } from "../access/person.ts";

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

/**
 * A line of spend crossed: 80% or 100% of fair use, the workspace's limit, 80% or 100% of
 * the host's, or a person's.
 */
type CapAlert =
  "fair_use_80" | "fair_use_100" | "ceiling" | "host_80" | "host_limit" | "person_limit";

/** Which limit stops a new run: everyone's, the host's for their keys, or only this person's. */
export type LimitReached = "workspace" | "host" | "person";

/** What the host is told when spend crosses a line. It never says who, since a host logs it. */
export interface UsageAlert {
  readonly alert: CapAlert;
  /** The month, in the client's time zone, such as 2026-11. */
  readonly month: string;
  /**
   * The month's spend so far, in US dollars: the person's for person_limit, what
   * went on the host's keys for host_80 and host_limit, else everyone's.
   */
  readonly spentUsd: number;
  readonly fairUseUsd?: number;
  readonly ceilingUsd?: number;
  /** What the host pays for, for host_80 and host_limit. */
  readonly hostLimitUsd?: number;
  /** The limit the person reached, for person_limit. */
  readonly personLimitUsd?: number;
}

/** The limit of the person's own that `people` gives them, whatever the default is. */
export function ownLimit(caps: Caps | undefined, email: string): number | undefined {
  const key = personKey(email);
  return caps !== undefined && Object.hasOwn(caps.people, key) ? caps.people[key] : undefined;
}

/**
 * The person's limit a month: their own, else everyone's default, else undefined for none. A routine
 * the workspace owns counts toward the workspace's limit alone.
 */
export function personLimit(caps: Caps | undefined, email: string): number | undefined {
  if (isRoutineKey(personKey(email))) {
    return undefined;
  }
  return ownLimit(caps, email) ?? caps?.perPersonUsd;
}

/** The most everyone may spend, and the most this person may. */
const mostFor = (caps: Caps | undefined, email: string) => ({
  ceiling: caps?.ceilingUsd ?? Infinity,
  own: personLimit(caps, email) ?? Infinity,
});

const reaches = (people: readonly PersonSpend[], limit: number): boolean =>
  people.reduce((sum, { costUsd }) => sum + costUsd, 0) >= limit;

/** What holds for the host's keys alone, in US dollars a month. One left out doesn't. */
export interface HostKeyLimits {
  /** The host's own limit, for what is spent on their keys. */
  readonly limitUsd?: number | undefined;
  /**
   * The workspace's limit as it last was on the host's key (ai/host-key.ts), for the whole month's
   * spend.
   */
  readonly heldUsd?: number | undefined;
}

/** Whether nothing more may be spent on the host's keys this month. */
export async function hostKeysUsedUp(
  ledger: Pick<UsageLedger, "spend" | "hostSpend">,
  month: string,
  { limitUsd, heldUsd }: HostKeyLimits,
): Promise<boolean> {
  return (
    (limitUsd !== undefined && (await ledger.hostSpend(month)) >= limitUsd) ||
    (heldUsd !== undefined && reaches(await ledger.spend(month), heldUsd))
  );
}

/**
 * The limit that stops the person's next run this month, or undefined when none does. When several
 * are reached it is the workspace's, then the host's, since raising the person's alone wouldn't
 * help. `onHostKey` is what holds for the host's keys, given only for a run on one.
 */
export async function limitCheck(
  ledger: Pick<UsageLedger, "spend" | "hostSpend">,
  caps: Caps | undefined,
  month: string,
  email: string,
  onHostKey: HostKeyLimits = {},
): Promise<LimitReached | undefined> {
  const { ceiling, own } = mostFor(caps, email);
  const people = ceiling === Infinity && own === Infinity ? [] : await ledger.spend(month);
  if (reaches(people, ceiling)) {
    return "workspace";
  }
  if (await hostKeysUsedUp(ledger, month, onHostKey)) {
    return "host";
  }
  const key = personKey(email);
  const theirs = people.filter(({ person }) => person === key);
  return reaches(theirs, own) ? "person" : undefined;
}

/** The lines crossed going from `before` to `after`. One that isn't set is never crossed. */
function linesCrossed(
  { before, after }: Pick<Booked, "before" | "after">,
  lines: readonly (readonly [CapAlert, number | undefined])[],
): CapAlert[] {
  return lines
    .filter(([, line]) => line !== undefined && before < line && after >= line)
    .map(([alert]) => alert);
}

const share = (limit: number | undefined, part: number): number | undefined =>
  limit === undefined ? undefined : limit * part;

/** The alerts for the workspace's lines. */
function workspaceAlerts(
  booked: Booked,
  { fairUseUsd, ceilingUsd }: Pick<Caps, "fairUseUsd" | "ceilingUsd">,
): CapAlert[] {
  return linesCrossed(booked, [
    ["fair_use_80", share(fairUseUsd, 0.8)],
    ["fair_use_100", fairUseUsd],
    ["ceiling", ceilingUsd],
  ]);
}

/** The alerts for the host's limit, with what went on their keys and nothing of the rest. */
function hostAlerts({ host }: Booked, month: string, hostLimitUsd?: number): UsageAlert[] {
  if (hostLimitUsd === undefined) {
    return [];
  }
  return linesCrossed(host, [
    ["host_80", share(hostLimitUsd, 0.8)],
    ["host_limit", hostLimitUsd],
  ]).map((alert) => ({ alert, month, spentUsd: host.after, hostLimitUsd }));
}

/**
 * The alerts for the lines one record's spend crossed: the workspace's, the host's, and the
 * person's. The ledger books one record of a month at a time, so each fires once. A line that isn't
 * set is never crossed.
 */
export function alertsCrossed(
  booked: Booked,
  caps: Caps | undefined,
  {
    month,
    email,
    hostLimitUsd,
  }: {
    readonly month: string;
    readonly email: string;
    readonly hostLimitUsd?: number | undefined;
  },
): UsageAlert[] {
  const { fairUseUsd, ceilingUsd } = caps ?? {};
  const shared = {
    month,
    ...(fairUseUsd === undefined ? {} : { fairUseUsd }),
    ...(ceilingUsd === undefined ? {} : { ceilingUsd }),
  };
  const alerts: UsageAlert[] = [
    ...workspaceAlerts(booked, caps ?? {}).map((alert) => ({
      alert,
      spentUsd: booked.after,
      ...shared,
    })),
    ...hostAlerts(booked, month, hostLimitUsd),
  ];
  const { person } = booked;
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
  host: "This workspace has used up the AI its host pays for this month. An admin can add the workspace's own key in Settings, or it starts over next month. Apps keep working.",
  person:
    "You've reached your AI limit for this month, so the agent can't answer you. An admin can raise it in Settings, or it starts over next month. Apps keep working.",
};

/** While Dipper runs on the key of a host who set no limit for it, an admin can't raise this one. */
const ONLY_HOST_RAISES =
  "This workspace has reached its AI limit for this month, so the agent can't answer new messages. An admin can add the workspace's own AI key in Settings to raise it, or it starts over next month. Apps keep working.";

/**
 * What a person is told when a new run can't start, in plain words. It leaves the amount out,
 * since only admins may see the workspace's limit. `canRaise` is whether an admin may raise that
 * limit now (ai/host-key.ts).
 */
export function limitMessage(
  reached: LimitReached,
  { canRaise = true }: { readonly canRaise?: boolean } = {},
): string {
  return reached === "workspace" && !canRaise ? ONLY_HOST_RAISES : MESSAGES[reached];
}
