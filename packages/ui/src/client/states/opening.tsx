// What an app's or hub's page does before it draws: read it with the theme and the calendar, with
// the bird dipping meanwhile, and show the page for a link to one the person can't open when it
// isn't there.
import type { ErrorCode, ThemeResult, Weekday } from "@dipper/core/browser";
import { useCallback, type ReactNode } from "react";
import type { Api } from "../api.ts";
import { Loaded } from "../states/loaded.tsx";
import { useLoad } from "../data/load.ts";
import { Dipping } from "./dipping.tsx";
import { UnavailablePage } from "./unavailable.tsx";

/** What an open answers for an app or hub that doesn't exist, or that the person can't see. */
const NOT_FOUND: ErrorCode = "not_found";

/** What every page draws under: the look and the calendar the person's Dipper is set to. */
export interface Setting {
  readonly theme: ThemeResult;
  readonly weekStart: Weekday;
  readonly timezone: string;
}

interface OpeningProps<T> {
  readonly api: Pick<Api, "theme" | "calendar">;
  /** Reads what the page opens. It must stay the same function until the page opens afresh. */
  readonly open: () => Promise<T>;
  readonly children: (opened: T, setting: Setting) => ReactNode;
}

export function Opening<T>({ api, open, children }: OpeningProps<T>): ReactNode {
  const load = useLoad(
    useCallback(async () => Promise.all([open(), api.theme(), api.calendar()]), [api, open]),
    // Opening counts as the person opening it (concept/measurement.md#usage-events). The page
    // follows the agent's changes itself: the draft and the hub read again.
    { followWrites: false },
  );
  if (load.state === "loading") {
    return <Dipping />;
  }
  if (load.state === "failed" && load.code === NOT_FOUND) {
    return <UnavailablePage />;
  }
  return (
    <Loaded load={load}>
      {([opened, theme, { weekStart, timezone }]): ReactNode =>
        children(opened, { theme, weekStart, timezone })
      }
    </Loaded>
  );
}
