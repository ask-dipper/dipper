import type { Workbook } from "@dipper/core/browser";
import { useCallback, useEffect, useRef } from "react";
import { Value } from "typebox/value";
import type { Api } from "../api.ts";
import { useEvery } from "../data/refresh.ts";
import { hasCode } from "../data/load.ts";
import { ApiError } from "../response.ts";

export const NO_ACCESS = {
  message: "You no longer have access to this spreadsheet or its source data.",
  affected: [],
};

export function accessLost(error: unknown): boolean {
  return hasCode(error, "restricted") || hasCode(error, "not_found");
}

/** Counts the updates the page is making or reading. */
export interface Updates {
  readonly begin: () => void;
  readonly end: () => void;
  readonly active: () => boolean;
}

export function updateTracker(): Updates {
  let running = 0;
  return {
    begin: () => {
      running += 1;
    },
    end: () => {
      running -= 1;
    },
    active: () => running > 0,
  };
}

interface SourceAccess {
  readonly app: string;
  readonly api: Pick<Api, "getApp" | "getDraft">;
  /** The page's own updates, which reach the server before the screen. */
  readonly updates: Pick<Updates, "active">;
  readonly unavailable: (problem: { message: string; affected: string[] }) => void;
}

// Refreshing through Ask Dipper can change a source's freshness without saving a new
// revision. Never load an older response or remount the editor for an unchanged preview.
export function hasWorkbookUpdate(current: Workbook, next: Workbook): boolean {
  if (next.revision !== current.revision) {
    return next.revision > current.revision;
  }
  const sources = (book: Workbook) => book.sheets.filter((s) => s.kind !== "sheet");
  return !Value.Equal(sources(current), sources(next));
}

function sameSources(before: Workbook, after: Workbook) {
  return before.sheets.every((sheet) => {
    if (sheet.kind === "sheet") {
      return true;
    }
    const current = after.sheets.find((s) => s.id === sheet.id);
    return (
      current?.kind === sheet.kind &&
      Value.Equal(current.source, sheet.source) &&
      Value.Equal(current.cells, sheet.cells)
    );
  });
}

/** Re-open as the current person, including any draft-only source. This checks links all the way
 * back to Cube. */
async function reopened(api: SourceAccess["api"], app: string): Promise<Workbook | undefined> {
  const latest = await api.getApp(app);
  if (!("layout" in latest) || !latest.workbook) {
    return undefined;
  }
  return latest.draft ? (await api.getDraft(app)).app?.workbook : latest.workbook;
}

export function useSourceAccess(
  { app, api, updates, unavailable }: SourceAccess,
  snapshot: () => Workbook,
): () => Promise<boolean> | undefined {
  const active = useRef(false);
  const linked = snapshot().sheets.some((sheet) => sheet.kind !== "sheet");
  const verify = useCallback(async () => {
    try {
      const before = snapshot();
      const book = await reopened(api, app);
      const matches = (shown: Workbook) => book !== undefined && sameSources(shown, book);
      // A changed result cannot authorize copying what used to be on screen.
      if (matches(before)) {
        return active.current;
      }
      // The page's own update explains the change once it shows, or while it is on its way.
      if (active.current && !updates.active() && !matches(snapshot())) {
        unavailable({
          message:
            "The source data changed. Reopen the spreadsheet to see the latest permitted values.",
          affected: [],
        });
      }
    } catch (error) {
      // A network failure cannot authorize a copy. Keep unsaved edits in place so the
      // next check can recover. An explicit denial must remove the whole grid.
      if (
        active.current &&
        error instanceof ApiError &&
        error.code !== undefined &&
        error.code !== "upstream"
      ) {
        unavailable(NO_ACCESS);
      }
    }
    return false;
  }, [api, snapshot, app, updates, unavailable]);
  const recheck = useCallback(() => {
    void verify();
  }, [verify]);
  useEvery(recheck, linked ? 60000 : undefined);
  useEffect(() => {
    if (!linked) {
      return;
    }
    active.current = true;
    window.addEventListener("focus", recheck);
    return () => {
      active.current = false;
      window.removeEventListener("focus", recheck);
    };
  }, [linked, recheck]);
  return useCallback(
    (): Promise<boolean> | undefined =>
      snapshot().sheets.some((s) => s.kind !== "sheet") ? verify() : undefined,
    [snapshot, verify],
  );
}
