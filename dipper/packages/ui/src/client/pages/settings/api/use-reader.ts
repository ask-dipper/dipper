// Who is looking at the page's keys, and in which time zone, once that is known.
import { useMemo } from "react";
import type { Api, Session } from "../../../api.ts";
import { useClock } from "../../../data/clock.ts";
import type { Reader } from "./names.ts";

export function useReader(api: Pick<Api, "calendar">, session: Session): Reader | undefined {
  const clock = useClock(api);
  return useMemo(
    () => (clock === undefined ? undefined : { ...clock, email: session.current }),
    [clock, session],
  );
}
