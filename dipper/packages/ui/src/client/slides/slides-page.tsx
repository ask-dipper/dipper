// Complete Slides working view: filmstrip rail, 16:9 canvas with direct editing, speaker notes,
// grid overview, visual QA badges, internal slide links, and full-screen presentation mode.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  ChevronDownIcon,
  ChevronUpIcon,
  CopyIcon,
  EyeIcon,
  EyeOffIcon,
  Trash2Icon,
} from "lucide-react";
import {
  buildSlidesPptx,
  checkSlideDeck,
  resolveWorkspaceLayouts,
  SLIDE_HEIGHT,
  SLIDE_WIDTH,
  STARTER_BRAND_THEMES,
  type BrandAsset,
  type CommentAnchor,
  type ImportedPptxDeck,
  type Slide,
  type SlideCommentThread,
  type SlideElement,
  type Slides,
  type WorkspaceSlideLibrary,
} from "@dipper/core/browser";
import { TextArea } from "../components/text-area.tsx";
import type { SlideDatasetTable } from "./slide-chart.tsx";
import type { SlideRenderContext } from "./slide-elements.tsx";
import { SlideCanvas } from "./slide-canvas.tsx";
import { PresentMode } from "./present-mode.tsx";
import { ElementFormatBar, FloatingInsertDock, SlidesToolbar } from "./slides-toolbar.tsx";
import { CommentsPanel } from "./comments-panel.tsx";
import { BrandStudioPanel } from "./brand-studio.tsx";
import {
  duplicateElementOnSlide,
  duplicateSlideAt,
  insertElementOnSlide,
  insertSlideAfter,
  mapSlide,
  moveSlideToIndex,
  patchElement,
} from "./deck-ops.ts";

export interface SlidesPageProps {
  readonly appId: string;
  readonly title: string;
  readonly heading?: ReactNode;
  readonly deck: Slides;
  readonly datasets?: Readonly<Record<string, SlideDatasetTable>> | undefined;
  readonly datasetsByPeriod?:
    Readonly<Record<string, Readonly<Record<string, SlideDatasetTable>>>> | undefined;
  readonly initialPeriod?: string | undefined;
  readonly assets?: Readonly<Record<string, BrandAsset>> | undefined;
  readonly editable?: boolean | undefined;
  readonly initialSlideId?: string | undefined;
  readonly initialShowQa?: boolean | undefined;
  readonly initialComments?: readonly SlideCommentThread[] | undefined;
  readonly initialCommentsOpen?: boolean | undefined;
  readonly initialBrandLibrary?: WorkspaceSlideLibrary | undefined;
  readonly initialBrandOpen?: boolean | undefined;
  readonly onChangeDeck?: ((next: Slides) => void) | undefined;
  readonly onChangeComments?: ((next: readonly SlideCommentThread[]) => void) | undefined;
  readonly onChangeBrandLibrary?: ((next: WorkspaceSlideLibrary) => void) | undefined;
  readonly onSendToDipper?:
    ((threads: readonly SlideCommentThread[], deck: Slides) => void) | undefined;
  readonly onExport?: ((format: "pdf" | "png" | "pptx", slideId: string) => void) | undefined;
  readonly onRunDipperComment?:
    ((thread: SlideCommentThread, deck: Slides) => { deck: Slides; summary: string }) | undefined;
}

function nudgeOffset(key: string, step: number): { dx: number; dy: number } | undefined {
  const map: Readonly<Record<string, { dx: number; dy: number }>> = {
    ArrowLeft: { dx: -step, dy: 0 },
    ArrowRight: { dx: step, dy: 0 },
    ArrowUp: { dx: 0, dy: -step },
    ArrowDown: { dx: 0, dy: step },
  };
  return map[key];
}

function isTypingTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")
  );
}

function useSlideNavigationKeys(
  enabled: boolean,
  slides: readonly Slide[],
  activeIndex: number,
  onSelect: (id: string) => void,
): void {
  useEffect(() => {
    if (!enabled || slides.length <= 1) {
      return undefined;
    }
    const onKey = (event: KeyboardEvent): void => {
      if (isTypingTarget(event.target)) {
        return;
      }
      if (event.key === "ArrowDown" || event.key === "PageDown") {
        event.preventDefault();
        const next = slides[Math.min(slides.length - 1, activeIndex + 1)];
        if (next !== undefined) {
          onSelect(next.id);
        }
      } else if (event.key === "ArrowUp" || event.key === "PageUp") {
        event.preventDefault();
        const prev = slides[Math.max(0, activeIndex - 1)];
        if (prev !== undefined) {
          onSelect(prev.id);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [activeIndex, enabled, onSelect, slides]);
}

function useKeyboardEditing(
  active: boolean,
  selected: SlideElement | undefined,
  onUpdate: (id: string, patch: Partial<SlideElement>) => void,
  onRemove: (id: string) => void,
  onClear: () => void,
): void {
  useEffect(() => {
    if (!active || selected === undefined) {
      return undefined;
    }
    const onKey = (event: KeyboardEvent): void => {
      if (isTypingTarget(event.target)) {
        return;
      }
      if (event.key === "Escape") {
        onClear();
      } else if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        onRemove(selected.id);
      } else {
        const delta = nudgeOffset(event.key, event.shiftKey ? 24 : 8);
        if (delta !== undefined) {
          event.preventDefault();
          const x = Math.max(0, Math.min(SLIDE_WIDTH - selected.at.w, selected.at.x + delta.dx));
          const y = Math.max(0, Math.min(SLIDE_HEIGHT - selected.at.h, selected.at.y + delta.dy));
          onUpdate(selected.id, { at: { ...selected.at, x, y } });
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [active, onClear, onRemove, onUpdate, selected]);
}

function FilmstripActions({
  slide,
  count,
  onToggleHidden,
  onDuplicate,
  onDelete,
}: {
  readonly slide: Slide;
  readonly count: number;
  readonly onToggleHidden: () => void;
  readonly onDuplicate: () => void;
  readonly onDelete: () => void;
}): ReactNode {
  return (
    <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100">
      <button
        type="button"
        aria-label={slide.hidden === true ? "Show slide" : "Hide slide"}
        onClick={onToggleHidden}
        className="rounded-md p-0.5 hover:bg-muted"
      >
        {slide.hidden === true ? <EyeOffIcon className="size-3" /> : <EyeIcon className="size-3" />}
      </button>
      <button
        type="button"
        aria-label="Duplicate slide"
        onClick={onDuplicate}
        className="rounded-md p-0.5 hover:bg-muted"
      >
        <CopyIcon className="size-3" />
      </button>
      {count > 1 ? (
        <button
          type="button"
          aria-label="Delete slide"
          onClick={onDelete}
          className="rounded-md p-0.5 text-destructive hover:bg-muted"
        >
          <Trash2Icon className="size-3" />
        </button>
      ) : null}
    </div>
  );
}

interface FilmstripItemProps {
  readonly slide: Slide;
  readonly index: number;
  readonly count: number;
  readonly isCurrent: boolean;
  readonly isDropTarget: boolean;
  readonly editable: boolean;
  readonly context: SlideRenderContext;
  readonly onSelect: () => void;
  readonly onDragStart: () => void;
  readonly onDragOver: () => void;
  readonly onDrop: () => void;
  readonly onDragEnd: () => void;
  readonly onToggleHidden: () => void;
  readonly onDuplicate: () => void;
  readonly onDelete: () => void;
}

function FilmstripThumb(props: FilmstripItemProps): ReactNode {
  const { slide, index, count, isCurrent, isDropTarget, editable, context } = props;
  const frameCls = isDropTarget
    ? "border-primary ring-2 ring-primary/30"
    : isCurrent
      ? "border-primary ring-2 ring-primary/20 shadow-card"
      : "border-border/70 hover:border-foreground/30";
  return (
    <div className="relative min-w-0 flex-1">
      <button
        type="button"
        onClick={props.onSelect}
        className={`block w-full overflow-hidden rounded-md border transition-all ${frameCls}`}
      >
        <SlideCanvas
          slide={slide}
          slideIndex={index}
          slideCount={count}
          context={context}
          className="pointer-events-none"
        />
      </button>
      {editable ? (
        <div className="absolute right-1 bottom-1 rounded-md bg-card/90 px-0.5 opacity-0 shadow-card transition-opacity group-hover:opacity-100">
          <FilmstripActions
            slide={slide}
            count={count}
            onToggleHidden={props.onToggleHidden}
            onDuplicate={props.onDuplicate}
            onDelete={props.onDelete}
          />
        </div>
      ) : null}
    </div>
  );
}

function FilmstripItem(props: FilmstripItemProps): ReactNode {
  const { slide, index, isCurrent, editable } = props;
  const rowCls = `group flex items-start gap-2 ${slide.hidden === true ? "opacity-45" : ""} ${editable ? "cursor-grab active:cursor-grabbing" : ""}`;
  const numCls = `w-4 shrink-0 pt-1 text-right text-caption tabular-nums ${isCurrent ? "font-semibold text-foreground" : "text-muted-foreground"}`;
  return (
    <div
      draggable={editable}
      onDragStart={props.onDragStart}
      onDragOver={(e) => {
        if (editable) {
          e.preventDefault();
          props.onDragOver();
        }
      }}
      onDrop={(e) => {
        if (editable) {
          e.preventDefault();
          props.onDrop();
        }
      }}
      onDragEnd={props.onDragEnd}
      className={rowCls}
    >
      <span className={numCls}>{String(index + 1)}</span>
      <FilmstripThumb {...props} />
    </div>
  );
}

function SpeakerNotesBar({
  notes,
  editable,
  open,
  onToggle,
  onChange,
}: {
  readonly notes: string;
  readonly editable: boolean;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly onChange: (next: string) => void;
}): ReactNode {
  return (
    <div className="border-t border-border bg-card">
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center justify-between px-4 py-1.5 text-caption font-medium text-fg-2 hover:bg-muted/40"
      >
        <span>Speaker notes</span>
        {open ? <ChevronDownIcon className="size-3.5" /> : <ChevronUpIcon className="size-3.5" />}
      </button>
      {open ? (
        <div className="px-4 pb-2.5">
          {editable ? (
            <TextArea
              aria-label="Speaker notes"
              value={notes}
              onChange={(event) => {
                onChange(event.target.value);
              }}
              placeholder="Add speaker notes for this slide..."
              rows={2}
              className="resize-none border-0 bg-transparent px-0 py-0.5 text-body text-fg-2"
            />
          ) : (
            <p className="text-body text-fg-2">{notes || "No speaker notes for this slide."}</p>
          )}
        </div>
      ) : null}
    </div>
  );
}

function SlideGridOverview({
  slides,
  context,
  onPick,
}: {
  readonly slides: readonly Slide[];
  readonly context: SlideRenderContext;
  readonly onPick: (slideId: string) => void;
}): ReactNode {
  return (
    <div className="grid flex-1 grid-cols-2 gap-4 overflow-y-auto p-6 lg:grid-cols-3">
      {slides.map((slide, index) => (
        <button
          key={slide.id}
          type="button"
          onClick={() => {
            onPick(slide.id);
          }}
          className="flex flex-col gap-1.5 rounded-card border border-border bg-card p-2 text-left hover:border-ring"
        >
          <SlideCanvas
            slide={slide}
            slideIndex={index}
            slideCount={slides.length}
            context={context}
            className="pointer-events-none"
          />
          <span className="truncate text-caption font-medium text-fg-2">
            {String(index + 1)}. {slide.title ?? slide.id}
          </span>
        </button>
      ))}
    </div>
  );
}

interface SlideStageProps {
  readonly activeSlide: Slide;
  readonly activeIndex: number;
  readonly slideCount: number;
  readonly selectedElement: SlideElement | undefined;
  readonly selectedId: string | null;
  readonly editable: boolean;
  readonly showQaBadges: boolean;
  readonly qaIssues: ReturnType<typeof checkSlideDeck>["issues"];
  readonly commentMode: boolean;
  readonly comments: readonly SlideCommentThread[];
  readonly activeCommentId: string | null;
  readonly onSelectComment: (id: string) => void;
  readonly onPinComment: (anchor: CommentAnchor) => void;
  readonly context: SlideRenderContext;
  readonly onSelect: (id: string | null) => void;
  readonly onUpdateElement: (id: string, patch: Partial<SlideElement>) => void;
  readonly onDuplicateElement: () => void;
  readonly onRemoveElement: (id: string) => void;
  readonly onAddElement: (kind: "text" | "number" | "shape" | "image") => void;
  readonly onAskDipper: () => void;
}

function SlideStage(props: SlideStageProps): ReactNode {
  const { activeSlide, selectedElement, editable } = props;
  return (
    <div className="relative flex min-h-0 flex-1 flex-col items-center justify-center p-6">
      {editable && selectedElement !== undefined && !props.commentMode ? (
        <div className="mb-3">
          <ElementFormatBar
            element={selectedElement}
            onUpdate={(patch) => {
              props.onUpdateElement(selectedElement.id, patch);
            }}
            onDuplicate={props.onDuplicateElement}
            onRemove={() => {
              props.onRemoveElement(selectedElement.id);
            }}
          />
        </div>
      ) : null}
      <div className="w-full max-w-5xl">
        <SlideCanvas
          slide={activeSlide}
          slideIndex={props.activeIndex}
          slideCount={props.slideCount}
          context={props.context}
          editable={editable && !props.commentMode}
          selectedId={props.selectedId}
          issues={props.qaIssues}
          showQaBadges={props.showQaBadges}
          commentMode={props.commentMode}
          comments={props.comments}
          activeCommentId={props.activeCommentId}
          onSelectComment={props.onSelectComment}
          onPinComment={props.onPinComment}
          onSelect={props.onSelect}
          onUpdateElement={props.onUpdateElement}
        />
      </div>
      {editable ? (
        <FloatingInsertDock
          commentMode={props.commentMode}
          onAddElement={props.onAddElement}
          onAskDipper={props.onAskDipper}
        />
      ) : null}
    </div>
  );
}

function SlidesHeader({
  title,
  count,
  heading,
}: {
  readonly title: string;
  readonly count: number;
  readonly heading?: ReactNode;
}): ReactNode {
  if (heading !== undefined) {
    return <div className="border-b border-border px-4 py-2.5">{heading}</div>;
  }
  return (
    <div className="flex items-center gap-2 border-b border-border bg-card px-4 py-2.5">
      <span className="text-title font-semibold text-foreground">{title}</span>
      <span className="rounded-chip bg-muted px-2 py-0.5 text-caption text-muted-foreground">
        {String(count)} slides
      </span>
    </div>
  );
}

interface SlideFilmstripProps {
  readonly slides: readonly Slide[];
  readonly activeId: string | undefined;
  readonly editable: boolean;
  readonly context: SlideRenderContext;
  readonly onSelect: (id: string) => void;
  readonly onReorder: (from: number, to: number) => void;
  readonly onToggleHidden: (id: string) => void;
  readonly onDuplicate: (index: number) => void;
  readonly onDelete: (slide: Slide, index: number) => void;
}

function useFilmstripDrag(onReorder: (from: number, to: number) => void) {
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);
  const reset = (): void => {
    setDragIndex(null);
    setOverIndex(null);
  };
  return {
    isDropTarget: (index: number) =>
      dragIndex !== null && overIndex === index && dragIndex !== index,
    onDragStart: (index: number) => {
      setDragIndex(index);
    },
    onDragOver: (index: number) => {
      setOverIndex(index);
    },
    onDrop: (index: number) => {
      if (dragIndex !== null && dragIndex !== index) {
        onReorder(dragIndex, index);
      }
      reset();
    },
    onDragEnd: reset,
  };
}

function SlideFilmstrip(props: SlideFilmstripProps): ReactNode {
  const drag = useFilmstripDrag(props.onReorder);
  return (
    <aside
      aria-label="Slide filmstrip"
      className="flex w-56 shrink-0 flex-col gap-2 overflow-y-auto border-r border-border bg-card/60 p-3"
    >
      {props.slides.map((slide, index) => (
        <FilmstripItem
          key={slide.id}
          slide={slide}
          index={index}
          count={props.slides.length}
          isCurrent={slide.id === props.activeId}
          isDropTarget={drag.isDropTarget(index)}
          editable={props.editable}
          context={props.context}
          onSelect={() => {
            props.onSelect(slide.id);
          }}
          onDragStart={() => {
            drag.onDragStart(index);
          }}
          onDragOver={() => {
            drag.onDragOver(index);
          }}
          onDrop={() => {
            drag.onDrop(index);
          }}
          onDragEnd={drag.onDragEnd}
          onToggleHidden={() => {
            props.onToggleHidden(slide.id);
          }}
          onDuplicate={() => {
            props.onDuplicate(index);
          }}
          onDelete={() => {
            props.onDelete(slide, index);
          }}
        />
      ))}
    </aside>
  );
}

const EMPTY_DATASETS: Readonly<Record<string, SlideDatasetTable>> = {};
const EMPTY_ASSETS: Readonly<Record<string, BrandAsset>> = {};
const DEFAULT_BRAND_LIBRARY: WorkspaceSlideLibrary = {
  version: 1,
  themes: [...STARTER_BRAND_THEMES],
  layouts: [],
};

function useControlledPanels(props: SlidesPageProps) {
  const { onChangeComments, onChangeBrandLibrary, initialComments, initialBrandLibrary } = props;
  const [localComments, setLocalComments] = useState<readonly SlideCommentThread[] | undefined>(
    undefined,
  );
  const [localBrand, setLocalBrand] = useState<WorkspaceSlideLibrary | undefined>(undefined);
  const comments = useMemo(
    () => localComments ?? initialComments ?? [],
    [initialComments, localComments],
  );
  const brandLibrary = localBrand ?? initialBrandLibrary ?? DEFAULT_BRAND_LIBRARY;

  const setComments = useCallback(
    (
      updater:
        | readonly SlideCommentThread[]
        | ((prev: readonly SlideCommentThread[]) => readonly SlideCommentThread[]),
    ) => {
      const next = typeof updater === "function" ? updater(comments) : updater;
      setLocalComments(next);
      onChangeComments?.(next);
    },
    [comments, onChangeComments],
  );
  const setBrandLibrary = useCallback(
    (next: WorkspaceSlideLibrary) => {
      setLocalBrand(next);
      onChangeBrandLibrary?.(next);
    },
    [onChangeBrandLibrary],
  );
  return { comments, setComments, brandLibrary, setBrandLibrary };
}

function useSlidePanelState(props: SlidesPageProps) {
  const [presenting, setPresenting] = useState(false);
  const [overview, setOverview] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const [showQaBadges, setShowQaBadges] = useState(props.initialShowQa === true);
  const [copiedLink, setCopiedLink] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(props.initialCommentsOpen === true);
  const [brandOpen, setBrandOpen] = useState(props.initialBrandOpen === true);
  const [commentMode, setCommentMode] = useState(false);
  const [activeCommentId, setActiveCommentId] = useState<string | null>(null);
  const [pendingAnchor, setPendingAnchor] = useState<CommentAnchor | null>(null);
  return {
    presenting,
    overview,
    notesOpen,
    showQaBadges,
    copiedLink,
    commentsOpen,
    brandOpen,
    commentMode,
    activeCommentId,
    pendingAnchor,
    setPresenting,
    setOverview,
    setNotesOpen,
    setShowQaBadges,
    setCopiedLink,
    setCommentsOpen,
    setBrandOpen,
    setCommentMode,
    setActiveCommentId,
    setPendingAnchor,
  };
}

function useElementMutations(
  activeSlide: Slide | undefined,
  commit: (updater: (current: Slides) => Slides) => void,
  setSelectedId: (id: string | null) => void,
) {
  const updateElement = useCallback(
    (elementId: string, patch: Partial<SlideElement>) => {
      if (activeSlide !== undefined) {
        commit((d) =>
          mapSlide(d, activeSlide.id, (s) => ({
            ...s,
            elements: s.elements.map((el) => (el.id === elementId ? patchElement(el, patch) : el)),
          })),
        );
      }
    },
    [activeSlide, commit],
  );
  const removeElement = useCallback(
    (elementId: string) => {
      if (activeSlide !== undefined) {
        commit((d) =>
          mapSlide(d, activeSlide.id, (s) => ({
            ...s,
            elements: s.elements.filter((el) => el.id !== elementId),
          })),
        );
        setSelectedId(null);
      }
    },
    [activeSlide, commit, setSelectedId],
  );
  return { updateElement, removeElement };
}

function useSlideEditor(props: SlidesPageProps) {
  const { onChangeDeck } = props;
  const [deck, setDeck] = useState<Slides>(props.deck);
  const [activeId, setActiveId] = useState<string>(
    () => props.initialSlideId ?? props.deck.slides[0]?.id ?? "s1",
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const controlled = useControlledPanels(props);
  const panels = useSlidePanelState(props);
  const commit = useCallback(
    (updater: (current: Slides) => Slides) => {
      setDeck((current) => {
        const next = updater(current);
        onChangeDeck?.(next);
        return next;
      });
    },
    [onChangeDeck],
  );
  const activeIndex = Math.max(
    0,
    deck.slides.findIndex((slide) => slide.id === activeId),
  );
  const activeSlide = deck.slides[activeIndex] ?? deck.slides[0];
  const selectedElement = activeSlide?.elements.find((item) => item.id === selectedId);
  const { updateElement, removeElement } = useElementMutations(activeSlide, commit, setSelectedId);
  const selectSlide = useCallback((id: string) => {
    setActiveId(id);
    setSelectedId(null);
  }, []);
  useSlideNavigationKeys(
    !panels.presenting && !panels.overview && selectedElement === undefined,
    deck.slides,
    activeIndex,
    selectSlide,
  );
  useKeyboardEditing(
    props.editable === true && !panels.presenting,
    selectedElement,
    updateElement,
    removeElement,
    () => {
      setSelectedId(null);
    },
  );
  return {
    deck,
    activeIndex,
    activeSlide,
    selectedId,
    selectedElement,
    ...controlled,
    ...panels,
    setActiveId,
    setSelectedId,
    commit,
    updateElement,
    removeElement,
  };
}

function duplicateSelected(state: ReturnType<typeof useSlideEditor>): void {
  if (state.activeSlide !== undefined && state.selectedElement !== undefined) {
    const { next, id } = duplicateElementOnSlide(
      state.deck,
      state.activeSlide,
      state.selectedElement,
    );
    state.commit(() => next);
    state.setSelectedId(id);
  }
}

function SlideStageHost({
  state,
  activeSlide,
  editable,
  context,
  qaIssues,
}: {
  readonly state: ReturnType<typeof useSlideEditor>;
  readonly activeSlide: Slide;
  readonly editable: boolean;
  readonly context: SlideRenderContext;
  readonly qaIssues: ReturnType<typeof checkSlideDeck>["issues"];
}): ReactNode {
  return (
    <SlideStage
      activeSlide={activeSlide}
      activeIndex={state.activeIndex}
      slideCount={state.deck.slides.length}
      selectedElement={state.selectedElement}
      selectedId={state.selectedId}
      editable={editable}
      showQaBadges={state.showQaBadges}
      qaIssues={qaIssues}
      commentMode={state.commentMode}
      comments={state.comments}
      activeCommentId={state.activeCommentId}
      onSelectComment={(id) => {
        state.setActiveCommentId(id);
        state.setCommentsOpen(true);
      }}
      onPinComment={(anchor) => {
        state.setPendingAnchor(anchor);
        state.setCommentsOpen(true);
        state.setCommentMode(false);
      }}
      context={context}
      onSelect={state.setSelectedId}
      onUpdateElement={state.updateElement}
      onDuplicateElement={() => {
        duplicateSelected(state);
      }}
      onRemoveElement={state.removeElement}
      onAddElement={(kind) => {
        const { next, id } = insertElementOnSlide(
          state.deck,
          activeSlide,
          kind,
          Object.keys(context.assets)[0],
        );
        state.commit(() => next);
        state.setSelectedId(id);
      }}
      onAskDipper={() => {
        state.setBrandOpen(false);
        toggleCommentOverlay(state);
      }}
    />
  );
}

function SlideMainPane({
  state,
  editable,
  context,
  qaIssues,
}: {
  readonly state: ReturnType<typeof useSlideEditor>;
  readonly editable: boolean;
  readonly context: SlideRenderContext;
  readonly qaIssues: ReturnType<typeof checkSlideDeck>["issues"];
}): ReactNode {
  const { deck, activeSlide } = state;
  return (
    <main className="flex min-w-0 flex-1 flex-col">
      {state.overview ? (
        <SlideGridOverview
          slides={deck.slides}
          context={context}
          onPick={(id) => {
            state.setActiveId(id);
            state.setOverview(false);
          }}
        />
      ) : activeSlide !== undefined ? (
        <SlideStageHost
          state={state}
          activeSlide={activeSlide}
          editable={editable}
          context={context}
          qaIssues={qaIssues}
        />
      ) : null}
      {activeSlide !== undefined && state.notesOpen ? (
        <SpeakerNotesBar
          notes={activeSlide.notes ?? ""}
          editable={editable}
          open={state.notesOpen}
          onToggle={() => {
            state.setNotesOpen((prev) => !prev);
          }}
          onChange={(notes) => {
            state.commit((d) => mapSlide(d, activeSlide.id, (s) => ({ ...s, notes })));
          }}
        />
      ) : null}
    </main>
  );
}

function defaultDipperReply(
  thread: SlideCommentThread,
  deck: Slides,
): { deck: Slides; summary: string } {
  const prompt = thread.messages[0]?.text.toLowerCase() ?? "";
  const slideId = thread.anchor.slideId;
  const targetIds =
    thread.anchor.kind === "element" ? [thread.anchor.elementId] : thread.anchor.elementIds;
  let summary = "Applied requested update in the shared draft.";
  const next = mapSlide(deck, slideId, (slide) => ({
    ...slide,
    elements: slide.elements.map((el) => {
      if (!targetIds.includes(el.id)) {
        return el;
      }
      if (el.kind === "chart" && prompt.includes("bar")) {
        summary = `Switched chart "${el.id}" to grouped bar view.`;
        return { ...el, chartType: el.chartType === "stacked_bar" ? "bar" : "stacked_bar" };
      }
      if (el.kind === "text" && (prompt.includes("tight") || prompt.includes("short"))) {
        summary = `Tightened copy on "${el.id}" for faster scanning.`;
        const trimmed = el.content
          .split("\n\n")
          .map((line) => line.slice(0, 76))
          .join("\n\n");
        return { ...el, content: trimmed };
      }
      return el;
    }),
  }));
  return { deck: next, summary };
}

function applyDipperBatch(
  targets: readonly SlideCommentThread[],
  state: ReturnType<typeof useSlideEditor>,
  runner: (thread: SlideCommentThread, deck: Slides) => { deck: Slides; summary: string },
): void {
  let workingDeck = state.deck;
  const replies = new Map<string, string>();
  for (const thread of targets) {
    const out = runner(thread, workingDeck);
    workingDeck = out.deck;
    replies.set(thread.id, out.summary);
  }
  state.commit(() => workingDeck);
  const now = new Date().toISOString();
  state.setComments((all) =>
    all.map((t) => {
      const text = replies.get(t.id);
      return text === undefined
        ? t
        : {
            ...t,
            status: "resolved",
            resolvedBy: "Dipper",
            resolvedAt: now,
            messages: [
              ...t.messages,
              {
                id: `m_${String(Date.now())}_${t.id}`,
                author: "Dipper",
                role: "dipper",
                text,
                at: now,
              },
            ],
          };
    }),
  );
}

function newThreadFor(
  appId: string,
  anchor: CommentAnchor,
  text: string,
  aimedAtDipper: boolean,
): SlideCommentThread {
  const now = new Date().toISOString();
  return {
    id: `c_${String(Date.now())}`,
    appId,
    anchor,
    status: "open",
    ...(aimedAtDipper ? { aimedAtDipper: true } : {}),
    createdAt: now,
    messages: [
      { id: `m_${String(Date.now())}`, author: "Maya Chen", role: "person", text, at: now },
    ],
  };
}

function appendReplyToThread(
  all: readonly SlideCommentThread[],
  threadId: string,
  text: string,
): SlideCommentThread[] {
  const now = new Date().toISOString();
  return all.map((t) =>
    t.id === threadId
      ? {
          ...t,
          messages: [
            ...t.messages,
            { id: `m_${String(Date.now())}`, author: "Maya Chen", role: "person", text, at: now },
          ],
        }
      : t,
  );
}

interface SlidesCommentsHostProps {
  readonly appId: string;
  readonly editable: boolean;
  readonly state: ReturnType<typeof useSlideEditor>;
  readonly onSendToDipper?:
    ((threads: readonly SlideCommentThread[], deck: Slides) => void) | undefined;
  readonly onRunDipperComment?:
    ((thread: SlideCommentThread, deck: Slides) => { deck: Slides; summary: string }) | undefined;
}

function toggleThreadResolve(
  all: readonly SlideCommentThread[],
  threadId: string,
): SlideCommentThread[] {
  return all.map((t) =>
    t.id === threadId ? { ...t, status: t.status === "open" ? "resolved" : "open" } : t,
  );
}

function SlidesCommentsHost(props: SlidesCommentsHostProps): ReactNode {
  const { appId, editable, state, onSendToDipper, onRunDipperComment } = props;
  if (!state.commentsOpen) {
    return null;
  }
  const runner = onRunDipperComment ?? defaultDipperReply;
  const runBatch = (targets: readonly SlideCommentThread[]): void => {
    if (onSendToDipper !== undefined) {
      onSendToDipper(targets, state.deck);
      return;
    }
    applyDipperBatch(targets, state, runner);
  };
  return (
    <CommentsPanel
      slides={state.deck.slides}
      activeSlideId={state.activeSlide?.id}
      comments={state.comments}
      activeCommentId={state.activeCommentId}
      pendingAnchor={state.pendingAnchor}
      editable={editable}
      onSelectThread={(thread) => {
        state.setActiveCommentId(thread.id);
        state.setActiveId(thread.anchor.slideId);
        state.setOverview(false);
      }}
      onCreateComment={(anchor, text, aimed) => {
        const thread = newThreadFor(appId, anchor, text, aimed);
        state.setComments((all) => [thread, ...all]);
        state.setActiveCommentId(thread.id);
        state.setPendingAnchor(null);
      }}
      onCancelPending={() => {
        state.setPendingAnchor(null);
      }}
      onReply={(threadId, text) => {
        state.setComments((all) => appendReplyToThread(all, threadId, text));
      }}
      onToggleResolve={(threadId) => {
        state.setComments((all) => toggleThreadResolve(all, threadId));
      }}
      onRunDipperThread={(threadId) => {
        const found = state.comments.find((t) => t.id === threadId);
        if (found !== undefined) {
          runBatch([found]);
        }
      }}
      onRunAllDipper={() => {
        runBatch(state.comments.filter((t) => t.status === "open" && t.aimedAtDipper === true));
      }}
      onClose={() => {
        state.setCommentsOpen(false);
        state.setCommentMode(false);
      }}
    />
  );
}

function addSlideWithLayout(state: ReturnType<typeof useSlideEditor>, layoutId: string): void {
  const { next, id } = insertSlideAfter(
    state.deck,
    state.activeIndex,
    layoutId,
    state.brandLibrary,
  );
  state.commit(() => next);
  state.setActiveId(id);
  state.setSelectedId(null);
  state.setOverview(false);
}

interface SlidesWorkspaceProps {
  readonly appId: string;
  readonly state: ReturnType<typeof useSlideEditor>;
  readonly editable: boolean;
  readonly context: SlideRenderContext;
  readonly qaIssues: ReturnType<typeof checkSlideDeck>["issues"];
  readonly onImportDeck: (imported: ImportedPptxDeck) => void;
  readonly onSendToDipper?:
    ((threads: readonly SlideCommentThread[], deck: Slides) => void) | undefined;
  readonly onRunDipperComment?:
    ((thread: SlideCommentThread, deck: Slides) => { deck: Slides; summary: string }) | undefined;
}

function SlideFilmstripHost({
  state,
  editable,
  context,
}: {
  readonly state: ReturnType<typeof useSlideEditor>;
  readonly editable: boolean;
  readonly context: SlideRenderContext;
}): ReactNode {
  const { deck, activeSlide } = state;
  return (
    <SlideFilmstrip
      slides={deck.slides}
      activeId={activeSlide?.id}
      editable={editable}
      context={context}
      onSelect={(id) => {
        state.setActiveId(id);
        state.setSelectedId(null);
        state.setOverview(false);
      }}
      onReorder={(from, to) => {
        state.commit((d) => moveSlideToIndex(d, from, to));
      }}
      onToggleHidden={(id) => {
        state.commit((d) => mapSlide(d, id, (s) => ({ ...s, hidden: !(s.hidden === true) })));
      }}
      onDuplicate={(index) => {
        const { next, id } = duplicateSlideAt(deck, index);
        state.commit(() => next);
        state.setActiveId(id);
      }}
      onDelete={(slide, index) => {
        state.commit((d) => ({ ...d, slides: d.slides.filter((s) => s.id !== slide.id) }));
        const fallback = deck.slides[Math.max(0, index - 1)];
        if (fallback !== undefined && slide.id === activeSlide?.id) {
          state.setActiveId(fallback.id);
        }
      }}
    />
  );
}

function SlidesWorkspace(props: SlidesWorkspaceProps): ReactNode {
  const { appId, state, editable, context, qaIssues, onImportDeck } = props;
  return (
    <div className="flex min-h-0 flex-1">
      <SlideFilmstripHost state={state} editable={editable} context={context} />
      <SlideMainPane state={state} editable={editable} context={context} qaIssues={qaIssues} />
      {state.brandOpen && editable ? (
        <BrandStudioPanel
          library={state.brandLibrary}
          activeTheme={state.deck.theme}
          activeSlide={state.activeSlide}
          onApplyTheme={(theme) => {
            state.commit((d) => ({ ...d, theme }));
          }}
          onChangeLibrary={state.setBrandLibrary}
          onAddSlideFromLayout={(layoutId) => {
            addSlideWithLayout(state, layoutId);
          }}
          onImportDeck={onImportDeck}
          onClose={() => {
            state.setBrandOpen(false);
          }}
        />
      ) : (
        <SlidesCommentsHost
          appId={appId}
          editable={editable}
          state={state}
          onSendToDipper={props.onSendToDipper}
          onRunDipperComment={props.onRunDipperComment}
        />
      )}
    </div>
  );
}

function toFrozenDatasets(
  datasets: Readonly<Record<string, SlideDatasetTable>>,
): Record<string, { columns: string[]; rows: Record<string, string | number>[] }> {
  const out: Record<string, { columns: string[]; rows: Record<string, string | number>[] }> = {};
  for (const [key, table] of Object.entries(datasets)) {
    out[key] = {
      columns: [...table.columns],
      rows: table.rows.map((row) => ({ ...row })),
    };
  }
  return out;
}

function toggledFreeze(
  current: Slides,
  liveDatasets: Readonly<Record<string, SlideDatasetTable>>,
  activePeriod: string | undefined,
): Slides {
  if (current.frozen !== undefined) {
    return {
      version: current.version,
      ...(current.theme === undefined ? {} : { theme: current.theme }),
      slides: current.slides,
    };
  }
  return {
    ...current,
    frozen: {
      at: new Date().toISOString().slice(0, 10),
      by: "editor",
      label: activePeriod ?? "Approved",
      datasets: toFrozenDatasets(liveDatasets),
    },
  };
}

function copySlideUrl(appId: string, state: ReturnType<typeof useSlideEditor>): void {
  const url = `${window.location.origin}/apps/${appId}?slide=${encodeURIComponent(state.activeSlide?.id ?? "s1")}`;
  navigator.clipboard.writeText(url).catch(() => undefined);
  state.setCopiedLink(true);
  setTimeout(() => {
    state.setCopiedLink(false);
  }, 1800);
}

function toggleCommentOverlay(state: ReturnType<typeof useSlideEditor>): void {
  const next = !state.commentMode;
  state.setCommentMode(next);
  if (next) {
    state.setCommentsOpen(true);
    state.setSelectedId(null);
  }
}

function toggleBrandStudio(state: ReturnType<typeof useSlideEditor>): void {
  const next = !state.brandOpen;
  state.setBrandOpen(next);
  if (next) {
    state.setCommentsOpen(false);
    state.setCommentMode(false);
  }
}

interface SlidesToolbarHostProps {
  readonly appId: string;
  readonly editable: boolean;
  readonly assets: Readonly<Record<string, BrandAsset>>;
  readonly liveDatasets: Readonly<Record<string, SlideDatasetTable>>;
  readonly periods: readonly string[];
  readonly activePeriod: string | undefined;
  readonly exportStatus: string | undefined;
  readonly onSelectPeriod: (period: string) => void;
  readonly onExport: (format: "pdf" | "png" | "pptx") => void;
  readonly state: ReturnType<typeof useSlideEditor>;
  readonly qaResult: ReturnType<typeof checkSlideDeck>;
}

function buildToolbarActions(props: SlidesToolbarHostProps) {
  const { state } = props;
  return {
    onToggleCommentMode: () => {
      state.setBrandOpen(false);
      toggleCommentOverlay(state);
    },
    onToggleBrand: () => {
      toggleBrandStudio(state);
    },
    onToggleFreeze: () => {
      state.commit((c) => toggledFreeze(c, props.liveDatasets, props.activePeriod));
    },
    onToggleNotes: () => {
      state.setNotesOpen((prev) => !prev);
    },
    onToggleOverview: () => {
      state.setOverview((prev) => !prev);
    },
    onPresent: () => {
      state.setPresenting(true);
    },
    onCopySlideLink: () => {
      copySlideUrl(props.appId, state);
    },
    onToggleQaBadges: () => {
      state.setShowQaBadges((prev) => !prev);
    },
    onAddSlide: (layoutId: string) => {
      addSlideWithLayout(state, layoutId);
    },
    onJumpToIssue: (slideId: string, elementId?: string) => {
      state.setActiveId(slideId);
      state.setOverview(false);
      state.setShowQaBadges(true);
      state.setSelectedId(elementId ?? null);
    },
  };
}

function SlidesToolbarHost(props: SlidesToolbarHostProps): ReactNode {
  const { state } = props;
  return (
    <SlidesToolbar
      editable={props.editable}
      overview={state.overview}
      notesOpen={state.notesOpen}
      qaResult={props.qaResult}
      showQaBadges={state.showQaBadges}
      copiedLink={state.copiedLink}
      commentMode={state.commentMode}
      openCommentCount={state.comments.filter((t) => t.status === "open").length}
      brandOpen={state.brandOpen}
      layouts={resolveWorkspaceLayouts(state.brandLibrary)}
      frozenLabel={state.deck.frozen?.label ?? state.deck.frozen?.at}
      periods={props.periods}
      activePeriod={props.activePeriod}
      exportStatus={props.exportStatus}
      onSelectPeriod={props.onSelectPeriod}
      onExport={props.onExport}
      {...buildToolbarActions(props)}
    />
  );
}

function resolveLiveDatasets(
  props: SlidesPageProps,
  activePeriod: string | undefined,
): Readonly<Record<string, SlideDatasetTable>> {
  const fromPeriod =
    activePeriod === undefined ? undefined : props.datasetsByPeriod?.[activePeriod];
  return fromPeriod ?? props.datasets ?? EMPTY_DATASETS;
}

function downloadPptxFile(
  appId: string,
  deck: Slides,
  datasets: Readonly<Record<string, SlideDatasetTable>>,
  assets: Readonly<Record<string, BrandAsset>>,
): void {
  const bytes = buildSlidesPptx(deck, datasets, assets);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], {
    type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${appId}.pptx`;
  link.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}

function runExportAction(
  props: SlidesPageProps,
  state: ReturnType<typeof useSlideEditor>,
  effectiveDatasets: Readonly<Record<string, SlideDatasetTable>>,
  assets: Readonly<Record<string, BrandAsset>>,
  format: "pdf" | "png" | "pptx",
  setExportStatus: (s: string | undefined) => void,
): void {
  const slideId = state.activeSlide?.id ?? "s1";
  if (props.onExport !== undefined) {
    props.onExport(format, slideId);
  } else if (format === "pptx") {
    downloadPptxFile(props.appId, state.deck, effectiveDatasets, assets);
  } else if (format === "pdf" && typeof window.print === "function") {
    window.print();
  }
  setExportStatus(
    format === "pptx" ? "PPTX downloaded" : format === "pdf" ? "PDF ready" : "PNG ready",
  );
  setTimeout(() => {
    setExportStatus(undefined);
  }, 2000);
}

function useSlidesData(props: SlidesPageProps, state: ReturnType<typeof useSlideEditor>) {
  const periods = useMemo(
    () => Object.keys(props.datasetsByPeriod ?? {}),
    [props.datasetsByPeriod],
  );
  const [activePeriod, setActivePeriod] = useState<string | undefined>(
    () => props.initialPeriod ?? periods[0],
  );
  const [importedDatasets, setImportedDatasets] = useState<
    Readonly<Record<string, SlideDatasetTable>>
  >({});
  const [importedAssets, setImportedAssets] = useState<Readonly<Record<string, BrandAsset>>>({});
  const liveDatasets = useMemo(
    () => ({ ...resolveLiveDatasets(props, activePeriod), ...importedDatasets }),
    [activePeriod, importedDatasets, props],
  );
  const assets = useMemo(
    () => ({ ...(props.assets ?? EMPTY_ASSETS), ...importedAssets }),
    [importedAssets, props.assets],
  );
  const effectiveDatasets = state.deck.frozen?.datasets ?? liveDatasets;
  const frozenLabel = state.deck.frozen?.label ?? state.deck.frozen?.at;
  const context = useMemo<SlideRenderContext>(
    () => ({ datasets: effectiveDatasets, assets, theme: state.deck.theme, frozenLabel }),
    [assets, effectiveDatasets, frozenLabel, state.deck.theme],
  );
  const qaResult = useMemo(
    () => checkSlideDeck(state.deck, new Set(Object.keys(effectiveDatasets))),
    [effectiveDatasets, state.deck],
  );
  return {
    periods,
    activePeriod,
    setActivePeriod,
    liveDatasets,
    effectiveDatasets,
    assets,
    context,
    qaResult,
    setImportedDatasets,
    setImportedAssets,
  };
}

function PresentModeHost({
  state,
  context,
}: {
  readonly state: ReturnType<typeof useSlideEditor>;
  readonly context: SlideRenderContext;
}): ReactNode {
  if (!state.presenting) {
    return null;
  }
  const visible = state.deck.slides.filter((slide) => slide.hidden !== true);
  const presentSlides = visible.length > 0 ? visible : state.deck.slides;
  const presentStart = Math.max(
    0,
    presentSlides.findIndex((slide) => slide.id === state.activeSlide?.id),
  );
  return (
    <PresentMode
      slides={presentSlides}
      initialIndex={presentStart}
      context={context}
      onExit={(finalIndex) => {
        const slide = presentSlides[finalIndex];
        if (slide !== undefined) {
          state.setActiveId(slide.id);
        }
        state.setPresenting(false);
      }}
    />
  );
}

export function SlidesPage(props: SlidesPageProps): ReactNode {
  const [exportStatus, setExportStatus] = useState<string | undefined>(undefined);
  const editable = props.editable === true;
  const state = useSlideEditor(props);
  const data = useSlidesData(props, state);
  const handleImportDeck = (imported: ImportedPptxDeck): void => {
    data.setImportedDatasets(imported.datasets);
    data.setImportedAssets(imported.assets);
    state.commit(() => imported.deck);
    state.setActiveId(imported.deck.slides[0]?.id ?? "");
    state.setSelectedId(null);
  };
  return (
    <div className="flex h-full min-h-[680px] flex-col bg-background text-foreground">
      <SlidesHeader title={props.title} count={state.deck.slides.length} heading={props.heading} />
      <SlidesToolbarHost
        appId={props.appId}
        editable={editable}
        assets={data.assets}
        liveDatasets={data.liveDatasets}
        periods={data.periods}
        activePeriod={data.activePeriod}
        exportStatus={exportStatus}
        onSelectPeriod={data.setActivePeriod}
        onExport={(format) => {
          runExportAction(
            props,
            state,
            data.effectiveDatasets,
            data.assets,
            format,
            setExportStatus,
          );
        }}
        state={state}
        qaResult={data.qaResult}
      />
      <SlidesWorkspace
        appId={props.appId}
        state={state}
        editable={editable}
        context={data.context}
        qaIssues={data.qaResult.issues}
        onImportDeck={handleImportDeck}
        onSendToDipper={props.onSendToDipper}
        onRunDipperComment={props.onRunDipperComment}
      />
      <PresentModeHost state={state} context={data.context} />
    </div>
  );
}
