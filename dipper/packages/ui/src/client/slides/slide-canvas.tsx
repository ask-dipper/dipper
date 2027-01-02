// Scaled 1600x900 (16:9) slide canvas with optional direct hand editing (drag, resize, snap guides, inline text).
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import {
  logoSize,
  SLIDE_HEIGHT,
  SLIDE_WIDTH,
  type CommentAnchor,
  type DeckVisitor,
  type Slide,
  type SlideBox,
  type SlideCheckIssue,
  type SlideCommentThread,
  type SlideElement,
  type SlideLogo,
} from "@dipper/core/browser";
import {
  fontFamilyValue,
  boxPositionOf,
  inLayerOrder,
  slideBgOf,
  SlideElementView,
  themePalette,
  type SlideRenderContext,
} from "./slide-elements.tsx";
import { CommentOverlay } from "./comment-overlay.tsx";
import { VisitorFrames } from "./presence.tsx";
import { limitPulledEdges, movedBox, type ElementPatch } from "./deck-ops.ts";
import { snapMoveBox, snapResizeBox, type GuideLine } from "./snap-guides.ts";

interface SlideCanvasProps {
  readonly slide: Slide;
  readonly slideIndex: number;
  readonly slideCount: number;
  readonly context: SlideRenderContext;
  readonly editable?: boolean | undefined;
  readonly selectedId?: string | null | undefined;
  readonly issues?: readonly SlideCheckIssue[] | undefined;
  readonly showQaBadges?: boolean | undefined;
  readonly commentMode?: boolean | undefined;
  readonly comments?: readonly SlideCommentThread[] | undefined;
  /** Who else has the deck open, to frame what each has selected. */
  readonly visitors?: readonly DeckVisitor[] | undefined;
  readonly activeCommentId?: string | null | undefined;
  readonly onSelectComment?: ((id: string) => void) | undefined;
  readonly onPinComment?: ((anchor: CommentAnchor) => void) | undefined;
  readonly onSelect?: ((elementId: string | null) => void) | undefined;
  readonly onUpdateElement?: ((elementId: string, patch: ElementPatch) => void) | undefined;
  readonly className?: string | undefined;
}

type Handle = "nw" | "ne" | "sw" | "se" | "e" | "w" | "n" | "s";

interface DragState {
  readonly mode: "move" | Handle;
  readonly elementId: string;
  readonly startX: number;
  readonly startY: number;
  readonly origin: SlideBox;
}

const HANDLE_CLS: Readonly<Record<Handle, string>> = {
  nw: "-top-1.5 -left-1.5 cursor-nwse-resize",
  ne: "-top-1.5 -right-1.5 cursor-nesw-resize",
  sw: "-bottom-1.5 -left-1.5 cursor-nesw-resize",
  se: "-bottom-1.5 -right-1.5 cursor-nwse-resize",
  n: "-top-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize",
  s: "-bottom-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize",
  w: "top-1/2 -left-1.5 -translate-y-1/2 cursor-ew-resize",
  e: "top-1/2 -right-1.5 -translate-y-1/2 cursor-ew-resize",
};
const HANDLE_IDS: readonly Handle[] = ["nw", "ne", "sw", "se", "n", "s", "w", "e"];
const HANDLES: readonly { readonly id: Handle; readonly cls: string }[] = HANDLE_IDS.map((id) => ({
  id,
  cls: HANDLE_CLS[id],
}));

/** The box with the handle's edges moved as far as the mouse, wherever that is. */
function pulledBox(origin: SlideBox, mode: Handle, dx: number, dy: number): SlideBox {
  let { x, y, w, h } = origin;
  if (mode.includes("e")) {
    w += dx;
  }
  if (mode.includes("s")) {
    h += dy;
  }
  if (mode.includes("w")) {
    x += dx;
    w -= dx;
  }
  if (mode.includes("n")) {
    y += dy;
    h -= dy;
  }
  return { ...origin, x, y, w, h };
}

function useCanvasScale(ref: React.RefObject<HTMLDivElement | null>): number {
  const [scale, setScale] = useState(0.5);
  useEffect(() => {
    const node = ref.current;
    if (node === null) {
      return undefined;
    }
    const update = (): void => {
      // Its size in the page's own pixels, which a menu still growing open doesn't change.
      const { offsetWidth, offsetHeight } = node;
      if (offsetWidth > 0 && offsetHeight > 0) {
        setScale(Math.min(offsetWidth / SLIDE_WIDTH, offsetHeight / SLIDE_HEIGHT));
      }
    };
    update();
    if (typeof ResizeObserver === "undefined") {
      return undefined;
    }
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => {
      observer.disconnect();
    };
  }, [ref]);
  return scale;
}

function useElementDrag(
  drag: DragState | null,
  elements: readonly SlideElement[],
  scale: number,
  onUpdateElement: ((elementId: string, patch: ElementPatch) => void) | undefined,
  onGuides: (guides: readonly GuideLine[]) => void,
  onEnd: () => void,
): void {
  useEffect(() => {
    if (drag === null || onUpdateElement === undefined) {
      return undefined;
    }
    const others = elements.filter((item) => item.id !== drag.elementId);
    const onMove = (event: globalThis.MouseEvent): void => {
      const dx = (event.clientX - drag.startX) / Math.max(0.05, scale);
      const dy = (event.clientY - drag.startY) / Math.max(0.05, scale);
      if (drag.mode === "move") {
        const snapped = snapMoveBox(
          { ...drag.origin, x: drag.origin.x + dx, y: drag.origin.y + dy },
          others,
        );
        onGuides(snapped.guides);
        onUpdateElement(drag.elementId, {
          at: movedBox(drag.origin, snapped.x, snapped.y),
        });
      } else {
        const snapped = snapResizeBox(pulledBox(drag.origin, drag.mode, dx, dy), drag.mode, others);
        onGuides(snapped.guides);
        onUpdateElement(drag.elementId, { at: limitPulledEdges(snapped.box, drag.mode) });
      }
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onEnd);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onEnd);
    };
  }, [drag, elements, onEnd, onGuides, onUpdateElement, scale]);
}

function ResizeHandles({
  onStartDrag,
}: {
  readonly onStartDrag: (event: MouseEvent, mode: "move" | Handle) => void;
}): ReactNode {
  return HANDLES.map((handle) => (
    <div
      key={handle.id}
      onMouseDown={(event) => {
        onStartDrag(event, handle.id);
      }}
      className={`absolute size-3 rounded-full border-2 border-card bg-primary ${handle.cls}`}
    />
  ));
}

function CanvasElement(props: {
  readonly slide: Slide;
  readonly element: SlideElement;
  readonly context: SlideRenderContext;
  readonly editable: boolean;
  readonly isSelected: boolean;
  readonly editingText: boolean;
  readonly issue: SlideCheckIssue | undefined;
  readonly onStartDrag: (event: MouseEvent, mode: "move" | Handle) => void;
  readonly onStartEditText: () => void;
  readonly onChangeText: (content: string) => void;
  readonly onStopEditText: () => void;
}): ReactNode {
  const { element, editable, isSelected, issue } = props;
  const frameClass = isSelected
    ? "ring-2 ring-ring"
    : issue !== undefined
      ? "ring-2 ring-destructive"
      : "";
  return (
    <div
      onMouseDown={(event) => {
        props.onStartDrag(event, "move");
      }}
      onDoubleClick={(event) => {
        if (editable && element.kind === "text") {
          event.stopPropagation();
          props.onStartEditText();
        }
      }}
      style={boxPositionOf(element)}
      className={`${editable ? "cursor-move select-none" : ""} ${frameClass}`}
    >
      <SlideElementView
        slide={props.slide}
        element={element}
        context={props.context}
        still={editable}
        editingText={props.editingText}
        onChangeText={props.onChangeText}
        onStopEditingText={props.onStopEditText}
      />
      {issue !== undefined ? (
        <div
          title={issue.message}
          className="pointer-events-none absolute -top-7 right-0 rounded-chip bg-destructive px-2 py-0.5 text-caption font-semibold text-destructive-foreground"
        >
          {issue.code.replaceAll("_", " ")}
        </div>
      ) : null}
      {isSelected ? <ResizeHandles onStartDrag={props.onStartDrag} /> : null}
    </div>
  );
}

/** The theme's logo, when it is in the corner. */
function Logo({
  context: { theme, images },
  corner,
}: {
  readonly context: SlideRenderContext;
  readonly corner: SlideLogo["corner"];
}): ReactNode {
  const logo = theme?.logo;
  const picture = logo === undefined ? undefined : images.get(logo.asset);
  if (logo?.corner !== corner || picture === undefined) {
    return null;
  }
  const { h, w } = logoSize(logo.size);
  return (
    <img
      src={picture.dataUrl}
      alt="Logo"
      className="shrink-0 object-contain"
      style={{ height: `${String(h)}px`, maxWidth: `${String(w)}px` }}
    />
  );
}

/** What every slide shows around its own elements: the logo, the footer and the slide's number. */
export function SlideFooter({
  context,
  slideIndex,
  slideCount,
}: {
  readonly context: SlideRenderContext;
  readonly slideIndex: number;
  readonly slideCount: number;
}): ReactNode {
  const { theme } = context;
  if (theme === undefined) {
    return null;
  }
  const row = "pointer-events-none absolute right-20 left-20 flex items-center gap-6 text-caption";
  return (
    <>
      <div className={`${row} top-6 justify-between`}>
        <Logo context={context} corner="top_left" />
        <span />
        <Logo context={context} corner="top_right" />
      </div>
      <div
        className={`${row} bottom-6`}
        style={{
          color: theme.footerColor ?? themePalette(theme).muted,
          fontFamily: fontFamilyValue(theme.bodyFont),
          ...(theme.footerSize === undefined
            ? {}
            : { fontSize: `${String(theme.footerSize)}px`, lineHeight: 1.4 }),
        }}
      >
        <Logo context={context} corner="bottom_left" />
        <span className="flex-1">{theme.footer}</span>
        {theme.showSlideNumbers === true ? (
          <span className="tabular-nums">
            {String(slideIndex + 1)} / {String(slideCount)}
          </span>
        ) : null}
        <Logo context={context} corner="bottom_right" />
      </div>
    </>
  );
}

function SnapGuides({ guides }: { readonly guides: readonly GuideLine[] }): ReactNode {
  return guides.map((guide, index) => {
    const isElement = guide.source === "element";
    if (guide.axis === "x") {
      return (
        <div
          key={`x-${guide.source}-${String(guide.pos)}-${String(index)}`}
          className={`pointer-events-none absolute border-l-2 ${
            isElement ? "border-dashed border-ring" : "border-primary"
          }`}
          style={{
            left: `${String(guide.pos)}px`,
            top: `${String(guide.start)}px`,
            height: `${String(Math.max(1, guide.end - guide.start))}px`,
            zIndex: 999,
          }}
        />
      );
    }
    return (
      <div
        key={`y-${guide.source}-${String(guide.pos)}-${String(index)}`}
        className={`pointer-events-none absolute border-t-2 ${
          isElement ? "border-dashed border-ring" : "border-primary"
        }`}
        style={{
          top: `${String(guide.pos)}px`,
          left: `${String(guide.start)}px`,
          width: `${String(Math.max(1, guide.end - guide.start))}px`,
          zIndex: 999,
        }}
      />
    );
  });
}

function issuesMapFor(
  slideId: string,
  issues: readonly SlideCheckIssue[],
): Map<string, SlideCheckIssue> {
  return new Map(
    issues
      .filter((issue) => issue.slideId === slideId && issue.elementId !== undefined)
      .map((issue) => [issue.elementId ?? "", issue]),
  );
}

function SlideElementsLayer(props: {
  readonly slide: Slide;
  readonly context: SlideRenderContext;
  readonly editable: boolean;
  readonly selectedId: string | null;
  readonly activeEditingId: string | null;
  readonly issueByElement: Map<string, SlideCheckIssue> | undefined;
  readonly onBeginDrag: (element: SlideElement, event: MouseEvent, mode: "move" | Handle) => void;
  readonly onStartEditText: (id: string) => void;
  readonly onChangeText: (id: string, content: string) => void;
  readonly onStopEditText: () => void;
}): ReactNode {
  return inLayerOrder(props.slide.elements).map((element) => (
    <CanvasElement
      key={element.id}
      slide={props.slide}
      element={element}
      context={props.context}
      editable={props.editable}
      isSelected={props.editable && props.selectedId === element.id}
      editingText={props.activeEditingId === element.id}
      issue={props.issueByElement?.get(element.id)}
      onStartDrag={(event, mode) => {
        props.onBeginDrag(element, event, mode);
      }}
      onStartEditText={() => {
        props.onStartEditText(element.id);
      }}
      onChangeText={(content) => {
        props.onChangeText(element.id, content);
      }}
      onStopEditText={props.onStopEditText}
    />
  ));
}

function stageStyleOf(scale: number, bg: string) {
  return {
    width: `${String(SLIDE_WIDTH)}px`,
    height: `${String(SLIDE_HEIGHT)}px`,
    transform: `scale(${String(scale)})`,
    transformOrigin: "center center",
    backgroundColor: bg,
  };
}

function maybeCommentOverlay(props: SlideCanvasProps, scale: number): ReactNode {
  if (props.onSelectComment === undefined || props.onPinComment === undefined) {
    return null;
  }
  return (
    <CommentOverlay
      slide={props.slide}
      scale={scale}
      commentMode={props.commentMode === true}
      comments={props.comments ?? []}
      activeCommentId={props.activeCommentId ?? null}
      onSelectComment={props.onSelectComment}
      onPinComment={props.onPinComment}
    />
  );
}

function useSlideCanvasInteraction(props: SlideCanvasProps, scale: number) {
  const editable = props.editable === true;
  const selectedId = props.selectedId ?? null;
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [guides, setGuides] = useState<readonly GuideLine[]>([]);
  // Text let go of closes, so that selecting it again later doesn't open it.
  if (editingTextId !== null && editingTextId !== selectedId) {
    setEditingTextId(null);
  }
  const activeEditingId = editable && selectedId === editingTextId ? editingTextId : null;
  useElementDrag(drag, props.slide.elements, scale, props.onUpdateElement, setGuides, () => {
    setDrag(null);
    setGuides([]);
  });
  const beginDrag = (element: SlideElement, event: MouseEvent, mode: "move" | Handle): void => {
    if (!editable) {
      return;
    }
    // The canvas takes any press that reaches it as one beside the elements.
    event.stopPropagation();
    if (activeEditingId === element.id) {
      return;
    }
    props.onSelect?.(element.id);
    setDrag({
      mode,
      elementId: element.id,
      startX: event.clientX,
      startY: event.clientY,
      origin: element.at,
    });
  };
  return { editable, selectedId, activeEditingId, guides, setEditingTextId, beginDrag };
}

export function SlideCanvas(props: SlideCanvasProps): ReactNode {
  const { slide, slideIndex, slideCount, context } = props;
  const hostRef = useRef<HTMLDivElement>(null);
  const scale = useCanvasScale(hostRef);
  const ix = useSlideCanvasInteraction(props, scale);
  const issueByElement =
    props.showQaBadges === true ? issuesMapFor(slide.id, props.issues ?? []) : undefined;

  return (
    <div
      ref={hostRef}
      className={`relative flex aspect-video w-full items-center justify-center overflow-hidden ${props.className ?? ""}`}
      // The browser's own drag, of a picture or selected text, would take the mouse from ours.
      onDragStart={(event) => {
        event.preventDefault();
      }}
      onMouseDown={() => {
        if (ix.editable) {
          ix.setEditingTextId(null);
          props.onSelect?.(null);
        }
      }}
    >
      <div
        className="relative shrink-0 overflow-hidden shadow-card"
        style={stageStyleOf(scale, slideBgOf(slide, context))}
      >
        <SlideElementsLayer
          slide={slide}
          context={context}
          editable={ix.editable}
          selectedId={ix.selectedId}
          activeEditingId={ix.activeEditingId}
          issueByElement={issueByElement}
          onBeginDrag={ix.beginDrag}
          onStartEditText={(id) => {
            props.onSelect?.(id);
            ix.setEditingTextId(id);
          }}
          onChangeText={(id, content) => {
            props.onUpdateElement?.(id, { content });
          }}
          onStopEditText={() => {
            ix.setEditingTextId(null);
          }}
        />
        <SnapGuides guides={ix.guides} />
        <SlideFooter context={context} slideIndex={slideIndex} slideCount={slideCount} />
        <VisitorFrames slide={slide} visitors={props.visitors ?? []} />
        {maybeCommentOverlay(props, scale)}
      </div>
    </div>
  );
}
