// A client's monthly AI model amounts (concept/models-and-usage.md#caps): fair use, above which
// use is overage, and the ceiling, at which new agent runs stop until the next month. Alerts at 80%
// and 100% of fair use go to whoever hosts the stack, through the caller's logger.
import { monthSpend, type UsageLedger } from "./ledger.ts";

/** A client's monthly AI model amounts in US dollars (concept/models-and-usage.md#caps). */
export interface Caps {
  /** Use above it keeps working and is overage. */
  readonly fairUseUsd: number;
  /** At it, new agent runs stop until the next month. */
  readonly ceilingUsd: number;
}

/** A line of spend crossed: 80% or 100% of fair use, or the ceiling. */
type CapAlert = "fair_use_80" | "fair_use_100" | "ceiling";

/**
 * A month's AI model spend crossed a line: 80% or 100% of the client's fair-use amount, or its
 * ceiling. The host logs it (concept/models-and-usage.md#caps).
 */
export interface UsageAlert extends Caps {
  readonly alert: CapAlert;
  /** The month, in the client's time zone, such as 2026-11. */
  readonly month: string;
  /** The month's spend so far, in US dollars. */
  readonly spentUsd: number;
}

/** The month's spend so far, and whether it has reached the ceiling. */
export async function ceilingCheck(
  ledger: UsageLedger,
  caps: Caps,
  month: string,
): Promise<{ readonly spentUsd: number; readonly reached: boolean }> {
  const spentUsd = await monthSpend(ledger, month);
  return { spentUsd, reached: spentUsd >= caps.ceilingUsd };
}

/** The lines a month's spend crossed going from `before` to `after`, so each fires once. */
export function alertsCrossed(before: number, after: number, caps: Caps): CapAlert[] {
  const lines: readonly [CapAlert, number][] = [
    ["fair_use_80", caps.fairUseUsd * 0.8],
    ["fair_use_100", caps.fairUseUsd],
    ["ceiling", caps.ceilingUsd],
  ];
  return lines.filter(([, line]) => before < line && after >= line).map(([alert]) => alert);
}

/**
 * What a person is told when a new run can't start, in plain words. It leaves the amount out,
 * since only admins may see the ceiling.
 */
export function ceilingMessage(): string {
  return "This month's AI use has reached its ceiling, so the agent can't answer new messages until next month or until the ceiling is raised. Apps keep working.";
}
