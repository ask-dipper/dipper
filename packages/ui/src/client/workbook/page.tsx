import type { Workbook } from "@dipper/core/browser";
import { CheckIcon, EyeIcon } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import type { Api } from "../api.ts";
import { beforePageChange } from "../navigation/router.tsx";
import { useDark } from "../theme/mode.ts";
import type { Editor, Focus } from "./editor.ts";
import { useReportOpenApp, type OpenApp } from "../data/open-app.ts";
import { workbookWriter, type SaveState } from "./save.ts";
import { SheetTabs, type SheetTab } from "./tabs.tsx";

interface PageProps {
  readonly title: string;
  readonly read: Api["getApp"];
  readonly app: string;
  readonly workbook: Workbook;
  readonly latest: number;
  readonly editable: boolean;
  readonly heading: ReactNode;
  readonly save: Api["editWorkbook"];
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

interface Display {
  readonly workbook: Workbook;
  readonly focus: Focus | undefined;
}

type GridProps = PageProps & Display & { readonly show: (next: Display) => void };

function useWorkbook(props: GridProps) {
  const { app, workbook, editable, save, focus } = props;
  const [state, setState] = useState<SaveState>({ status: "saved" });
  const [writer] = useState(() =>
    workbookWriter(workbook, async (revision, ops) => save(app, revision, ops), setState),
  );
  const grid = useGrid(app, editable, writer, focus);
  useSelectedCells(props, grid, writer);
  const { editor } = grid;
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
  }, [editable, editor, writer]);
  return { ...grid, state, retry: writer.retry, revision: writer.snapshot().revision };
}

function useSelectedCells(
  { app, title, read, show }: GridProps,
  { highlighted, editor }: ReturnType<typeof useGrid>,
  writer: ReturnType<typeof workbookWriter>,
) {
  const revision = writer.snapshot().revision;
  const pending = writer.pending();
  const open = useMemo<OpenApp>(
    () => ({
      app: { id: app, title },
      inputs: {},
      apply: () => undefined,
      workbook: {
        selection: highlighted
          ? { ...highlighted, revision, ...(pending ? { pending: true } : {}) }
          : undefined,
        refresh: () => {
          if (!editor || writer.pending() || editor.editing()) {
            return;
          }
          void read(app).then(
            (next) => {
              // Only adopt the command result over a clean, idle grid. Otherwise keep the
              // local change and let the ordinary revision conflict explain how to recover.
              if (!("workbook" in next) || next.workbook.revision <= writer.snapshot().revision) {
                return;
              }
              if (!writer.pending() && !editor.editing()) {
                show({ workbook: next.workbook, focus: editor.focus() });
              }
            },
            () => undefined,
          );
        },
      },
    }),
    [app, title, read, show, editor, writer, highlighted, pending, revision],
  );
  useReportOpenApp(open);
}

function useEditorTheme(editor: Editor | undefined) {
  const dark = useDark();
  useEffect(() => {
    editor?.dark(dark);
  }, [dark, editor]);
}

function useGrid(
  app: string,
  editable: boolean,
  writer: ReturnType<typeof workbookWriter>,
  focus: Focus | undefined,
) {
  const [highlighted, highlight] = useState<Focus | undefined>(focus);
  const workbook = writer.snapshot();
  const host = useRef<HTMLDivElement>(null);
  const [editor, setEditor] = useState<Editor>();
  const [failed, setFailed] = useState(false);
  const [tabs, setTabs] = useState<SheetTab[]>(workbook.sheets);
  const [active, setActive] = useState(workbook.sheets[0]?.id ?? "");
  useEditorTheme(editor);
  useEffect(() => {
    const element = host.current;
    if (!element) {
      return;
    }
    let current: Editor | undefined;
    let live = true;
    function selected(id: string, next: SheetTab[]) {
      setActive(id);
      setTabs(next);
    }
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
              focus,
              highlight,
              changed: writer.change,
              selected,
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
  }, [app, editable, writer, focus]);
  return { host, editor, failed, tabs, active, highlighted };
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
  const [display, show] = useState<Display>({ workbook: props.workbook, focus: undefined });
  return <SheetSurface key={display.workbook.revision} {...props} {...display} show={show} />;
}

function SheetSurface(props: GridProps): ReactNode {
  const gridId = useId();
  const { heading, editable, reopen } = props;
  const { host, editor, failed, tabs, active, state, retry, revision } = useWorkbook(props);
  return (
    <main
      data-app={props.app}
      className="flex h-[calc(100dvh-var(--chrome,0px))] min-w-0 flex-col overflow-hidden bg-card"
    >
      <div className="flex shrink-0 items-center justify-between gap-3 border-b px-4 py-3 sm:px-6">
        {heading}
        <span className="flex shrink-0 items-center gap-1.5 text-sm text-fg-2" role="status">
          <SaveStatus editable={editable} state={state} />
        </span>
      </div>
      {state.status === "failed" ? (
        <SaveProblem state={state} retry={retry} reopen={reopen} />
      ) : null}
      {state.status === "saved" && props.latest > revision ? (
        <div role="status" className="flex items-center gap-3 border-b px-4 py-2 text-sm">
          <span>A newer version of this spreadsheet is available.</span>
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
      <SheetTabs
        gridId={gridId}
        tabs={tabs}
        active={active}
        select={(id) => editor?.select(id)}
        add={editable ? editor?.add : undefined}
      />
    </main>
  );
}
