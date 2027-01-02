// Reading the workbook after a change (concept/spreadsheets.md). A refresh can repaint
// the grid. Confirming an undo only checks whether the saved edit is still current.
import type { DraftView, OutputInfo, Workbook, WorkbookOp } from "@dipper/core/browser";
import { useCallback, useEffect, useRef, useState } from "react";
import { accessLost } from "../data/load.ts";
import { openWithDraft } from "../drafts/open.ts";
import { hasWorkbookUpdate, NO_ACCESS, type SourceAccess } from "./access.ts";
import type { Editor } from "./editor.ts";
import type { Writer } from "./save.ts";
import type { Focus } from "./structure.ts";

export interface WorkbookDisplay {
  readonly workbook: Workbook;
  readonly outputs: OutputInfo[];
  readonly version: number | undefined;
}

interface RefreshPage extends SourceAccess {
  readonly latest: number;
  readonly outputs: OutputInfo[];
  readonly setRefreshing: (active: boolean) => void;
}

export interface UndoEdit {
  readonly before?: Workbook;
  readonly focus: Focus | undefined;
  readonly ops: WorkbookOp[];
  readonly revision: number;
}

export function workbookDisplay(
  workbook: Workbook,
  outputs: OutputInfo[] | undefined,
  draft: DraftView | undefined,
): WorkbookDisplay {
  return {
    workbook: draft?.app?.workbook ?? workbook,
    version: draft?.version,
    outputs: draft?.outputs ?? outputs ?? [],
  };
}

async function latestView(
  api: SourceAccess["api"],
  appId: string,
): Promise<WorkbookDisplay | undefined> {
  const { app, draft } = await openWithDraft(api, appId);
  if (!app || !("layout" in app) || !app.workbook) {
    return undefined;
  }
  return workbookDisplay(app.workbook, app.outputs, draft);
}

export interface RefreshOptions {
  readonly focus: Focus | undefined;
  readonly undo?: UndoEdit;
}

// Confirm a structural undo against the server in the background. A late
// response must never replace a selection, an active editor or another edit.
function useConfirmedUndo(
  { app, api, latest }: RefreshPage,
  last: UndoEdit | undefined,
  writer: Writer,
) {
  const [verified, confirm] = useState<UndoEdit>();
  const { revision } = writer.snapshot();
  const idle = !writer.pending();
  useEffect(() => {
    if (!idle || !last?.before || last.revision !== revision) {
      return;
    }
    let live = true;
    void latestView(api, app).then(
      (next) => {
        if (
          live &&
          next &&
          next.workbook.revision === revision &&
          !hasWorkbookUpdate(writer.snapshot(), next.workbook)
        ) {
          confirm(last);
        }
      },
      () => {
        // Keep the working copy. The edit was saved, but undo is unverified.
        if (live) {
          confirm(undefined);
        }
      },
    );
    return () => {
      live = false;
    };
  }, [api, app, last, writer, revision, idle]);
  return latest > revision || (last?.before && verified !== last) ? undefined : last;
}

function positionedOutputs(outputs: OutputInfo[], book: Workbook) {
  return outputs.map((output) => {
    const range = book.ranges?.find((item) => item.id === output.id);
    return range ? { ...output, range: range.range } : output;
  });
}

function canApplyRead(writer: Writer, editor: Editor | undefined, revision: number) {
  return !writer.pending() && editor?.editing() !== true && writer.snapshot().revision === revision;
}

interface WorkbookUpdates {
  readonly refresh: (options?: RefreshOptions) => Promise<void>;
  readonly reload: () => void;
  readonly remember: (undo: UndoEdit | undefined) => void;
  readonly unconfirmed: boolean;
  readonly undo: UndoEdit | undefined;
  readonly outputs: OutputInfo[];
}

/** Discard a late response when the editor, the local revision or the request changed. */
function useLatestRead(
  { app, api, unavailable }: SourceAccess,
  editor: Editor | undefined,
  writer: Writer,
  apply: (next: WorkbookDisplay, options?: RefreshOptions) => void,
) {
  const [unconfirmed, setUnconfirmed] = useState(false);
  const request = useRef(0);
  useEffect(
    () => () => {
      request.current += 1;
    },
    [editor],
  );

  const refresh = useCallback(
    async (options?: RefreshOptions) => {
      const ticket = ++request.current;
      const { revision } = writer.snapshot();
      try {
        const next = await latestView(api, app);
        if (ticket !== request.current || !canApplyRead(writer, editor, revision)) {
          return;
        }
        if (!next) {
          unavailable({ message: "This spreadsheet is no longer available.", affected: [] });
          return;
        }
        // A draft can disappear between app.get and draft.get, leaving only the older
        // published copy. Even a discard advances the editor's revision.
        if (next.workbook.revision < revision) {
          setUnconfirmed(true);
          return;
        }
        apply(next, options);
        setUnconfirmed(false);
      } catch (error) {
        if (ticket !== request.current) {
          return;
        }
        if (accessLost(error)) {
          unavailable(NO_ACCESS);
        } else {
          setUnconfirmed(true);
        }
      }
    },
    [api, app, editor, writer, apply, unavailable],
  );

  return { refresh, unconfirmed };
}

export function useWorkbookRefresh(
  page: RefreshPage,
  editor: Editor | undefined,
  writer: Writer,
  showDraft: (version: number | undefined) => void,
): WorkbookUpdates {
  const { setRefreshing } = page;
  const [outputs, setOutputs] = useState(page.outputs);
  const [last, remember] = useState<UndoEdit>();
  const apply = useCallback(
    (next: WorkbookDisplay, options?: RefreshOptions) => {
      const before = writer.snapshot();
      if (!editor || (!options && !hasWorkbookUpdate(before, next.workbook))) {
        return;
      }
      // A background update from chat keeps the selection at the time the reply arrives.
      editor.preview(before, next.workbook, options?.focus ?? editor.focus());
      writer.accept(next.workbook);
      setOutputs(next.outputs);
      showDraft(next.version);
      const undo = options?.undo;
      remember(undo?.revision === next.workbook.revision ? undo : undefined);
    },
    [editor, writer, showDraft],
  );
  const { refresh, unconfirmed } = useLatestRead(page, editor, writer, apply);

  function reload() {
    if (writer.pending() || editor?.editing() === true) {
      return;
    }
    setRefreshing(true);
    void refresh({ focus: editor?.focus() }).finally(() => {
      setRefreshing(false);
    });
  }

  return {
    refresh,
    reload,
    remember,
    unconfirmed,
    undo: useConfirmedUndo(page, last, writer),
    outputs: positionedOutputs(outputs, writer.snapshot()),
  };
}
