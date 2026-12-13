import { previewStructure } from "@dipper/core/browser";
import type {
  DraftView,
  Workbook,
  WorkbookOp,
  WarehouseRefresh,
  OutputInfo,
  WorkbookSheet,
} from "@dipper/core/browser";
import {
  CheckIcon,
  ChevronDownIcon,
  Columns3Icon,
  Rows3Icon,
  EyeIcon,
  LockKeyholeIcon,
  Undo2Icon,
} from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { ApiError } from "../response.ts";
import type { Api } from "../api.ts";
import { beforePageChange } from "../navigation/router.tsx";
import { useDark } from "../theme/mode.ts";
import type { Editor, Focus } from "./editor.ts";
import { useReportOpenApp, type OpenApp } from "../data/open-app.ts";
import { availableCells, workbookWriter, type SaveState } from "./save.ts";
import { openWithDraft } from "../drafts/open.ts";
import { hasWorkbookUpdate, useSourceAccess } from "./access.ts";
import { useToast } from "../components/toast.tsx";
import { errorMessage, hasCode } from "../data/load.ts";
import { AffectedReferences, WarehouseBar } from "./warehouse.tsx";
import { ReviewDraft } from "./review.tsx";
import { Ranges } from "./ranges.tsx";
import { SheetTabs } from "./tabs.tsx";
import { LineMenu } from "./line-menu.tsx";
import {
  nextFocus,
  readOnly,
  selectedLines,
  type LineTarget,
  type SheetTab,
  type Manage,
  type Move,
} from "./structure.ts";

interface PageProps {
  readonly timezone: string;
  readonly title: string;
  readonly api: Pick<
    Api,
    "getApp" | "getDraft" | "publishDraft" | "discardDraft" | "editWorkbook" | "refreshWorkbook"
  >;
  readonly outputs: OutputInfo[];
  readonly version: number | undefined;
  readonly app: string;
  readonly workbook: Workbook;
  readonly latest: number;
  readonly editable: boolean;
  readonly heading: ReactNode;
  readonly reopen: () => void;
}

function SaveStatus({
  editable,
  state,
}: {
  readonly editable: boolean;
  readonly state: SaveState;
}) {
  if (!editable) {
    return (
      <>
        <EyeIcon aria-hidden="true" className="size-4" />
        View only
      </>
    );
  }
  if (state.status === "saving") {
    return "Saving…";
  }
  if (state.status === "failed") {
    return "Not saved";
  }
  return (
    <>
      <CheckIcon aria-hidden="true" className="size-4" />
      Saved
    </>
  );
}

interface UndoEdit {
  readonly before?: Workbook;
  readonly focus: Focus | undefined;
  readonly ops: WorkbookOp[];
  readonly revision: number;
}
interface Display {
  readonly undo?: UndoEdit | undefined;
  readonly version: number | undefined;
  readonly outputs: OutputInfo[];
  readonly workbook: Workbook;
  readonly focus: Focus | undefined;
}

type GridProps = PageProps & {
  readonly unavailable: (problem: Pick<WarehouseRefresh, "message" | "affected">) => void;
  readonly refreshing: boolean;
  readonly setRefreshing: (active: boolean) => void;
};

type Writer = ReturnType<typeof workbookWriter>;

function useSaveBeforeLeaving(
  editable: boolean,
  editor: Editor | undefined,
  writer: Writer,
  setState: (state: SaveState) => void,
) {
  useEffect(() => {
    if (!editable || !editor) {
      return;
    }
    const leaving = (event: BeforeUnloadEvent) => {
      if (writer.pending() || editor.editing()) {
        event.preventDefault();
      }
    };
    const release = beforePageChange(async () => {
      const finished = await editor.finish().catch(() => false);
      if (!finished) {
        setState({
          status: "failed",
          retry: false,
          message: "Finish editing the current cell before leaving.",
        });
        return false;
      }
      await writer.flush();
      return !writer.pending() && !editor.editing();
    });
    window.addEventListener("beforeunload", leaving);
    return () => {
      release();
      window.removeEventListener("beforeunload", leaving);
    };
  }, [editable, editor, writer, setState]);
}

// Confirm a structural undo against the server in the background. A late
// response must never replace a selection, an active editor or another edit.
function useConfirmedUndo(
  { app, api, latest }: GridProps,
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

function useWorkbook(props: GridProps) {
  const { app, workbook, editable, api } = props;
  const [version, showDraft] = useState(props.version);
  const [last, remember] = useState<UndoEdit>();
  const [outputs, setOutputs] = useState(props.outputs);
  const [editToast, showEditError] = useToast();
  const [state, setState] = useState<SaveState>({ status: "saved" });
  const [writer] = useState(() =>
    workbookWriter(
      workbook,
      async (revision, ops) => {
        const response = await api.editWorkbook(app, revision, ops);
        showDraft(response.draft?.version);
        return response;
      },
      setState,
    ),
  );
  const grid = useGrid(props, writer);
  const { editor } = grid;
  const show = useCallback(
    (next: Display) => {
      if (!editor || writer.pending() || editor.editing()) {
        return;
      }
      editor.preview(writer.snapshot(), next.workbook, next.focus);
      writer.accept(next.workbook);
      setOutputs(next.outputs);
      showDraft(next.version);
      remember(next.undo);
    },
    [editor, writer],
  );
  const { refresh, unconfirmed } = useWorkbookRefresh(props, editor, writer, show);
  useSelectedCells(props, grid, writer, refresh);
  useSaveBeforeLeaving(editable, grid.editor, writer, setState);
  return {
    ...grid,
    editToast,
    showEditError,
    remember,
    refresh,
    unconfirmed,
    undo: useConfirmedUndo(props, last, writer),
    outputs: positionedOutputs(outputs, writer.snapshot()),
    version,
    state,
    retry: writer.retry,
    revision: writer.snapshot().revision,
    writer,
  };
}

export function workbookDisplay(
  workbook: Workbook,
  outputs: OutputInfo[] | undefined,
  draft: DraftView | undefined,
): Omit<Display, "focus"> {
  return {
    workbook: draft?.app?.workbook ?? workbook,
    version: draft?.version,
    outputs: draft?.outputs ?? outputs ?? [],
  };
}
async function latestView(api: PageProps["api"], appId: string): Promise<Display | undefined> {
  const { app, draft } = await openWithDraft(api, appId);
  if (!app || !("layout" in app) || !app.workbook) {
    return undefined;
  }
  return { ...workbookDisplay(app.workbook, app.outputs, draft), focus: undefined };
}

interface RefreshOptions {
  focus: Focus | undefined;
  undo?: UndoEdit;
}

function canApplyRead(writer: Writer, editor: Editor | undefined, base: Workbook) {
  return (
    !writer.pending() && editor?.editing() !== true && writer.snapshot().revision === base.revision
  );
}

function refreshedDisplay(
  base: Workbook,
  next: Display,
  editor: Editor | undefined,
  options: RefreshOptions | undefined,
) {
  if (!options && !hasWorkbookUpdate(base, next.workbook)) {
    return undefined;
  }
  const undo = options?.undo;
  return {
    ...next,
    focus: options?.focus ?? editor?.focus(),
    undo: undo?.revision === next.workbook.revision ? undo : undefined,
  };
}

// A late read must not take over a newer selection, a pending save or an open
// editor. Background chat updates use the selection at the time they arrive.
function useWorkbookRefresh(
  { app, api, unavailable }: GridProps,
  editor: Editor | undefined,
  writer: Writer,
  show: (next: Display) => void,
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
      const base = writer.snapshot();
      try {
        const next = await latestView(api, app);
        if (ticket !== request.current || !canApplyRead(writer, editor, base)) {
          return;
        }
        if (!next) {
          unavailable({ message: "This spreadsheet is no longer available.", affected: [] });
          return;
        }
        const display = refreshedDisplay(base, next, editor, options);
        if (display) {
          show(display);
        }
        setUnconfirmed(false);
      } catch (error) {
        if (ticket !== request.current) {
          return;
        }
        if (hasCode(error, "restricted") || hasCode(error, "not_found")) {
          unavailable({
            message: "You no longer have access to this spreadsheet or its source data.",
            affected: [],
          });
        } else {
          setUnconfirmed(true);
        }
      }
    },
    [api, app, editor, writer, show, unavailable],
  );
  return { refresh, unconfirmed };
}

function useSelectedCells(
  { app, title, refreshing }: GridProps,
  { highlighted, editor }: ReturnType<typeof useGrid>,
  writer: Writer,
  refresh: () => Promise<void>,
) {
  const revision = writer.snapshot().revision;
  const pending = refreshing || writer.pending();
  const open = useMemo<OpenApp>(
    () => ({
      app: { id: app, title },
      inputs: {},
      apply: () => undefined,
      workbook: {
        selection: highlighted
          ? {
              sheetId: highlighted.sheetId,
              name: highlighted.name,
              range: highlighted.range,
              revision,
              ...(pending ? { pending: true } : {}),
            }
          : undefined,
        refresh: () => {
          if (pending || !editor || writer.pending() || editor.editing()) {
            return;
          }
          void refresh();
        },
      },
    }),
    [app, title, refresh, editor, writer, highlighted, pending, revision],
  );
  useReportOpenApp(open);
}

function useEditorTheme(editor: Editor | undefined) {
  const dark = useDark();
  useEffect(() => {
    editor?.dark(dark);
  }, [dark, editor]);
}

function initialTab({ sheets }: Workbook): { tabs: SheetTab[]; active: string } {
  return { tabs: sheets, active: sheets[0]?.id ?? "" };
}

function useGrid(props: GridProps, writer: ReturnType<typeof workbookWriter>) {
  const { app, editable } = props;
  const recheck = useSourceAccess(props, writer.snapshot);
  const [highlighted, highlight] = useState<Focus>();
  const host = useRef<HTMLDivElement>(null);
  const [editor, setEditor] = useState<Editor>();
  const [failed, setFailed] = useState(false);
  const moveRef = useRef<((op: Move) => void) | undefined>(undefined);
  const [target, menu] = useState<LineTarget>();
  const [{ tabs, active }, setTab] = useState(() => initialTab(writer.snapshot()));
  useEditorTheme(editor);
  useEffect(() => {
    const element = host.current;
    if (!element) {
      return;
    }
    let current: Editor | undefined;
    let live = true;
    const observed = new ResizeObserver(() => {
      if (!element.clientWidth || !element.clientHeight) {
        return;
      }
      observed.disconnect();
      void import("./editor.ts")
        .then(({ mount }) => {
          if (live) {
            current = mount(element, {
              app,
              editable,
              workbook: writer.snapshot(),
              recheck,
              highlight,
              changed: writer.change,
              move: (op) => moveRef.current?.(op),
              menu,
              selected: (id, next) => {
                setTab({ active: id, tabs: next });
              },
            });
            setEditor(current);
          }
        })
        .catch(() => {
          if (live) {
            setFailed(true);
          }
        });
    });
    observed.observe(element);
    return () => {
      live = false;
      observed.disconnect();
      current?.dispose();
    };
  }, [app, editable, writer, recheck]);
  return { host, editor, failed, tabs, active, highlighted, target, menu, moveRef };
}

function SaveProblem({
  state,
  retry,
  reopen,
}: {
  readonly state: Extract<SaveState, { status: "failed" }>;
  readonly retry: () => void;
  readonly reopen: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-3 border-b px-4 py-2 text-sm text-destructive"
    >
      <span className="min-w-0 flex-1">
        {state.message} Copy any unsaved changes before reloading.
      </span>
      {state.retry ? (
        <Button variant="outline" size="sm" onClick={retry}>
          Retry
        </Button>
      ) : null}
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          reopen();
        }}
      >
        Reload
      </Button>
    </div>
  );
}

function OpeningGrid({
  failed,
  reopen,
}: {
  readonly failed: boolean;
  readonly reopen: () => void;
}) {
  return (
    <div className="absolute inset-0 grid place-content-center gap-3 text-sm text-fg-2">
      {failed ? (
        <>
          <span role="alert">Couldn’t open the spreadsheet.</span>
          <Button
            variant="outline"
            onClick={() => {
              reopen();
            }}
          >
            Try again
          </Button>
        </>
      ) : (
        "Opening spreadsheet…"
      )}
    </div>
  );
}

export function WorkbookPage(props: PageProps): ReactNode {
  const [problem, unavailable] = useState<Pick<WarehouseRefresh, "message" | "affected">>();
  const [refreshing, setRefreshing] = useState(false);
  if (problem) {
    return (
      <main className="mx-auto grid max-w-lg gap-4 p-8">
        <h2 className="font-medium">Spreadsheet unavailable</h2>
        <p role="alert" className="text-sm text-fg-2">
          {problem.message}
        </p>
        <AffectedReferences items={problem.affected} />
        <Button onClick={props.reopen} variant="outline">
          Try again
        </Button>
      </main>
    );
  }
  return (
    <SheetSurface
      {...props}
      unavailable={unavailable}
      refreshing={refreshing}
      setRefreshing={setRefreshing}
    />
  );
}

type Grid = ReturnType<typeof useWorkbook>;
async function ready(grid: Grid) {
  const { editor, writer } = grid;
  if (!editor || !(await editor.finish())) {
    throw new ApiError("Finish editing the current cell first.");
  }
  await writer.flush();
  if (writer.pending()) {
    throw new ApiError("Finish saving the spreadsheet first.");
  }
  return { revision: writer.snapshot().revision, focus: editor.focus() };
}

async function commit(page: GridProps, grid: Grid, ops: WorkbookOp[], focus?: Focus) {
  page.setRefreshing(true);
  try {
    const selection = await ready(grid);
    await page.api.editWorkbook(page.app, selection.revision, ops);
    await grid.refresh({ focus: focus ?? selection.focus });
  } finally {
    page.setRefreshing(false);
  }
}

type StructureChange = Parameters<typeof previewStructure>[1];
type StructureUndo = UndoEdit & { before: Workbook };

async function editOrigin(grid: Grid, change: StructureChange | StructureUndo) {
  const { editor, writer } = grid;
  if (!editor || !(await editor.finish())) {
    throw new ApiError("Finish editing the current cell first.");
  }
  if (grid.state.status === "failed") {
    throw new ApiError("Finish saving the spreadsheet first.");
  }
  const focus = editor.focus();
  const before = writer.snapshot();
  if ("ops" in change && (writer.pending() || change.revision !== before.revision)) {
    throw new ApiError("The sheet has changed since this edit.");
  }
  return { before, editor, focus };
}

async function previewEdit(grid: Grid, change: StructureChange | StructureUndo) {
  const { writer } = grid;
  const { before, editor, focus } = await editOrigin(grid, change);
  const next = "ops" in change ? change.before : await previewStructure(before, change);
  if (typeof next === "string") {
    throw new ApiError(next);
  }
  if (writer.snapshot().sheets !== before.sheets || editor.editing()) {
    throw new ApiError("The sheet changed. Try the move again.");
  }
  const target = "ops" in change ? change.focus : nextFocus(grid.tabs, change, focus);
  const restore = editor.preview(before, next, target);
  writer.structure(next, {
    ops: "ops" in change ? change.ops : [change],
    saved: ({ revision, undo }) => {
      grid.remember("ops" in change ? undefined : { revision, ops: undo, focus, before });
    },
    restore(error) {
      if (editor.editing()) {
        return false;
      }
      restore();
      grid.showEditError(errorMessage(error));
      return true;
    },
  });
}

function updateFromServer(page: GridProps, grid: Grid) {
  if (grid.writer.pending() || grid.editor?.editing() === true) {
    return;
  }
  page.setRefreshing(true);
  void grid.refresh({ focus: grid.editor?.focus() }).finally(() => {
    page.setRefreshing(false);
  });
}

function previewable(change: WorkbookOp | UndoEdit): change is StructureChange {
  return (
    "axis" in change ||
    ("op" in change &&
      (change.op === "moveSheet" ||
        change.op === "lockSheet" ||
        change.op === "renameSheet" ||
        change.op === "duplicateSheet"))
  );
}

async function structureEdit(page: GridProps, grid: Grid, change: WorkbookOp | UndoEdit) {
  if (previewable(change)) {
    return previewEdit(grid, change);
  }
  if ("ops" in change && change.before) {
    return previewEdit(grid, { ...change, before: change.before });
  }
  page.setRefreshing(true);
  try {
    const selection = await ready(grid);
    const { revision, focus } = selection;
    if ("ops" in change) {
      if (change.revision !== revision) {
        throw new ApiError("The sheet has changed since this edit.");
      }
      await page.api.editWorkbook(page.app, revision, change.ops);
      await grid.refresh({ focus: change.focus });
      return;
    }
    const saved = await page.api.editWorkbook(page.app, revision, [change]);
    const target = nextFocus(grid.tabs, change, focus);
    await grid.refresh({
      focus: target,
      undo: { revision: saved.revision, ops: saved.undo, focus },
    });
  } finally {
    page.setRefreshing(false);
  }
}

async function refreshTab(page: GridProps, grid: Grid, sheetId: string, confirm?: string) {
  page.setRefreshing(true);
  try {
    const { revision, focus } = await ready(grid);
    const result = await page.api.refreshWorkbook(page.app, sheetId, revision, confirm);
    if (result.status === "blocked") {
      page.unavailable(result);
    } else if (result.status !== "review") {
      await grid.refresh({ focus });
    }
    return result;
  } catch (error) {
    if (hasCode(error, "restricted") || hasCode(error, "not_found")) {
      page.unavailable({
        message: "You no longer have access to this spreadsheet or its source data.",
        affected: [],
      });
    }
    throw error;
  } finally {
    page.setRefreshing(false);
  }
}

function sheetActions(page: GridProps, grid: Grid) {
  if (!page.editable || !grid.editor) {
    return undefined;
  }
  return {
    blank: grid.editor.add,
    available: availableCells(grid.writer.snapshot().sheets),
    upload: async (name: string, cells: WorkbookSheet["cells"]) => {
      const sheetId = `sheet-${crypto.randomUUID()}`;
      await commit(
        page,
        grid,
        [
          { op: "addSheet", sheetId, name },
          { op: "setCells", sheetId, cells },
        ],
        { name, sheetId, range: "A1" },
      );
    },
  };
}

function undoKey(event: KeyboardEvent) {
  return event.key.toLowerCase() === "z" && !event.shiftKey && (event.metaKey || event.ctrlKey);
}
function UndoEditButton({
  page,
  grid,
  edit,
}: {
  readonly page: GridProps;
  readonly grid: Grid;
  readonly edit: UndoEdit;
}) {
  const [toast, show] = useToast();
  const undo = useCallback(() => {
    void structureEdit(page, grid, edit).catch((error: unknown) => {
      show(errorMessage(error), { success: false });
    });
  }, [edit, page, grid, show]);
  useEffect(() => {
    function keyboard(event: KeyboardEvent) {
      if (!undoKey(event)) {
        return;
      }
      if (
        document.activeElement !== document.body &&
        grid.host.current?.contains(document.activeElement) !== true
      ) {
        return;
      }
      if (grid.editor?.editing() === true || grid.writer.pending()) {
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      undo();
    }
    document.addEventListener("keydown", keyboard, true);
    return () => {
      document.removeEventListener("keydown", keyboard, true);
    };
  }, [grid, undo]);
  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        aria-label="Undo sheet change"
        title="Undo sheet change"
        onClick={undo}
      >
        <Undo2Icon />
        <span className="hidden md:inline">Undo</span>
      </Button>
      {toast}
    </>
  );
}

function LineButton({ grid }: { readonly grid: Grid }) {
  const lines = selectedLines(grid.highlighted);
  const sheet = grid.writer.snapshot().sheets.find((t) => t.id === grid.active);
  if (!lines || !sheet || readOnly(sheet)) {
    return null;
  }
  return (
    <Button
      size="sm"
      variant="ghost"
      aria-haspopup="menu"
      title={lines.axis === "row" ? "Rows" : "Columns"}
      onClick={(event) => {
        const rect = event.currentTarget.getBoundingClientRect();
        grid.menu({ ...lines, x: rect.left, y: rect.bottom });
      }}
    >
      {lines.axis === "row" ? (
        <Rows3Icon aria-hidden="true" className="sm:hidden" />
      ) : (
        <Columns3Icon aria-hidden="true" className="sm:hidden" />
      )}
      <span className="sr-only sm:not-sr-only">{lines.axis === "row" ? "Rows" : "Columns"}</span>
      <ChevronDownIcon className="hidden sm:inline" />
    </Button>
  );
}

function StructureButtons({ page, grid }: { readonly page: GridProps; readonly grid: Grid }) {
  const edit = grid.undo;
  return (
    <>
      {!page.refreshing && edit?.revision === grid.revision && grid.state.status === "saved" ? (
        <UndoEditButton page={page} grid={grid} edit={edit} />
      ) : null}
      <LineButton grid={grid} />
    </>
  );
}
function Controls({ page, grid }: { readonly page: GridProps; readonly grid: Grid }) {
  const { api, app, editable } = page;
  const { editor, tabs, highlighted, state, version, outputs } = grid;
  const change = async (op: WorkbookOp) => commit(page, grid, [op]);
  return (
    <div className="flex shrink-0 items-center sm:gap-1 md:gap-2">
      <span
        className="hidden shrink-0 items-center gap-1.5 text-sm text-fg-2 sm:flex"
        role="status"
      >
        <SaveStatus editable={editable} state={page.refreshing ? { status: "saving" } : state} />
      </span>
      {editable && editor ? <StructureButtons page={page} grid={grid} /> : null}
      <Ranges
        editor={editor}
        selection={highlighted}
        tabs={tabs}
        outputs={outputs}
        change={editable ? change : undefined}
      />
      {editable && version !== undefined ? (
        <ReviewDraft
          app={app}
          api={api}
          disabled={state.status !== "saved"}
          version={version}
          reopen={() => {
            updateFromServer(page, grid);
          }}
        />
      ) : null}
    </div>
  );
}

function Source({ page, grid }: { readonly page: GridProps; readonly grid: Grid }) {
  const sheet = grid.writer.snapshot().sheets.find((s) => s.id === grid.active);
  if (!sheet) {
    return null;
  }
  if (sheet.kind === "sheet") {
    return sheet.locked === true ? (
      <div className="flex shrink-0 items-center gap-2 border-b bg-muted/40 px-4 py-2 text-xs text-fg-2">
        <LockKeyholeIcon aria-hidden="true" className="size-3.5" />
        <span className="font-medium">Sheet locked</span>
        {page.editable ? <span>Any editor can unlock this sheet from its tab menu.</span> : null}
      </div>
    ) : null;
  }
  if (sheet.kind === "warehouse") {
    const copy = async (name: string) => {
      const id = `sheet-${crypto.randomUUID()}`;
      await commit(page, grid, [{ op: "snapshot", sheetId: sheet.id, name, id }], {
        sheetId: id,
        name,
        range: "A1",
      });
    };
    const refresh = async (confirm?: string) => refreshTab(page, grid, sheet.id, confirm);
    return (
      <WarehouseBar
        timezone={page.timezone}
        key={sheet.id}
        sheet={sheet}
        copy={page.editable ? copy : undefined}
        refresh={page.editable ? refresh : undefined}
      />
    );
  }
  return (
    <div className="flex min-w-0 shrink-0 items-center gap-2 border-b bg-muted/40 px-4 py-2 text-xs text-fg-2">
      <LockKeyholeIcon className="size-3.5 shrink-0" aria-hidden="true" />
      <span className="font-medium">Read-only</span>
      <span className="truncate">Linked to {sheet.label ?? sheet.name}</span>
      <span className="ml-auto hidden sm:block">
        Edit the source workbook to change these values.
      </span>
    </div>
  );
}

function StaleSources({
  sheets,
  active,
}: {
  readonly sheets: WorkbookSheet[];
  readonly active: string;
}) {
  return (
    <>
      {" "}
      {sheets.map((sheet) => {
        const stale =
          sheet.kind === "warehouse" && sheet.id !== active
            ? sheet.status?.stale
            : sheet.kind === "output"
              ? sheet.stale
              : undefined;
        return stale === undefined ? null : (
          <p
            key={sheet.id}
            role="status"
            className="border-b bg-muted/40 px-4 py-2 text-xs text-fg-2"
          >
            {sheet.name} · {stale}
          </p>
        );
      })}
    </>
  );
}

function SheetFooter({
  props,
  grid,
  gridId,
}: {
  readonly props: GridProps;
  readonly grid: Grid;
  readonly gridId: string;
}) {
  const { editor, tabs, active, moveRef } = grid;
  const [toast, show] = useToast();
  useEffect(() => {
    moveRef.current = (op) => {
      void structureEdit(props, grid, op).catch((error: unknown) => {
        show(errorMessage(error), { success: false });
      });
    };
    return () => {
      moveRef.current = undefined;
    };
  }, [moveRef, props, grid, show]);
  const manage: Manage | undefined =
    props.editable && editor ? async (op) => structureEdit(props, grid, op) : undefined;
  return (
    <>
      {toast}
      {manage && grid.target ? (
        <LineMenu
          target={grid.target}
          manage={async (op) => {
            grid.menu(undefined);
            await manage(op).catch((error: unknown) => {
              show(errorMessage(error), { success: false });
            });
          }}
          close={() => {
            grid.menu(undefined);
          }}
        />
      ) : null}
      <SheetTabs
        manage={manage}
        gridId={gridId}
        tabs={tabs}
        active={active}
        select={(id) => editor?.select(id)}
        actions={sheetActions(props, grid)}
      />
    </>
  );
}
function SheetSurface(props: GridProps): ReactNode {
  const gridId = useId();
  const { heading, reopen } = props;
  const grid = useWorkbook(props);
  const { host, editor, failed, tabs, active, state, retry, revision } = grid;
  return (
    <main
      data-app={props.app}
      inert={props.refreshing}
      aria-busy={props.refreshing || state.status === "saving"}
      className="flex h-[calc(100dvh-var(--chrome,0px))] min-w-0 flex-col overflow-hidden bg-card"
    >
      <div className="flex shrink-0 items-center justify-between gap-1.5 border-b px-3 py-3 sm:gap-3 sm:px-6">
        {heading}
        <Controls page={props} grid={grid} />
      </div>
      <Source page={props} grid={grid} />
      <StaleSources sheets={grid.writer.snapshot().sheets} active={active} />
      {state.status === "failed" ? (
        <SaveProblem state={state} retry={retry} reopen={reopen} />
      ) : null}
      {state.status === "saved" && (grid.unconfirmed || props.latest > revision) ? (
        <div role="status" className="flex items-center gap-3 border-b px-4 py-2 text-sm">
          <span>
            {grid.unconfirmed
              ? "Couldn’t load the latest changes."
              : "A newer version of this spreadsheet is available."}
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              updateFromServer(props, grid);
            }}
          >
            Reload
          </Button>
        </div>
      ) : null}
      <div
        className="relative min-h-0 flex-1"
        id={gridId}
        role="tabpanel"
        aria-label={tabs.find((tab) => tab.id === active)?.name}
      >
        <div ref={host} className="absolute inset-0 overflow-hidden" />
        {!editor ? <OpeningGrid failed={failed} reopen={reopen} /> : null}
      </div>
      {grid.editToast}
      <SheetFooter props={props} grid={grid} gridId={gridId} />
    </main>
  );
}
