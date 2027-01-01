// Complete Slides working view: filmstrip rail, 16:9 canvas with direct editing, speaker notes,
// grid overview, visual QA badges, internal slide links, and full-screen presentation mode.
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  ChevronDownIcon,
  ChevronUpIcon,
  CopyIcon,
  EyeIcon,
  EyeOffIcon,
  Trash2Icon,
} from "lucide-react";
import {
  checkSlideDeck,
  resolveWorkspaceLayouts,
  SLIDE_HEIGHT,
  SLIDE_WIDTH,
  EMPTY_SLIDE_LIBRARY,
  inputsToSearch,
  type App,
  type CommentAnchor,
  type Slide,
  type SlideCheckIssue,
  type SlideCommentThread,
  type SlideElement,
  type SlideImage,
  type Slides,
  type WorkspaceSlideLibrary,
} from "@dipper/core/browser";
import type { AppApi, Inputs } from "../api.ts";
import { FilterBar } from "../app-view/filter-bar.tsx";
import { useAppPage } from "../app-view/app-view.tsx";
import { DrawnProvider } from "../components/draw-in.tsx";
import { pageAsOf } from "../data/as-of.ts";
import { dayOf } from "../data/when.ts";
import type { ChangeInput } from "../data/use-inputs.ts";
import { CoverageProvider } from "../inputs/coverage.tsx";
import { PageProvider, type Page } from "../page.ts";
import type { Setting } from "../states/opening.tsx";
import { useDark } from "../theme/mode.ts";
import { Problem } from "../states/problem.tsx";
import { TextArea } from "../components/text-area.tsx";
import type { SlideImages } from "./slide-images.ts";
import type { SlideRenderContext } from "./slide-elements.tsx";
import { SlideCanvas } from "./slide-canvas.tsx";
import { PresentMode } from "./present-mode.tsx";
import { ElementFormatBar, FloatingInsertDock, SlidesToolbar } from "./slides-toolbar.tsx";
import { CommentsPanel } from "./comments-panel.tsx";
import type { BrandChange } from "./brand-change.ts";
import { BrandStudioPanel } from "./brand-studio.tsx";
import type { DeckComments } from "./deck-comments.ts";
import { useDeckEdits, type SaveDeckEdits } from "./use-deck-edits.ts";
import { errorMessage } from "../data/load.ts";
import {
  duplicateElementOnSlide,
  duplicateSlideAt,
  insertElementOnSlide,
  insertSlideAfter,
  mapSlide,
  moveSlideToIndex,
  patchElement,
} from "./deck-ops.ts";

type ExportFormat = "pdf" | "png" | "pptx";

export interface SlidesPageProps extends Setting {
  readonly app: App & { readonly slides: Slides };
  readonly title: string;
  readonly heading?: ReactNode;
  /** The reads its components and inputs make, as a dashboard's. */
  readonly api: AppApi;
  readonly inputs: Inputs;
  readonly onChangeInput: ChangeInput;
  readonly images: SlideImages;
  readonly editable?: boolean | undefined;
  readonly initialSlideId?: string | undefined;
  readonly initialShowQa?: boolean | undefined;
  readonly comments: DeckComments;
  readonly initialCommentsOpen?: boolean | undefined;
  readonly initialBrandLibrary?: WorkspaceSlideLibrary | undefined;
  readonly initialBrandOpen?: boolean | undefined;
  /** Saves hand edits. Without it they stay on the page. */
  readonly onSaveEdits?: SaveDeckEdits | undefined;
  /** Keeps a picture for the deck, or rejects with why it can't. */
  readonly onAddImage?: ((file: File) => Promise<SlideImage>) | undefined;
  /** Puts a PowerPoint file's slides in place of the deck's, and returns the first one's id. */
  readonly onImportDeck?: ((file: File) => Promise<string | undefined>) | undefined;
  /** Makes the change to the newest library and returns it, or rejects with why it can't. */
  readonly onChangeBrandLibrary?:
    ((change: BrandChange) => Promise<WorkspaceSlideLibrary>) | undefined;
  readonly onSendToDipper?:
    ((threads: readonly SlideCommentThread[], deck: Slides) => void) | undefined;
  /** Downloads the file, or rejects with why it couldn't. Unset where the deck has no file. */
  readonly onExport?: ((format: ExportFormat, slideId: string) => Promise<void>) | undefined;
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

/** A slide drawn small, to look at and not to use. */
function SlideThumb({
  slide,
  index,
  count,
  context,
}: {
  readonly slide: Slide;
  readonly index: number;
  readonly count: number;
  readonly context: SlideRenderContext;
}): ReactNode {
  return (
    <div inert>
      <SlideCanvas slide={slide} slideIndex={index} slideCount={count} context={context} />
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
      <div className={`overflow-hidden rounded-md border transition-all ${frameCls}`}>
        <SlideThumb slide={slide} index={index} count={count} context={context} />
      </div>
      <button
        type="button"
        aria-label={`Slide ${String(index + 1)}`}
        aria-current={isCurrent ? true : undefined}
        onClick={props.onSelect}
        className="absolute inset-0 rounded-md"
      />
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
        <div
          key={slide.id}
          className="relative flex flex-col gap-1.5 rounded-card border border-border bg-card p-2 hover:border-ring"
        >
          <SlideThumb slide={slide} index={index} count={slides.length} context={context} />
          <button
            type="button"
            onClick={() => {
              onPick(slide.id);
            }}
            className="truncate text-left text-caption font-medium text-fg-2 after:absolute after:inset-0"
          >
            {String(index + 1)}. {slide.title ?? slide.id}
          </button>
        </div>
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
  readonly qaIssues: readonly SlideCheckIssue[];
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
  readonly onAddElement: (kind: "text" | "shape") => void;
  readonly onAddImage?: ((file: File) => void) | undefined;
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
          onAddImage={props.onAddImage}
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
  problem,
}: {
  readonly title: string;
  readonly count: number;
  readonly heading?: ReactNode;
  readonly problem?: string | undefined;
}): ReactNode {
  const bar = heading === undefined ? <DeckTitle title={title} count={count} /> : heading;
  return (
    <>
      <div className="border-b border-border px-4 py-2.5">{bar}</div>
      <Problem text={problem} className="px-4 py-2" />
    </>
  );
}

function DeckTitle({
  title,
  count,
}: {
  readonly title: string;
  readonly count: number;
}): ReactNode {
  return (
    <div className="flex items-center gap-2">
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

function useBrandLibrary({
  initialBrandLibrary,
  onChangeBrandLibrary,
}: Pick<SlidesPageProps, "initialBrandLibrary" | "onChangeBrandLibrary">) {
  const [saved, setSaved] = useState<WorkspaceSlideLibrary>();
  const [waiting, setWaiting] = useState<readonly BrandChange[]>([]);
  const [brandProblem, setBrandProblem] = useState<string>();
  const last = useRef<Promise<void>>(Promise.resolve());
  const changeBrandLibrary = useCallback(
    (change: BrandChange) => {
      setWaiting((now) => [...now, change]);
      setBrandProblem(undefined);
      if (onChangeBrandLibrary === undefined) {
        return;
      }
      // One at a time, so each change starts from what the one before it saved.
      last.current = last.current
        .then(async () => onChangeBrandLibrary(change))
        .then(setSaved)
        // A change the server refuses, as from someone who isn't an admin, goes back.
        .catch((error: unknown) => {
          setBrandProblem(errorMessage(error));
        })
        .finally(() => {
          setWaiting((now) => now.filter((each) => each !== change));
        });
    },
    [onChangeBrandLibrary],
  );
  const read = saved ?? initialBrandLibrary ?? EMPTY_SLIDE_LIBRARY;
  return {
    brandLibrary: waiting.reduce((library, change) => change(library), read),
    brandProblem,
    changeBrandLibrary,
  };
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
  const { deck, commit, send } = useDeckEdits(props.app.slides, props.onSaveEdits);
  const [activeId, setActiveId] = useState<string>(
    () => props.initialSlideId ?? props.app.slides.slides[0]?.id ?? "s1",
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const brand = useBrandLibrary(props);
  const panels = useSlidePanelState(props);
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
    comments: props.comments.threads,
    ...brand,
    ...panels,
    setActiveId,
    setSelectedId,
    commit,
    send,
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

function addElement(
  state: ReturnType<typeof useSlideEditor>,
  slide: Slide,
  added: "text" | "shape" | SlideImage,
): void {
  let newId: string | null = null;
  // The deck may have changed since a picture was picked, so the id comes from the one edited.
  state.commit((deck) => {
    const { next, id } = insertElementOnSlide(deck, slide, added);
    newId = id;
    return next;
  });
  state.setSelectedId(newId);
}

function SlideStageHost({
  state,
  activeSlide,
  editable,
  context,
  qaIssues,
  onAddImage,
}: {
  readonly onAddImage?: ((file: File) => void) | undefined;
  readonly state: ReturnType<typeof useSlideEditor>;
  readonly activeSlide: Slide;
  readonly editable: boolean;
  readonly context: SlideRenderContext;
  readonly qaIssues: readonly SlideCheckIssue[];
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
        addElement(state, activeSlide, kind);
      }}
      onAddImage={onAddImage}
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
  onAddImage,
}: {
  readonly onAddImage?: ((file: File, slide: Slide) => void) | undefined;
  readonly state: ReturnType<typeof useSlideEditor>;
  readonly editable: boolean;
  readonly context: SlideRenderContext;
  readonly qaIssues: readonly SlideCheckIssue[];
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
          onAddImage={
            onAddImage === undefined
              ? undefined
              : (file) => {
                  onAddImage(file, activeSlide);
                }
          }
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

interface SlidesCommentsHostProps {
  readonly comments: DeckComments;
  readonly editable: boolean;
  readonly state: ReturnType<typeof useSlideEditor>;
  readonly onSendToDipper?:
    ((threads: readonly SlideCommentThread[], deck: Slides) => void) | undefined;
}

function SlidesCommentsHost(props: SlidesCommentsHostProps): ReactNode {
  const { comments, editable, state, onSendToDipper } = props;
  if (!state.commentsOpen) {
    return null;
  }
  return (
    <CommentsPanel
      slides={state.deck.slides}
      activeSlideId={state.activeSlide?.id}
      comments={comments.threads}
      problem={comments.problem}
      activeCommentId={state.activeCommentId}
      pendingAnchor={state.pendingAnchor}
      asksDipper={editable && onSendToDipper !== undefined}
      onSelectThread={(thread) => {
        state.setActiveCommentId(thread.id);
        state.setActiveId(thread.anchor.slideId);
        state.setOverview(false);
      }}
      onCreateComment={async (anchor, text, aimed) => {
        const saved = await comments.add(anchor, text, aimed);
        if (saved !== undefined) {
          state.setActiveCommentId(saved[0]?.id ?? null);
          state.setPendingAnchor(null);
        }
      }}
      onCancelPending={() => {
        state.setPendingAnchor(null);
      }}
      onReply={async (threadId, text) => (await comments.reply(threadId, text)) !== undefined}
      onToggleResolve={(thread) => {
        void comments.resolve(thread.id, thread.status === "open");
      }}
      onSendToDipper={(threads) => {
        onSendToDipper?.(threads, state.deck);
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
  readonly comments: DeckComments;
  readonly state: ReturnType<typeof useSlideEditor>;
  readonly editable: boolean;
  readonly context: SlideRenderContext;
  readonly qaIssues: readonly SlideCheckIssue[];
  readonly onImportDeck?: ((file: File) => Promise<void>) | undefined;
  readonly onAddImage?: ((file: File, slide: Slide) => void) | undefined;
  readonly onSendToDipper?:
    ((threads: readonly SlideCommentThread[], deck: Slides) => void) | undefined;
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
  const { state, editable, context, qaIssues, onImportDeck } = props;
  return (
    <div className="flex min-h-0 flex-1">
      <SlideFilmstripHost state={state} editable={editable} context={context} />
      <SlideMainPane
        state={state}
        editable={editable}
        context={context}
        qaIssues={qaIssues}
        onAddImage={props.onAddImage}
      />
      {state.brandOpen && editable ? (
        <BrandStudioPanel
          library={state.brandLibrary}
          problem={state.brandProblem}
          activeTheme={state.deck.theme}
          activeSlide={state.activeSlide}
          onApplyTheme={(theme) => {
            state.commit((d) => ({ ...d, theme }));
          }}
          onChangeLibrary={state.changeBrandLibrary}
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
          comments={props.comments}
          editable={editable}
          state={state}
          onSendToDipper={props.onSendToDipper}
        />
      )}
    </div>
  );
}

/** Freezes the numbers as they show, with the page's input values, or sets them live again. */
function toggleFreeze(state: ReturnType<typeof useSlideEditor>, inputs: Inputs): void {
  void state.send(
    state.deck.frozen === undefined
      ? [{ op: "slide.freeze", inputs: { ...inputs } }]
      : [{ op: "slide.unfreeze" }],
  );
}

/** Copies a link to the slide with the input values the page shows. */
function copySlideUrl(app: App, inputs: Inputs, state: ReturnType<typeof useSlideEditor>): void {
  const search = inputsToSearch(app, inputs);
  search.set("slide", state.activeSlide?.id ?? "s1");
  const url = `${window.location.origin}/apps/${app.id}?${search.toString()}`;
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
  readonly app: App;
  readonly inputs: Inputs;
  readonly editable: boolean;
  readonly frozenLabel: string | undefined;
  readonly exportStatus: string | undefined;
  readonly onExport?: ((format: ExportFormat) => void) | undefined;
  readonly state: ReturnType<typeof useSlideEditor>;
  readonly qaIssues: readonly SlideCheckIssue[];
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
      toggleFreeze(state, props.inputs);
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
      copySlideUrl(props.app, props.inputs, state);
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
      qaIssues={props.qaIssues}
      showQaBadges={state.showQaBadges}
      copiedLink={state.copiedLink}
      commentMode={state.commentMode}
      openCommentCount={state.comments.filter((t) => t.status === "open").length}
      brandOpen={state.brandOpen}
      layouts={resolveWorkspaceLayouts(state.brandLibrary)}
      frozenLabel={props.frozenLabel}
      exportStatus={props.exportStatus}
      onExport={props.onExport}
      {...buildToolbarActions(props)}
    />
  );
}

const EXPORTED: Readonly<Record<ExportFormat, string>> = {
  pdf: "PDF downloaded",
  png: "PNG downloaded",
  pptx: "PPTX downloaded",
};

/** Downloads the deck in a format, and what the page says about the last one. */
function useDeckExport(onExport: SlidesPageProps["onExport"]) {
  const [status, setStatus] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const run = async (format: ExportFormat, slideId: string): Promise<void> => {
    setStatus("Exporting…");
    setProblem(undefined);
    try {
      await onExport?.(format, slideId);
      setStatus(EXPORTED[format]);
      setTimeout(() => {
        setStatus(undefined);
      }, 2000);
    } catch (error) {
      setStatus(undefined);
      setProblem(errorMessage(error));
    }
  };
  return { status, problem, run };
}

/** Adds the picked picture to the slide it was picked on, once the server keeps it. */
function useAddImage(
  onAddImage: SlidesPageProps["onAddImage"],
  state: ReturnType<typeof useSlideEditor>,
) {
  const [problem, setProblem] = useState<string>();
  const add = (file: File, slide: Slide): void => {
    setProblem(undefined);
    onAddImage?.(file).then(
      (image) => {
        addElement(state, slide, image);
      },
      (error: unknown) => {
        setProblem(errorMessage(error));
      },
    );
  };
  return { problem, add: onAddImage === undefined ? undefined : add };
}

/** What the slides draw with: the page their components read, and the deck's own look. */
function useSlidesData(
  props: SlidesPageProps,
  deck: Slides,
): {
  readonly page: Page;
  readonly context: SlideRenderContext;
  readonly qaIssues: readonly SlideCheckIssue[];
} {
  const { app, api, inputs, theme, weekStart, timezone, images } = props;
  const drawn = useAppPage({ app, api, theme, weekStart, timezone }, inputs);
  const page = useMemo(() => ({ ...drawn, embedded: true }), [drawn]);
  const frozenLabel = frozenLabelOf(deck, timezone);
  const context = useMemo<SlideRenderContext>(
    () => ({ images, theme: deck.theme, frozenLabel }),
    [images, deck.theme, frozenLabel],
  );
  const qaIssues = useMemo(() => checkSlideDeck(deck), [deck]);
  return { page, context, qaIssues };
}

/** What the frozen numbers are called: the edition's name, and the day they were read. */
function frozenLabelOf({ frozen }: Slides, timezone: string): string | undefined {
  if (frozen === undefined) {
    return undefined;
  }
  const day = dayOf(frozen.at, new Date(), timezone);
  return frozen.label === undefined ? day : `${frozen.label} · ${day}`;
}

/** The deck's filters. Frozen numbers have none, since they are as they were read. */
function DeckInputs({
  props,
  page,
}: {
  readonly props: SlidesPageProps;
  readonly page: Page;
}): ReactNode {
  const asOf = useMemo(() => pageAsOf(page.datasets), [page.datasets]);
  if (props.app.slides.frozen !== undefined || Object.keys(props.app.inputs ?? {}).length === 0) {
    return null;
  }
  return (
    <div className="border-b border-border bg-card px-4 py-2">
      <CoverageProvider app={props.app} enabled>
        <FilterBar
          app={props.app}
          onChange={props.onChangeInput}
          asOf={asOf}
          timezone={props.timezone}
        />
      </CoverageProvider>
    </div>
  );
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
  const { app, inputs, theme, onImportDeck } = props;
  const editable = props.editable === true;
  const state = useSlideEditor(props);
  const { page, context, qaIssues } = useSlidesData(props, state.deck);
  const exported = useDeckExport(props.onExport);
  const image = useAddImage(props.onAddImage, state);
  // The series colors, which CSS can't pick by mode since theme.get sends them.
  const colors: CSSProperties = useDark() ? theme.chart.dark : theme.chart.light;
  const importDeck = async (file: File): Promise<void> => {
    const first = await onImportDeck?.(file);
    state.setActiveId(first ?? "");
    state.setSelectedId(null);
  };
  return (
    <PageProvider value={page}>
      <DrawnProvider>
        <div
          className="flex h-full min-h-[680px] flex-col bg-background text-foreground"
          style={colors}
        >
          <SlidesHeader
            title={props.title}
            count={state.deck.slides.length}
            heading={props.heading}
            problem={exported.problem ?? image.problem}
          />
          <DeckInputs props={props} page={page} />
          <SlidesToolbarHost
            app={app}
            inputs={inputs}
            editable={editable}
            frozenLabel={context.frozenLabel}
            exportStatus={exported.status}
            onExport={
              props.onExport === undefined
                ? undefined
                : (format) => {
                    void exported.run(format, state.activeSlide?.id ?? "s1");
                  }
            }
            state={state}
            qaIssues={qaIssues}
          />
          <SlidesWorkspace
            comments={props.comments}
            state={state}
            editable={editable}
            context={context}
            qaIssues={qaIssues}
            onAddImage={image.add}
            onImportDeck={onImportDeck === undefined ? undefined : importDeck}
            onSendToDipper={props.onSendToDipper}
          />
          <PresentModeHost state={state} context={context} />
        </div>
      </DrawnProvider>
    </PageProvider>
  );
}
