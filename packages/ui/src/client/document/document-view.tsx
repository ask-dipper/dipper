// The Document app view (concept/documents.md): Notebook (inline editing), Reader (calm prose +
// section outline), and Present (focused slide view per section).
import type { DocumentFocus } from "@dipper/agent/browser";
import type { AppDocument, DocumentBlock } from "@dipper/core/browser";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  BookOpenIcon,
  PanelsTopLeftIcon,
  PresentationIcon,
} from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { DrawnProvider } from "../components/draw-in.tsx";
import {
  DockedMenu,
  MenuProvider,
  type MenuControl,
  type OpenMenu,
} from "../components/edit/menu.tsx";
import { SharedScalesProvider } from "../components/shared-scales.tsx";
import { EditProvider, type SendBatch, type SendOp } from "../data/app-edit.ts";
import { usePage } from "../page.ts";
import { usePageChat } from "../page-chat.ts";
import { historyShortcut } from "./block-history.ts";
import {
  blocksToMarkdown,
  numberedIndexAt,
  outlineOf,
  sectionsOf,
  type OutlineEntry,
} from "./blocks.ts";
import { BlockRow } from "./block-row.tsx";
import { FromAppDialog } from "./from-app-dialog.tsx";
import { useDocumentActions, type DocumentActions } from "./use-document-actions.ts";
import "./document.css";

type ViewMode = "notebook" | "reader" | "present";

export interface DocumentViewProps {
  readonly document: AppDocument;
  readonly edit?: SendOp | undefined;
  readonly editBatch?: SendBatch | undefined;
  readonly onSetDocumentFocus?: ((focus: DocumentFocus | undefined) => void) | undefined;
}

function useDocumentMenus(
  editing: boolean,
  blocks: readonly DocumentBlock[],
): MenuControl | undefined {
  const [opened, open] = useState<OpenMenu>();
  const componentIds = useMemo(
    () =>
      new Set(blocks.flatMap((block) => (block.type === "component" ? [block.component.id] : []))),
    [blocks],
  );
  if (opened !== undefined && (!editing || !componentIds.has(opened.id))) {
    open(undefined);
  }
  return useMemo(() => (editing ? { opened, open } : undefined), [editing, opened]);
}

function useViewMode(editable: boolean): [ViewMode, (next: ViewMode) => void] {
  const [preferred, setPreferred] = useState<ViewMode>(editable ? "notebook" : "reader");
  const [wasEditable, setWasEditable] = useState(editable);
  if (wasEditable !== editable) {
    setWasEditable(editable);
    if (editable) {
      setPreferred("notebook");
    } else if (preferred === "notebook") {
      setPreferred("reader");
    }
  }
  const mode: ViewMode = !editable && preferred === "notebook" ? "reader" : preferred;
  return [mode, setPreferred];
}

function useDismissMenu(open: boolean, close: () => void): void {
  useEffect(() => {
    if (!open) {
      return undefined;
    }
    const onPointerDown = (event: MouseEvent): void => {
      if (
        event.target instanceof Element &&
        event.target.closest(".doc-menu,.doc-handles") === null
      ) {
        close();
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
    };
  }, [open, close]);
}

const DISMISS_ALL_KEYS = new Set(["Escape", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]);

function useAllSelectedKeys(
  active: boolean,
  blocks: readonly DocumentBlock[],
  onClearAll: () => void,
  onDismiss: () => void,
): void {
  useEffect(() => {
    if (!active) {
      return undefined;
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "a") {
        event.preventDefault();
      } else if (event.key === "Backspace" || event.key === "Delete") {
        event.preventDefault();
        onDismiss();
        onClearAll();
      } else if (DISMISS_ALL_KEYS.has(event.key)) {
        event.preventDefault();
        onDismiss();
      }
    };
    const onCopy = (event: ClipboardEvent): void => {
      event.preventDefault();
      event.clipboardData?.setData("text/plain", blocksToMarkdown(blocks));
    };
    const onCut = (event: ClipboardEvent): void => {
      event.preventDefault();
      event.clipboardData?.setData("text/plain", blocksToMarkdown(blocks));
      onDismiss();
      onClearAll();
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("copy", onCopy);
    window.addEventListener("cut", onCut);
    window.addEventListener("mousedown", onDismiss);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("copy", onCopy);
      window.removeEventListener("cut", onCut);
      window.removeEventListener("mousedown", onDismiss);
    };
  }, [active, blocks, onClearAll, onDismiss]);
}

function useSelectAllDocument(
  notebook: boolean,
  blocks: readonly DocumentBlock[],
  onClearAll: () => void,
): { readonly allSelected: boolean; readonly selectAll: () => void } {
  const [selected, setSelected] = useState(false);
  const dismiss = useCallback(() => {
    setSelected(false);
  }, []);
  const selectAll = useCallback(() => {
    setSelected(true);
  }, []);
  const active = notebook && selected;
  useAllSelectedKeys(active, blocks, onClearAll, dismiss);
  return { allSelected: active, selectAll };
}

function isEditableField(target: EventTarget | null): boolean {
  if (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  ) {
    return true;
  }
  return target instanceof Element && target.closest(".doc-writing") !== null;
}

function useDocumentHistoryKeys(
  notebook: boolean,
  onUndo: () => boolean,
  onRedo: () => boolean,
): void {
  useEffect(() => {
    if (!notebook) {
      return undefined;
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (isEditableField(event.target)) {
        return;
      }
      const action = historyShortcut(event);
      const handled = action === "undo" ? onUndo() : action === "redo" ? onRedo() : false;
      if (handled) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [notebook, onUndo, onRedo]);
}

function usePresentKeys(
  active: boolean,
  slideCount: number,
  setSlide: (updater: (current: number) => number) => void,
  exit: () => void,
): void {
  useEffect(() => {
    if (!active) {
      return undefined;
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "ArrowRight" || event.key === "PageDown") {
        event.preventDefault();
        setSlide((current) => Math.min(slideCount - 1, current + 1));
      } else if (event.key === "ArrowLeft" || event.key === "PageUp") {
        event.preventDefault();
        setSlide((current) => Math.max(0, current - 1));
      } else if (event.key === "Escape") {
        event.preventDefault();
        exit();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [active, slideCount, setSlide, exit]);
}

function ModeBar({
  mode,
  editable,
  onSelect,
}: {
  readonly mode: ViewMode;
  readonly editable: boolean;
  readonly onSelect: (mode: ViewMode) => void;
}): ReactNode {
  return (
    <div className="doc-toolbar" data-export-hidden>
      <div className="doc-modes" role="group" aria-label="Document view mode">
        {editable ? (
          <button
            type="button"
            aria-pressed={mode === "notebook"}
            onClick={() => {
              onSelect("notebook");
            }}
          >
            <PanelsTopLeftIcon aria-hidden="true" className="size-3.5" />
            Notebook
          </button>
        ) : null}
        <button
          type="button"
          aria-pressed={mode === "reader"}
          onClick={() => {
            onSelect("reader");
          }}
        >
          <BookOpenIcon aria-hidden="true" className="size-3.5" />
          Reader
        </button>
        <button
          type="button"
          aria-pressed={mode === "present"}
          onClick={() => {
            onSelect("present");
          }}
        >
          <PresentationIcon aria-hidden="true" className="size-3.5" />
          Present
        </button>
      </div>
    </div>
  );
}

function Outline({
  headings,
  uid,
}: {
  readonly headings: readonly OutlineEntry[];
  readonly uid: string;
}): ReactNode {
  if (headings.length === 0) {
    return null;
  }
  const minLevel = Math.min(...headings.map((item) => item.level));
  return (
    <nav className="doc-outline" aria-label="Document outline">
      <span className="doc-outline-title">On this page</span>
      {headings.map((item) => (
        <button
          key={item.id}
          type="button"
          data-depth={String(Math.max(0, item.level - minLevel))}
          onClick={() => {
            document
              .getElementById(`${uid}-${item.id}`)
              ?.scrollIntoView({ behavior: "smooth", block: "start" });
          }}
        >
          {item.title}
        </button>
      ))}
    </nav>
  );
}

function PresentNav({
  slide,
  total,
  title,
  onChange,
}: {
  readonly slide: number;
  readonly total: number;
  readonly title: string;
  readonly onChange: (next: number) => void;
}): ReactNode {
  return (
    <div className="doc-present-nav" data-export-hidden>
      <span>
        {String(slide + 1)} / {String(total)} · {title}
      </span>
      <div className="flex items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={slide === 0}
          onClick={() => {
            onChange(slide - 1);
          }}
        >
          <ArrowLeftIcon aria-hidden="true" className="size-4" />
          Previous
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={slide >= total - 1}
          onClick={() => {
            onChange(slide + 1);
          }}
        >
          Next
          <ArrowRightIcon aria-hidden="true" className="size-4" />
        </Button>
      </div>
    </div>
  );
}

function isSingleBlankText(blocks: readonly DocumentBlock[]): boolean {
  const first = blocks[0];
  return blocks.length === 1 && first?.type === "text" && first.text === "";
}

interface DocumentPaperProps {
  readonly mode: ViewMode;
  readonly notebook: boolean;
  readonly allSelected: boolean;
  readonly canAsk: boolean;
  readonly canImport: boolean;
  readonly uid: string;
  readonly headings: readonly OutlineEntry[];
  readonly visible: readonly DocumentBlock[];
  readonly blank: boolean;
  readonly actions: DocumentActions;
  readonly onSelectAllBlocks: () => void;
  readonly onEditComponent: (componentId: string, title: string) => void;
  readonly slideNav: ReactNode;
}

function DocumentBlockItem({
  paper: p,
  block,
  index,
}: {
  readonly paper: DocumentPaperProps;
  readonly block: DocumentBlock;
  readonly index: number;
}): ReactNode {
  const { actions } = p;
  return (
    <BlockRow
      block={block}
      index={index}
      total={p.visible.length}
      epoch={actions.epoch}
      listNumber={block.type === "numbered" ? numberedIndexAt(p.visible, index) : undefined}
      domId={`${p.uid}-${block.id}`}
      notebook={p.notebook}
      showPlaceholder={p.blank && index === 0}
      canAsk={p.canAsk}
      canImport={p.canImport}
      menu={actions.menu}
      drag={actions.drag}
      askTarget={actions.askTarget}
      onOpenMenu={actions.openMenu}
      onCloseMenu={actions.closeMenu}
      onSlashPick={actions.slashPick}
      onAskBlock={actions.openAskOnBlock}
      onSubmitAsk={actions.submitAsk}
      onCancelAsk={actions.closeAsk}
      onEditComponent={p.onEditComponent}
      onTransform={actions.transformAt}
      onUnwrap={actions.unwrapAt}
      onCommitText={actions.commitText}
      onCommitAside={actions.commitAside}
      onCommitMetricText={actions.commitMetricText}
      onCommitMetricAside={actions.commitMetricAside}
      onEnter={actions.splitEnter}
      onRemoveEmpty={actions.removeAt}
      onSelectAllBlocks={p.onSelectAllBlocks}
      onUndo={(blockId, dirtyText) =>
        actions.undo(dirtyText === undefined ? undefined : { blockId, text: dirtyText })
      }
      onRedo={actions.redo}
      onDuplicate={actions.duplicateAt}
      onMove={actions.moveBlock}
      onDelete={actions.removeAt}
      onDragStart={actions.startDrag}
      onDragOver={actions.dragOver}
      onDrop={actions.dropAt}
      onDragEnd={actions.endDrag}
    />
  );
}

function DocumentPaper(p: DocumentPaperProps): ReactNode {
  return (
    <article
      className="doc-shell"
      data-document-mode={p.mode}
      data-presenting={p.mode === "present" ? "true" : undefined}
      data-all-selected={p.allSelected ? "true" : undefined}
    >
      {p.mode !== "present" ? <Outline headings={p.headings} uid={p.uid} /> : null}
      <div className="doc-blocks">
        {p.visible.map((block, index) => (
          <DocumentBlockItem key={block.id} paper={p} block={block} index={index} />
        ))}
      </div>
      {p.slideNav}
    </article>
  );
}

function presentSlideNav(
  mode: ViewMode,
  sections: readonly { readonly title: string }[],
  slide: number,
  fallbackTitle: string,
  onChange: (next: number) => void,
): ReactNode {
  if (mode !== "present" || sections.length === 0) {
    return null;
  }
  return (
    <PresentNav
      slide={slide}
      total={sections.length}
      title={sections[slide]?.title ?? fallbackTitle}
      onChange={onChange}
    />
  );
}

function DocumentWorkspace({
  mode,
  editable,
  notebookEdit,
  menus,
  onSelectMode,
  paper,
  actions,
}: {
  readonly mode: ViewMode;
  readonly editable: boolean;
  readonly notebookEdit: SendOp | undefined;
  readonly menus: MenuControl | undefined;
  readonly onSelectMode: (mode: ViewMode) => void;
  readonly paper: DocumentPaperProps;
  readonly actions: DocumentActions;
}): ReactNode {
  return (
    <SharedScalesProvider>
      <DrawnProvider>
        <EditProvider value={notebookEdit}>
          <MenuProvider value={menus}>
            <div className="dipper-doc flex min-h-0 flex-1 flex-col">
              <ModeBar mode={mode} editable={editable} onSelect={onSelectMode} />
              <div className="flex min-h-0 flex-1">
                <DocumentPaper {...paper} />
                <DockedMenu />
              </div>
              <FromAppDialog
                open={actions.importOpen}
                busy={actions.importing}
                onOpenChange={(open) => {
                  if (!open) {
                    actions.closeImport();
                  }
                }}
                onPick={actions.confirmImport}
              />
            </div>
          </MenuProvider>
        </EditProvider>
      </DrawnProvider>
    </SharedScalesProvider>
  );
}

function useDocumentSlides(
  blocks: readonly DocumentBlock[],
  title: string,
  mode: ViewMode,
  editable: boolean,
  setMode: (mode: ViewMode) => void,
) {
  const [slide, setSlide] = useState(0);
  const headings = useMemo(() => outlineOf(blocks), [blocks]);
  const sections = useMemo(() => sectionsOf(blocks, title), [blocks, title]);
  const currentSlide = Math.min(slide, Math.max(0, sections.length - 1));
  const exitPresent = useCallback(() => {
    setMode(editable ? "notebook" : "reader");
  }, [editable, setMode]);
  usePresentKeys(mode === "present", sections.length, setSlide, exitPresent);
  return {
    headings,
    visible: mode === "present" ? (sections[currentSlide]?.blocks ?? []) : blocks,
    slideNav: presentSlideNav(mode, sections, currentSlide, title, setSlide),
  };
}

export function DocumentView({
  document: doc,
  edit,
  editBatch,
  onSetDocumentFocus,
}: DocumentViewProps): ReactNode {
  const { app, api } = usePage();
  const chat = usePageChat();
  const uid = useId();
  const editable = edit !== undefined;
  const [mode, setMode] = useViewMode(editable);
  const notebook = editable && mode === "notebook";
  const actions = useDocumentActions({
    app,
    serverBlocks: doc.blocks,
    uid,
    edit,
    editBatch,
    ask: chat?.ask,
    onSetDocumentFocus,
  });
  const menus = useDocumentMenus(notebook, actions.blocks);
  const slides = useDocumentSlides(actions.blocks, app.title, mode, editable, setMode);
  const { allSelected, selectAll } = useSelectAllDocument(
    notebook,
    actions.blocks,
    actions.clearAll,
  );
  useDocumentHistoryKeys(notebook, actions.undo, actions.redo);
  useDismissMenu(actions.menu !== undefined, actions.closeMenu);

  const paper: DocumentPaperProps = {
    mode,
    notebook,
    allSelected,
    canAsk: chat !== undefined,
    canImport: api.listApps !== undefined && api.getApp !== undefined,
    uid,
    ...slides,
    blank: isSingleBlankText(actions.blocks),
    actions,
    onSelectAllBlocks: selectAll,
    onEditComponent: (id, title) => {
      menus?.open({ id, title, place: "dock" });
    },
  };

  return (
    <DocumentWorkspace
      mode={mode}
      editable={editable}
      notebookEdit={notebook ? edit : undefined}
      menus={menus}
      onSelectMode={setMode}
      paper={paper}
      actions={actions}
    />
  );
}
