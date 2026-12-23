import type { ReactNode } from "react";
import { formatAsOf } from "../data/as-of.ts";
import type { Clock } from "../data/clock.ts";
import { useRefreshedAt } from "../data/refresh.ts";

/** Freshness is written differently once midnight passes in the client's zone. */
export function AsOfTime({
  asOf,
  timezone,
}: {
  readonly asOf: string;
  readonly timezone: string;
}): ReactNode {
  const now = new Date(useRefreshedAt(60_000));
  return (
    <>
      As of <time dateTime={asOf}>{formatAsOf(asOf, timezone, now)}</time>
    </>
  );
}

/** A time as "9:00 AM" today, or "Nov 17, 12:00 AM" on another day. */
export function When({ at, clock }: { readonly at: string; readonly clock: Clock }): ReactNode {
  return (
    <time dateTime={at} className="whitespace-nowrap tabular-nums">
      {formatAsOf(at, clock.timezone, clock.now)}
    </time>
  );
}
