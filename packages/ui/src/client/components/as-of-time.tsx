import type { ReactNode } from "react";
import { formatAsOf } from "../data/as-of.ts";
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
