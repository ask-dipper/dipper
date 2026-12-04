// Fetches a sketch's gaps (concept/apps.md#sketches): for each placeholder that wants members, the
// ones the model doesn't have or the person can't see. Once for the page, from app.check, and only
// when some placeholder wants a member, so an app with none asks nothing.
import { placedComponents, placeholder, type App } from "@dipper/core/browser";
import { useEffect, useMemo, useState } from "react";
import type { AppApi } from "../api.ts";

/** Each placeholder's gap, by component id. A placeholder with none is ready. */
export type Gaps = Readonly<Record<string, readonly string[]>>;

/** The ids of the placeholders that want members, in reading order. */
export function wantingIds(app: App): string[] {
  return placedComponents(app).flatMap(({ component }) =>
    placeholder.is(component) && (component.placeholder.wants ?? []).length > 0
      ? [component.id]
      : [],
  );
}

/**
 * The app's gaps, or undefined while they load, when no placeholder wants a member, or where the
 * page can't check them. A failure shows no gaps rather than an error on a sketch.
 */
export function useGaps(app: App, api: AppApi): Gaps | undefined {
  const ids = useMemo(() => wantingIds(app), [app]);
  const key = ids.join(",");
  const { listGaps } = api;
  const [gaps, setGaps] = useState<{ key: string; gaps: Gaps } | undefined>(undefined);
  useEffect(() => {
    if (listGaps === undefined || key === "") {
      return undefined;
    }
    let current = true;
    listGaps(app.id, key.split(",")).then(
      (found) => {
        if (current) {
          setGaps({ key, gaps: found });
        }
      },
      () => {
        if (current) {
          setGaps({ key, gaps: {} });
        }
      },
    );
    return () => {
      current = false;
    };
    // The app's layout is read through key, so an edit elsewhere in the app doesn't ask again.
  }, [listGaps, app.id, key]);
  return gaps?.key === key ? gaps.gaps : undefined;
}
