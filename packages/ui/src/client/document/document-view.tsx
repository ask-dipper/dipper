// The Document app view (concept/documents.md): Notebook (inline editing), Reader (calm prose +
// section outline), and Present (focused slide view per section).
import type { DocumentFocus } from "@dipper/agent/browser";
import type { AppDocument, DocumentBlock } from "@dipper/core/browser";
import type { Editor } from "@tiptap/react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowUpRightIcon,
  BookOpenIcon,
  PanelsTopLeftIcon,
  PlusIcon,
  PresentationIcon,
  RotateCcwIcon,
  SparklesIcon,
  XIcon,
} from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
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
import { numberedIndexAt, outlineOf, sectionsOf, type OutlineEntry } from "./blocks.ts";
import { ReaderBlock } from "./block-body.tsx";
import type { BlockToolsProps, DocumentEditing } from "./block-tools.tsx";
import { DocumentEditor } from "./document-editor.tsx";
import { idOf } from "./document-schema.ts";
import { FromAppDialog } from "./from-app-dialog.tsx";
import { useDocumentEditor } from "./use-document-editor.ts";
import "./document.css";

export type DocumentViewMode = "notebook" | "reader" | "present";

export interface DocumentViewProps {
  readonly document: AppDocument;
  readonly mode?: DocumentViewMode | undefined;
  readonly onModeChange?: ((next: DocumentViewMode) => void) | undefined;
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

export function useDocumentMode(
  editable: boolean,
): [DocumentViewMode, (next: DocumentViewMode) => void] {
  const [preferred, setPreferred] = useState<DocumentViewMode>(editable ? "notebook" : "reader");
  const [wasEditable, setWasEditable] = useState(editable);
  if (wasEditable !== editable) {
    setWasEditable(editable);
    if (editable) {
      setPreferred("notebook");
    } else if (preferred === "notebook") {
      setPreferred("reader");
    }
  }
  const mode: DocumentViewMode = !editable && preferred === "notebook" ? "reader" : preferred;
  return [mode, setPreferred];
}

function useDismissMenu(
  openBlockId: string | undefined,
  close: (restoreFocus?: boolean) => void,
): void {
  useEffect(() => {
    if (openBlockId === undefined) {
      return undefined;
    }
    const onPointerDown = (event: MouseEvent): void => {
      if (
        event.target instanceof Element &&
        event.target.closest(".doc-menu,.doc-handles,.doc-composer-bar") === null
      ) {
        close();
      }
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        close(true);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [openBlockId, close]);
}

function isEditableField(target: EventTarget | null): boolean {
  if (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  ) {
    return true;
  }
  return false;
}

/** Whether the person is typing in a field or on the page itself, and not on one of its buttons. */
function isWriting(target: EventTarget | null): boolean {
  return (
    isEditableField(target) || (target instanceof Element && target.matches('[role="textbox"]'))
  );
}

/** Undo and redo act on the page from anywhere on it but a field, before the draft's own undo. */
function useDocumentHistoryKeys(notebook: boolean, editor: Editor): void {
  useLayoutEffect(() => {
    if (!notebook) {
      return undefined;
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (isEditableField(event.target)) {
        return;
      }
      const action = historyShortcut(event);
      const handled = action !== undefined && editor.commands[action]();
      if (handled) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [notebook, editor]);
}

function hasOpenOverlay(): boolean {
  return document.querySelector('[role="dialog"], [role="listbox"], [role="menu"]') !== null;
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
      if (isWriting(event.target) || hasOpenOverlay()) {
        return;
      }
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

/** Compact Notebook / Reader / Present switcher embedded in the app FilterBar. */
export function DocumentModeToggle({
  mode,
  editable,
  onSelect,
}: {
  readonly mode: DocumentViewMode;
  readonly editable: boolean;
  readonly onSelect: (mode: DocumentViewMode) => void;
}): ReactNode {
  return (
    <div className="doc-modes" role="group" aria-label="Document view mode" data-export-hidden>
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
  );
}

function Outline({ headings }: { readonly headings: readonly OutlineEntry[] }): ReactNode {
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
          onClick={(event) => {
            const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
            event.currentTarget
              .closest(".doc-shell")
              ?.querySelector(`[data-block="${CSS.escape(item.id)}"]`)
              ?.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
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
  onExit,
}: {
  readonly slide: number;
  readonly total: number;
  readonly title: string;
  readonly onChange: (next: number) => void;
  readonly onExit: () => void;
}): ReactNode {
  return (
    <div className="doc-present-nav" data-export-hidden>
      <span aria-live="polite" aria-atomic="true">
        {String(slide + 1)} / {String(total)} · {title}
      </span>
      <div className="flex items-center gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={onExit}>
          Exit
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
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

function NotebookComposerBar({
  canImport,
  canAsk,
  onAddBlock,
  onImport,
  onAsk,
}: {
  readonly canImport: boolean;
  readonly canAsk: boolean;
  readonly onAddBlock: () => void;
  readonly onImport: () => void;
  readonly onAsk: () => void;
}): ReactNode {
  return (
    <div className="doc-composer-bar" data-export-hidden>
      <button type="button" onClick={onAddBlock}>
        <PlusIcon aria-hidden="true" className="size-3.5" />
        Add block
      </button>
      {canImport ? (
        <button type="button" onClick={onImport}>
          <ArrowUpRightIcon aria-hidden="true" className="size-3.5" />
          From another app
        </button>
      ) : null}
      {canAsk ? (
        <button type="button" onClick={onAsk}>
          <SparklesIcon aria-hidden="true" className="size-3.5" />
          Ask Dipper
        </button>
      ) : null}
      <span className="doc-composer-hint">Type / for blocks, @ for live metrics</span>
    </div>
  );
}

function UndoNoticeBar({
  message,
  onUndo,
  onDismiss,
}: {
  readonly message: string;
  readonly onUndo: () => void;
  readonly onDismiss: () => void;
}): ReactNode {
  return (
    <div className="doc-undo-toast" role="status" aria-live="polite" data-export-hidden>
      <span>{message}</span>
      <button type="button" className="doc-undo-action" onClick={onUndo}>
        <RotateCcwIcon aria-hidden="true" className="size-3.5" />
        Undo
      </button>
      <button type="button" className="doc-ask-close" aria-label="Dismiss" onClick={onDismiss}>
        <XIcon aria-hidden="true" className="size-3.5" />
      </button>
    </div>
  );
}

interface DocumentPaperProps {
  readonly mode: DocumentViewMode;
  readonly title: string;
  readonly headings: readonly OutlineEntry[];
  readonly visible: readonly DocumentBlock[];
  readonly slideNav: ReactNode;
  /** The page to write on, in Notebook, in place of the blocks to read. */
  readonly notebook: ReactNode;
}

function NotebookPage(props: BlockToolsProps): ReactNode {
  const { editing, canAsk, canImport } = props;
  const { editor } = editing;
  const last = (): string => idOf(editor.state.doc.child(editor.state.doc.childCount - 1));
  return (
    <>
      <DocumentEditor {...props} />
      <NotebookComposerBar
        canImport={canImport}
        canAsk={canAsk}
        onAddBlock={() => {
          editing.openMenu(last(), "slash");
        }}
        onImport={() => {
          editing.openImport(last());
        }}
        onAsk={() => {
          editing.ask.open(last(), "insert");
        }}
      />
      {editing.undoNotice === undefined ? null : (
        <UndoNoticeBar
          message={editing.undoNotice}
          onUndo={() => {
            editor.commands.undo();
          }}
          onDismiss={editing.dismissUndoNotice}
        />
      )}
    </>
  );
}

function DocumentPaper(p: DocumentPaperProps): ReactNode {
  const showOpeningTitle =
    p.mode === "present" && p.visible.length > 0 && p.visible[0]?.type !== "heading";
  return (
    <article
      className="doc-shell"
      data-document-mode={p.mode}
      data-presenting={p.mode === "present" ? "true" : undefined}
    >
      {p.mode !== "present" ? <Outline headings={p.headings} /> : null}
      <div className="doc-blocks">
        {showOpeningTitle ? (
          <h2 className="doc-heading doc-heading-1 doc-present-title">{p.title}</h2>
        ) : null}
        {p.notebook ??
          p.visible.map((block, index) => (
            <ReaderBlock key={block.id} block={block} number={numberedIndexAt(p.visible, index)} />
          ))}
      </div>
      {p.slideNav}
    </article>
  );
}

function presentSlideNav(
  mode: DocumentViewMode,
  sections: readonly { readonly title: string }[],
  slide: number,
  fallbackTitle: string,
  onChange: (next: number) => void,
  onExit: () => void,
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
      onExit={onExit}
    />
  );
}

function DocumentWorkspace({
  notebookEdit,
  menus,
  paper,
  editing,
}: {
  readonly notebookEdit: SendOp | undefined;
  readonly menus: MenuControl | undefined;
  readonly paper: DocumentPaperProps;
  readonly editing: DocumentEditing;
}): ReactNode {
  return (
    <SharedScalesProvider>
      <DrawnProvider>
        <EditProvider value={notebookEdit}>
          <MenuProvider value={menus}>
            <div className="dipper-doc flex min-h-0 flex-1 flex-col">
              <div className="flex min-h-0 flex-1">
                <DocumentPaper {...paper} />
                <DockedMenu />
              </div>
              <FromAppDialog
                open={editing.importOpen}
                busy={editing.saving}
                onOpenChange={(open) => {
                  if (!open) {
                    editing.closeImport();
                  }
                }}
                onPick={editing.confirmImport}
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
  mode: DocumentViewMode,
  editable: boolean,
  setMode: (mode: DocumentViewMode) => void,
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
    slideNav: presentSlideNav(mode, sections, currentSlide, title, setSlide, exitPresent),
  };
}

export function DocumentView({
  document: doc,
  mode: controlledMode,
  onModeChange,
  edit,
  editBatch,
  onSetDocumentFocus,
}: DocumentViewProps): ReactNode {
  const { app, api } = usePage();
  const chat = usePageChat();
  const editable = edit !== undefined;
  const [localMode, setLocalMode] = useDocumentMode(editable);
  const mode = controlledMode ?? localMode;
  const setMode = onModeChange ?? setLocalMode;
  const notebook = editable && mode === "notebook";
  const editing = useDocumentEditor({
    app,
    serverBlocks: doc.blocks,
    edit,
    editBatch,
    ask: chat?.ask,
    onSetDocumentFocus,
  });
  const menus = useDocumentMenus(notebook, editing.blocks);
  const slides = useDocumentSlides(editing.blocks, app.title, mode, editable, setMode);
  useDocumentHistoryKeys(notebook, editing.editor);
  useDismissMenu(editing.menu?.blockId, editing.closeMenu);

  const paper: DocumentPaperProps = {
    mode,
    title: app.title,
    ...slides,
    notebook: notebook ? (
      <NotebookPage
        editing={editing}
        canAsk={chat !== undefined}
        canImport={api.listApps !== undefined && api.getApp !== undefined}
        onEditComponent={(id, title) => {
          menus?.open({ id, title, place: "dock" });
        }}
      />
    ) : undefined,
  };

  return (
    <DocumentWorkspace
      notebookEdit={notebook ? edit : undefined}
      menus={menus}
      paper={paper}
      editing={editing}
    />
  );
}
