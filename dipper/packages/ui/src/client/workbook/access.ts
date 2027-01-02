import type { OpenedApp, Workbook } from "@dipper/core/browser";
import { useCallback, useEffect, useRef } from "react";
import { Value } from "typebox/value";
import type { Api } from "../api.ts";
import { useEvery } from "../data/refresh.ts";
import { accessLost, hasCode } from "../data/load.ts";

export const NO_ACCESS = {
  message: "You no longer have access to this spreadsheet or its source data.",
  affected: [],
};

export interface SourceAccess {
  readonly app: string;
  readonly api: Pick<Api, "getApp" | "getDraft">;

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
 * back to Cube. A changed result cannot authorize copying what used to be on screen. */
async function check(api: SourceAccess["api"], app: string, shown: Workbook) {
  const opened = await api.getApp(app);
  // A window on Home shows the published workbook even while it has a draft.
  if (matches(shown, opened)) {
    return true;
  }
  if (!("layout" in opened) || !opened.draft) {
    return false;
  }
  try {
    const book = (await api.getDraft(app)).app?.workbook;
    return book !== undefined && sameSources(shown, book);
  } catch (error) {
    if (!hasCode(error, "not_found")) {
      throw error;
    }
    // Someone published or discarded the draft since app.get answered.
    return matches(shown, await api.getApp(app));
  }
}

function matches(shown: Workbook, opened: OpenedApp) {
  return "layout" in opened && opened.workbook ? sameSources(shown, opened.workbook) : false;
}

export function useSourceAccess(
  { app, api, unavailable }: SourceAccess,
  snapshot: () => Workbook,
): () => Promise<boolean> | undefined {
  const active = useRef(false);
  const linked = snapshot().sheets.some((sheet) => sheet.kind !== "sheet");
  const verify = useCallback(async () => {
    try {
      if (await check(api, app, snapshot())) {
        return active.current;
      }
      if (active.current) {
        unavailable({
          message:
            "The source data changed. Reopen the spreadsheet to see the latest permitted values.",
          affected: [],
        });
      }
    } catch (error) {
      // A network failure cannot authorize a copy. Keep unsaved edits in place so the
      // next check can recover. An explicit denial must remove the whole grid.
      if (active.current && accessLost(error)) {
        unavailable(NO_ACCESS);
      }
    }
    return false;
  }, [api, snapshot, app, unavailable]);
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
