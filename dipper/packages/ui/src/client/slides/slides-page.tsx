// Complete Slides working view: filmstrip rail, 16:9 canvas with direct editing, speaker notes,
// grid overview, visual QA badges, internal slide links, and full-screen presentation mode.
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
} from "react";
import { ChevronDownIcon, Undo2Icon } from "lucide-react";
import {
  checkSlideDeck,
  EMPTY_SLIDE_LIBRARY,
  inputsToSearch,
  type App,
  type CommentAnchor,
  type DeckVisitor,
  type ResolvedSlideLayout,
  type Slide,
  type SlideCheckIssue,
  type SlideCommentThread,
  type SlideElement,
  type SlideImage,
  type Slides,
  type WorkspaceSlideLibrary,
} from "@dipper/core/browser";
import { Button } from "../../vendor/shadcn/button.tsx";
import type { AppApi, Inputs } from "../api.ts";
import { FilterBar } from "../app-view/filter-bar.tsx";
import { useAppPage } from "../app-view/app-view.tsx";
import { useCopy } from "../components/copy.ts";
import { DrawnProvider } from "../components/draw-in.tsx";
import { pageAsOf } from "../data/as-of.ts";
import { dayOf } from "../data/when.ts";
import type { ChangeInput } from "../data/use-inputs.ts";
import { CoverageProvider } from "../inputs/coverage.tsx";
import { PageProvider, type Page } from "../page.ts";
import { useUndoKey } from "../drafts/use-draft.ts";
import { undoKeys } from "../navigation/keys.ts";
import type { Setting } from "../states/opening.tsx";
import { useDark } from "../theme/mode.ts";
import { Problem } from "../states/problem.tsx";
import { TextArea } from "../components/text-area.tsx";
import type { PreviewSetting } from "./layout-previews.tsx";
import type { SlideImages } from "./slide-images.ts";
import type { SlideRenderContext } from "./slide-elements.tsx";
import { SlideCanvas } from "./slide-canvas.tsx";
import { SlideFilmstrip, SlideThumb } from "./slide-filmstrip.tsx";
import { PresentMode } from "./present-mode.tsx";
import { ElementFormatBar, FloatingInsertDock, SlidesToolbar } from "./slides-toolbar.tsx";
import { CommentsPanel } from "./comments-panel.tsx";
import type { AddBrandFile, NewBrandFile } from "./brand-files.ts";
import { BrandFontNames, NO_FONTS, useDeckFonts, type ReadBrandFile } from "./brand-fonts.ts";
import type { BrandChange, ChangeBrand } from "./brand-change.ts";
import { BrandStudioPanel } from "./brand-studio.tsx";
import type { DeckComments } from "./deck-comments.ts";
import { useDeckEdits, type SaveDeckEdits } from "./use-deck-edits.ts";
import { errorMessage } from "../data/load.ts";
import { useHeldIndex } from "./held-index.ts";
import type { Saving } from "./live-deck.ts";
import { useElementKeys, useSlideNavigationKeys } from "./deck-keys.ts";
import {
  duplicateElementOnSlide,
  duplicateSlideAt,
  insertElementOnSlide,
  insertSlideAfter,
  mapSlide,
  moveSlideToIndex,
  patchElement,
  type ElementPatch,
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
  /** The comment thread to open at, as from Inbox. */
  readonly initialCommentId?: string | undefined;
  /** Who else has the deck open. */
  readonly visitors?: readonly DeckVisitor[] | undefined;
  /** Hears where the person is as they move through the deck. */
  readonly onWhere?: ((slide: string, element: string | null) => void) | undefined;
  readonly initialBrandLibrary?: WorkspaceSlideLibrary | undefined;
  readonly initialBrandOpen?: boolean | undefined;
  /** Saves hand edits. Without it they stay on the page. */
  readonly onSaveEdits?: SaveDeckEdits | undefined;
  /** How saves stand, for a deck that saves live. */
  readonly saving?: Saving | undefined;
  /** Reads the newest saved deck, which Undo takes the person's change out of. */
  readonly readNewest?: (() => Promise<Slides>) | undefined;
  /** Keeps a picture for the deck, or rejects with why it can't. */
  readonly onAddImage?: ((file: File) => Promise<SlideImage>) | undefined;
  /** Keeps a logo or font with the company's brand. */
  readonly onAddBrandFile?: AddBrandFile | undefined;
  /** Adds a font to the company's, and returns the library with it. */
  readonly onAddBrandFont?: ((file: NewBrandFile) => Promise<WorkspaceSlideLibrary>) | undefined;
  readonly readBrandFile?: ReadBrandFile | undefined;
  /** Makes the change to the newest library and returns it, or rejects with why it can't. */
  readonly onChangeBrandLibrary?:
    ((change: BrandChange) => Promise<WorkspaceSlideLibrary>) | undefined;
  readonly onSendToDipper?:
    ((threads: readonly SlideCommentThread[], deck: Slides) => void) | undefined;
  /** Downloads the file, or rejects with why it couldn't. Unset where the deck has no file. */
  readonly onExport?: ((format: ExportFormat, slideId: string) => Promise<void>) | undefined;
}

function SpeakerNotesBar({
  notes,
  editable,
  onClose,
  onChange,
}: {
  readonly notes: string;
  readonly editable: boolean;
  readonly onClose: () => void;
  readonly onChange: (next: string) => void;
}): ReactNode {
  return (
    <div className="border-t border-border bg-card">
      <button
        type="button"
        onClick={onClose}
        className="flex w-full items-center justify-between px-4 py-1.5 text-caption font-medium text-fg-2 hover:bg-muted/40"
      >
        <span>Speaker notes</span>
        <ChevronDownIcon className="size-3.5" />
      </button>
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
  readonly visitors: readonly DeckVisitor[];
  readonly activeCommentId: string | null;
  readonly onSelectComment: (id: string) => void;
  readonly onPinComment: (anchor: CommentAnchor) => void;
  readonly context: SlideRenderContext;
  readonly onSelect: (id: string | null) => void;
  readonly onUpdateElement: (id: string, patch: ElementPatch) => void;
  readonly onDuplicateElement: () => void;
  readonly onRemoveElement: (id: string) => void;
  readonly onAddElement: (kind: "text" | "shape") => void;
  readonly onAddImage?: ((file: File) => void) | undefined;
  readonly onAskDipper: () => void;
}

/**
 * Lets go of the selection on a press on the page around the slide: not one on a bar, nor in a
 * menu, whose presses reach here though it is drawn elsewhere on the page.
 */
const letGo =
  (onSelect: SlideStageProps["onSelect"]) =>
  ({ target, currentTarget }: MouseEvent<HTMLDivElement>): void => {
    if (
      target instanceof Element &&
      currentTarget.contains(target) &&
      target.closest("[data-stage-bar]") === null
    ) {
      onSelect(null);
    }
  };

function StageFormatBar({
  selectedElement,
  onUpdateElement,
  onDuplicateElement,
  onRemoveElement,
}: SlideStageProps): ReactNode {
  return (
    // Its room is kept while nothing is selected, so the press that selects an element doesn't
    // move the slide from under the mouse.
    <div className="mb-3 flex h-8 items-center">
      {selectedElement === undefined ? null : (
        <div data-stage-bar="">
          <ElementFormatBar
            element={selectedElement}
            onUpdate={(patch) => {
              onUpdateElement(selectedElement.id, patch);
            }}
            onDuplicate={onDuplicateElement}
            onRemove={() => {
              onRemoveElement(selectedElement.id);
            }}
          />
        </div>
      )}
    </div>
  );
}

function SlideStage(props: SlideStageProps): ReactNode {
  const { activeSlide, editable } = props;
  return (
    // The rows above and below the slide share the spare height, so the slide sits in the middle of a
    // tall window. In a short one each keeps the room its bar needs.
    <div
      className="relative grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[1fr_auto_1fr] justify-items-center px-6"
      onMouseDown={editable && !props.commentMode ? letGo(props.onSelect) : undefined}
    >
      <div className={`flex flex-col justify-end ${editable ? "pt-2" : "pt-6"}`}>
        {editable && !props.commentMode ? <StageFormatBar {...props} /> : null}
      </div>
      {/* As large as leaves the bars above and the dock below on the screen. */}
      <div className="w-full max-w-[clamp(24rem,(100dvh-22rem)*16/9,64rem)]">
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
          visitors={props.visitors}
          activeCommentId={props.activeCommentId}
          onSelectComment={props.onSelectComment}
          onPinComment={props.onPinComment}
          onSelect={props.onSelect}
          onUpdateElement={props.onUpdateElement}
        />
      </div>
      <div className="pb-6">
        {editable ? (
          <div data-stage-bar="">
            <FloatingInsertDock
              commentMode={props.commentMode}
              onAddElement={props.onAddElement}
              onAddImage={props.onAddImage}
              onAskDipper={props.onAskDipper}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}

function SlidesHeader({
  title,
  count,
  heading,
  problem,
  saves,
}: {
  readonly title: string;
  readonly count: number;
  readonly heading?: ReactNode;
  readonly problem?: string | undefined;
  readonly saves?: ReactNode;
}): ReactNode {
  const bar = heading === undefined ? <DeckTitle title={title} count={count} /> : heading;
  return (
    <>
      <div className="flex items-center justify-between gap-4 border-b border-border px-4 py-2.5">
        <div className="min-w-0 flex-1">{bar}</div>
        {saves}
      </div>
      <Problem text={problem} className="px-4 py-2" />
    </>
  );
}

/** Undo, and a quiet line that says whether the person's changes are saved. */
function DeckSaves({
  saving,
  state: { unsaved, undo },
}: {
  readonly saving: Saving | undefined;
  readonly state: Pick<ReturnType<typeof useDeckEdits>, "unsaved" | "undo">;
}): ReactNode {
  if (saving === undefined) {
    return null;
  }
  const { busy, problem } = saving;
  const said = busy || unsaved ? "Saving…" : problem === undefined ? "Saved" : "Couldn’t save";
  return (
    <div data-export-hidden className="flex shrink-0 items-center gap-1 text-label text-fg-3">
      <span role="status">{said}</span>
      <Button
        type="button"
        size="icon"
        variant="ghost"
        className="text-fg-2 hover:text-foreground"
        aria-label="Undo"
        title={`Undo your last change (${undoKeys()})`}
        disabled={undo === undefined}
        onClick={undo}
      >
        <Undo2Icon />
      </Button>
    </div>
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

/** The library as it will be once the changes still being saved are in it. */
const useChanged = (
  library: WorkspaceSlideLibrary,
  waiting: readonly BrandChange[],
): WorkspaceSlideLibrary =>
  useMemo(() => waiting.reduce((now, change) => change(now), library), [library, waiting]);

function useBrandLibrary({
  initialBrandLibrary,
  onChangeBrandLibrary,
  onAddBrandFont,
}: Pick<SlidesPageProps, "initialBrandLibrary" | "onChangeBrandLibrary" | "onAddBrandFont">) {
  const [saved, setSaved] = useState<WorkspaceSlideLibrary>();
  const [waiting, setWaiting] = useState<readonly BrandChange[]>([]);
  const [brandProblem, setBrandProblem] = useState<string>();
  const last = useRef<Promise<unknown>>(Promise.resolve());
  const shown = useRef<WorkspaceSlideLibrary>(EMPTY_SLIDE_LIBRARY);
  const changeBrandLibrary = useCallback<ChangeBrand>(
    async (change: BrandChange) => {
      setWaiting((now) => [...now, change]);
      setBrandProblem(undefined);
      if (onChangeBrandLibrary === undefined) {
        return change(shown.current);
      }
      // One at a time, so each change starts from what the one before it saved.
      const work = last.current.then(async () => {
        try {
          const now = await onChangeBrandLibrary(change);
          setSaved(now);
          return now;
        } catch (error) {
          // A change the server refuses, as from someone who isn't an admin, goes back.
          setBrandProblem(errorMessage(error));
          return undefined;
        } finally {
          setWaiting((now) => now.filter((each) => each !== change));
        }
      });
      last.current = work;
      return work;
    },
    [onChangeBrandLibrary],
  );
  const addBrandFont = useMemo(
    () =>
      onAddBrandFont === undefined
        ? undefined
        : async (file: NewBrandFile): Promise<void> => {
            const added = last.current.then(async () => onAddBrandFont(file)).then(setSaved);
            last.current = added.catch(() => undefined);
            return added;
          },
    [onAddBrandFont],
  );
  const brandLibrary = useChanged(saved ?? initialBrandLibrary ?? EMPTY_SLIDE_LIBRARY, waiting);
  useEffect(() => {
    shown.current = brandLibrary;
  }, [brandLibrary]);
  return {
    brandLibrary,
    brandProblem,
    changeBrandLibrary,
    addBrandFont,
  };
}

function useSlidePanelState(props: SlidesPageProps) {
  const [presenting, setPresenting] = useState(false);
  const [overview, setOverview] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const [showQaBadges, setShowQaBadges] = useState(props.initialShowQa === true);
  const [commentsOpen, setCommentsOpen] = useState(
    props.initialCommentsOpen === true || props.initialCommentId !== undefined,
  );
  const [brandOpen, setBrandOpen] = useState(props.initialBrandOpen === true);
  const [commentMode, setCommentMode] = useState(false);
  const [activeCommentId, setActiveCommentId] = useState<string | null>(
    props.initialCommentId ?? null,
  );
  const [pendingAnchor, setPendingAnchor] = useState<CommentAnchor | null>(null);
  return {
    presenting,
    overview,
    notesOpen,
    showQaBadges,
    commentsOpen,
    brandOpen,
    commentMode,
    activeCommentId,
    pendingAnchor,
    setPresenting,
    setOverview,
    setNotesOpen,
    setShowQaBadges,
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
    (elementId: string, patch: ElementPatch) => {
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

/** Undoes with the keys too. A leftover draft's heading hears them itself. */
function useDeckUndoKey(undo: (() => void) | undefined, on: boolean): void {
  useUndoKey(
    () => undo?.(),
    on && undo !== undefined,
    () => true,
  );
}

function useSayWhere(
  onWhere: SlidesPageProps["onWhere"],
  slide: string | undefined,
  selectedId: string | null,
): void {
  useEffect(() => {
    if (slide !== undefined) {
      onWhere?.(slide, selectedId);
    }
  }, [onWhere, slide, selectedId]);
}

const datasetNames = ({ datasets = {} }: SlidesPageProps["app"]): string[] => Object.keys(datasets);

function useSlideEditor(props: SlidesPageProps) {
  const edits = useDeckEdits(props.app.slides, props.onSaveEdits, props.readNewest);
  const { deck, commit } = edits;
  const [activeId, setActiveId] = useState<string>(
    () => props.initialSlideId ?? props.app.slides.slides[0]?.id ?? "s1",
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const brand = useBrandLibrary(props);
  const panels = useSlidePanelState(props);
  const activeIndex = useHeldIndex(deck.slides, activeId);
  useDeckUndoKey(edits.undo, !panels.presenting);
  const activeSlide = deck.slides[activeIndex] ?? deck.slides[0];
  const selectedElement = activeSlide?.elements.find((item) => item.id === selectedId);
  const { updateElement, removeElement } = useElementMutations(activeSlide, commit, setSelectedId);
  useSayWhere(props.onWhere, activeSlide?.id, selectedId);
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
  useElementKeys(
    // Only while the canvas shows the selection, so no press changes what the person can't see.
    props.editable === true && !panels.presenting && !panels.overview && !panels.commentMode,
    selectedElement,
    updateElement,
    removeElement,
    () => {
      setSelectedId(null);
    },
  );
  return {
    ...edits,
    activeIndex,
    activeSlide,
    selectedId,
    selectedElement,
    comments: props.comments.threads,
    visitors: props.visitors ?? [],
    datasets: datasetNames(props.app),
    ...brand,
    ...panels,
    selectSlide,
    setSelectedId,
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
  slideId: string,
  added: "text" | "shape" | SlideImage,
): void {
  let newId: string | null = null;
  // The deck may have changed since a picture was picked, so the id comes from the one edited.
  state.commit((deck) => {
    const { next, id } = insertElementOnSlide(deck, slideId, added);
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
      visitors={state.visitors}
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
        addElement(state, activeSlide.id, kind);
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
  readonly onAddImage?: ((file: File, slideId: string) => void) | undefined;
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
            state.selectSlide(id);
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
                  onAddImage(file, activeSlide.id);
                }
          }
        />
      ) : null}
      {activeSlide !== undefined && state.notesOpen ? (
        <SpeakerNotesBar
          notes={activeSlide.notes ?? ""}
          editable={editable}
          onClose={() => {
            state.setNotesOpen(false);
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
  readonly linkedCommentId?: string | undefined;
  readonly editable: boolean;
  readonly state: ReturnType<typeof useSlideEditor>;
  readonly onSendToDipper?:
    ((threads: readonly SlideCommentThread[], deck: Slides) => void) | undefined;
}

/** Marks the open thread seen, and again as something new is said in it. */
function useSeeThread({ unread, see }: DeckComments, open: string | null): void {
  const fresh = open !== null && unread.includes(open) ? open : undefined;
  useEffect(() => {
    if (fresh !== undefined) {
      see(fresh);
    }
  }, [fresh, see]);
}

function SlidesCommentsHost(props: SlidesCommentsHostProps): ReactNode {
  const { comments, editable, state, onSendToDipper } = props;
  useSeeThread(comments, state.commentsOpen ? state.activeCommentId : null);
  if (!state.commentsOpen) {
    return null;
  }
  return (
    <CommentsPanel
      slides={state.deck.slides}
      activeSlideId={state.activeSlide?.id}
      comments={comments}
      linkedCommentId={props.linkedCommentId}
      activeCommentId={state.activeCommentId}
      pendingAnchor={state.pendingAnchor}
      asksDipper={editable && onSendToDipper !== undefined}
      onSelectThread={(thread) => {
        state.setActiveCommentId(thread.id);
        state.selectSlide(thread.anchor.slideId);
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
      onShowElement={(slideId, elementId) => {
        state.selectSlide(slideId);
        state.setOverview(false);
        state.setSelectedId(elementId);
      }}
      onClose={() => {
        state.setCommentsOpen(false);
        state.setCommentMode(false);
      }}
    />
  );
}

function addSlideWithLayout(
  state: ReturnType<typeof useSlideEditor>,
  layout: ResolvedSlideLayout,
): void {
  const { next, id } = insertSlideAfter(state.deck, state.activeIndex, layout, {
    library: state.brandLibrary,
    datasets: state.datasets,
  });
  state.commit(() => next);
  state.selectSlide(id);
  state.setOverview(false);
}

interface SlidesWorkspaceProps {
  readonly previews: PreviewSetting;
  readonly comments: DeckComments;
  readonly linkedCommentId?: string | undefined;
  readonly state: ReturnType<typeof useSlideEditor>;
  readonly editable: boolean;
  readonly context: SlideRenderContext;
  readonly qaIssues: readonly SlideCheckIssue[];
  readonly onAddImage?: ((file: File, slideId: string) => void) | undefined;
  readonly onAddBrandFile?: AddBrandFile | undefined;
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
      visitors={state.visitors}
      editable={editable}
      context={context}
      onSelect={(id) => {
        state.selectSlide(id);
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
        state.selectSlide(id);
      }}
      onDelete={(slide, index) => {
        state.commit((d) => ({ ...d, slides: d.slides.filter((s) => s.id !== slide.id) }));
        const fallback = deck.slides[Math.max(0, index - 1)];
        if (fallback !== undefined && slide.id === activeSlide?.id) {
          state.selectSlide(fallback.id);
        }
      }}
    />
  );
}

function SlidesWorkspace(props: SlidesWorkspaceProps): ReactNode {
  const { state, editable, context, qaIssues } = props;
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
          problem={state.brandProblem}
          deck={state.deck}
          activeSlideId={state.activeSlide?.id}
          previews={props.previews}
          onAddFile={props.onAddBrandFile}
          onAddFont={state.addBrandFont}
          onApplyTheme={(theme, themeId) => {
            state.commit((d) => ({
              ...{ ...d, theme },
              ...(themeId === undefined ? {} : { themeId }),
            }));
          }}
          onUseTheme={(themeId) => {
            state.commit((d) => ({ ...d, themeId }));
          }}
          onChangeLibrary={state.changeBrandLibrary}
          onAddSlide={(layout) => {
            addSlideWithLayout(state, layout);
          }}
          onClose={() => {
            state.setBrandOpen(false);
          }}
        />
      ) : (
        <SlidesCommentsHost
          comments={props.comments}
          linkedCommentId={props.linkedCommentId}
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

/** The slide's address, with the input values the page shows. */
function slideUrl(app: App, inputs: Inputs, slideId: string): string {
  const search = inputsToSearch(app, inputs);
  search.set("slide", slideId);
  return `${window.location.origin}/apps/${app.id}?${search.toString()}`;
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
  readonly previews: PreviewSetting;
  readonly comments: DeckComments;
  readonly app: App;
  readonly inputs: Inputs;
  readonly editable: boolean;
  readonly frozenLabel: string | undefined;
  readonly exportStatus: string | undefined;
  readonly onExport?: ((format: ExportFormat) => void) | undefined;
  readonly state: ReturnType<typeof useSlideEditor>;
  readonly qaIssues: readonly SlideCheckIssue[];
}

/** What the toolbar shows of other people: who is here, and what they said that is new. */
function othersOn({ state, comments }: SlidesToolbarHostProps) {
  return {
    visitors: state.visitors,
    openCommentCount: state.comments.filter((t) => t.status === "open").length,
    newComments: comments.unread.length > 0,
    onGoTo: ({ slide }: DeckVisitor) => {
      state.selectSlide(slide);
      state.setOverview(false);
    },
  };
}

function buildToolbarActions(props: SlidesToolbarHostProps, copyLink: (text: string) => void) {
  const { state } = props;
  return {
    onToggleCommentMode: () => {
      state.setBrandOpen(false);
      if (props.comments.canComment) {
        toggleCommentOverlay(state);
      } else {
        state.setCommentsOpen((open) => !open);
      }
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
      copyLink(slideUrl(props.app, props.inputs, state.activeSlide?.id ?? "s1"));
    },
    onToggleQaBadges: () => {
      state.setShowQaBadges((prev) => !prev);
    },
    onAddSlide: (layout: ResolvedSlideLayout) => {
      addSlideWithLayout(state, layout);
    },
    onJumpToIssue: (slideId: string, elementId?: string) => {
      state.selectSlide(slideId);
      state.setOverview(false);
      state.setShowQaBadges(true);
      state.setSelectedId(elementId ?? null);
    },
  };
}

function SlidesToolbarHost(props: SlidesToolbarHostProps): ReactNode {
  const { state } = props;
  const link = useCopy();
  return (
    <SlidesToolbar
      editable={props.editable}
      overview={state.overview}
      notesOpen={state.notesOpen}
      qaIssues={props.qaIssues}
      showQaBadges={state.showQaBadges}
      linkCopy={link.state}
      commentMode={state.commentMode}
      {...othersOn(props)}
      brandOpen={state.brandOpen}
      previews={props.previews}
      frozenLabel={props.frozenLabel}
      exportStatus={props.exportStatus}
      onExport={props.onExport}
      {...buildToolbarActions(props, link.run)}
    />
  );
}

const EXPORTED: Readonly<Record<ExportFormat, string>> = {
  pdf: "PDF downloaded",
  png: "PNG downloaded",
  pptx: "PPTX downloaded",
};

/** Downloads the deck in a format, and what the page says about the last one. */
function useDeckExport(onExport: SlidesPageProps["onExport"], settle: () => Promise<void>) {
  const [status, setStatus] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const run = async (format: ExportFormat, slideId: string): Promise<void> => {
    setStatus("Exporting…");
    setProblem(undefined);
    try {
      // The file is made of the saved deck, so what was just changed is saved first.
      await settle();
      await onExport?.(format, slideId);
      setStatus(EXPORTED[format]);
      setTimeout(() => {
        // Another download may have started since, which says how it goes itself.
        setStatus((now) => (now === EXPORTED[format] ? undefined : now));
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
  const add = (file: File, slideId: string): void => {
    setProblem(undefined);
    onAddImage?.(file).then(
      (image) => {
        addElement(state, slideId, image);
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
          state.selectSlide(slide.id);
        }
        state.setPresenting(false);
      }}
    />
  );
}

/** Loads the fonts the deck uses, and names the company's for the font menus. */
function useFontNames(
  { brandLibrary, deck }: Pick<ReturnType<typeof useSlideEditor>, "brandLibrary" | "deck">,
  { initialBrandLibrary, readBrandFile }: SlidesPageProps,
): readonly string[] {
  const fonts = brandLibrary.fonts ?? NO_FONTS;
  useDeckFonts(initialBrandLibrary === undefined ? undefined : fonts, deck, readBrandFile);
  return useMemo(() => fonts.map(({ family }) => family), [fonts]);
}

/** Reads each of the brand's files once, however often the layouts that show it are opened. */
function useKeptFiles(read: ReadBrandFile | undefined): ReadBrandFile | undefined {
  return useMemo(() => {
    if (read === undefined) {
      return undefined;
    }
    const kept = new Map<string, ReturnType<ReadBrandFile>>();
    return async (id) => {
      const file = kept.get(id) ?? read(id);
      kept.set(id, file);
      // One that couldn't be read is asked for again.
      file.catch(() => kept.delete(id));
      return file;
    };
  }, [read]);
}

/** What the layouts are drawn with, in Add slide and the brand panel. */
function usePreviewSetting(
  {
    brandLibrary: library,
    deck: { themeId },
  }: Pick<ReturnType<typeof useSlideEditor>, "brandLibrary" | "deck">,
  context: SlideRenderContext,
  read: ReadBrandFile | undefined,
): PreviewSetting {
  const readBrandFile = useKeptFiles(read);
  return useMemo(
    () => ({ library, themeId, context, readBrandFile }),
    [library, themeId, context, readBrandFile],
  );
}

export function SlidesPage(props: SlidesPageProps): ReactNode {
  const { app, inputs, theme } = props;
  const editable = props.editable === true;
  const state = useSlideEditor(props);
  const { page, context, qaIssues } = useSlidesData(props, state.deck);
  const exported = useDeckExport(props.onExport, state.settle);
  const image = useAddImage(props.onAddImage, state);
  const fontNames = useFontNames(state, props);
  const previews = usePreviewSetting(state, context, props.readBrandFile);
  const exportDeck = (format: ExportFormat): void => {
    void exported.run(format, state.activeSlide?.id ?? "s1");
  };
  // The series colors, which CSS can't pick by mode since theme.get sends them.
  const colors: CSSProperties = useDark() ? theme.chart.dark : theme.chart.light;
  return (
    <PageProvider value={page}>
      <BrandFontNames value={fontNames}>
        <DrawnProvider>
          <div
            className="flex h-full min-h-[680px] flex-col bg-background text-foreground"
            style={colors}
          >
            <SlidesHeader
              title={props.title}
              count={state.deck.slides.length}
              heading={props.heading}
              problem={exported.problem ?? image.problem ?? props.saving?.problem}
              saves={<DeckSaves saving={props.saving} state={state} />}
            />
            <DeckInputs props={props} page={page} />
            <SlidesToolbarHost
              previews={previews}
              comments={props.comments}
              app={app}
              inputs={inputs}
              editable={editable}
              frozenLabel={context.frozenLabel}
              exportStatus={exported.status}
              onExport={props.onExport === undefined ? undefined : exportDeck}
              state={state}
              qaIssues={qaIssues}
            />
            <SlidesWorkspace
              previews={previews}
              comments={props.comments}
              linkedCommentId={props.initialCommentId}
              state={state}
              editable={editable}
              context={context}
              qaIssues={qaIssues}
              onAddImage={image.add}
              onAddBrandFile={props.onAddBrandFile}
              onSendToDipper={props.onSendToDipper}
            />
            <PresentModeHost state={state} context={context} />
          </div>
        </DrawnProvider>
      </BrandFontNames>
    </PageProvider>
  );
}
