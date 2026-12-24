// The ready signal (concept/apps.md#headless-rendering): the app marks itself ready once every
// component has drawn, or shown its error, and every select has its options, so a screenshot
// never waits on a fixed delay.
import { placedComponents, type App } from "@dipper/core/browser";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

type Report = (id: string, drawn: boolean) => void;

const PAINTED = (): boolean => true;

const ReadyContext = createContext<Report>(() => undefined);
export const ReadyProvider = ReadyContext.Provider;

/** The id an input reports under, `$name` as datasets name it, so it never matches a component. */
export const inputId = (name: string): string => `$${name}`;

/** What the page waits for: every component, and every select, whose options may come from Cube. */
export function awaitedIds(app: App): string[] {
  const selects = Object.entries(app.inputs ?? {}).filter(([, input]) => input.type === "select");
  return [
    ...placedComponents(app).map(({ component }) => component.id),
    ...selects.map(([name]) => inputId(name)),
  ];
}

/** Whether every component in `ids` has drawn, and the function components report with. */
export function useReady(ids: readonly string[]): [boolean, Report] {
  const [drawn, setDrawn] = useState<ReadonlySet<string>>(new Set());
  const report = useCallback<Report>((id, isDrawn) => {
    setDrawn((previous) => {
      if (previous.has(id) === isDrawn) {
        return previous;
      }
      const next = new Set(previous);
      if (isDrawn) {
        next.add(id);
      } else {
        next.delete(id);
      }
      return next;
    });
  }, []);
  const ready = useMemo(() => ids.every((id) => drawn.has(id)), [ids, drawn]);
  return [ready, report];
}

/**
 * Reports the component as drawn once `settled` is true and `isDrawn` finds it painted, checked
 * on each animation frame. Charts size themselves after the first paint, so they pass a check.
 */
export function useReportDrawn(
  id: string,
  settled: boolean,
  isDrawn: () => boolean = PAINTED,
): void {
  const report = useContext(ReadyContext);
  useEffect(() => {
    report(id, false);
    if (!settled) {
      return undefined;
    }
    let frame = requestAnimationFrame(function check() {
      if (isDrawn()) {
        report(id, true);
      } else {
        frame = requestAnimationFrame(check);
      }
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [id, settled, isDrawn, report]);
}
