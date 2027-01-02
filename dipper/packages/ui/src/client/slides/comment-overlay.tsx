// On-canvas spatial comment pins, region highlight boxes, and drag-to-pin region selector.
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  intersectingElementIds,
  SLIDE_HEIGHT,
  SLIDE_WIDTH,
  type CommentAnchor,
  type CommentRegion,
  type Slide,
  type SlideCommentThread,
} from "@dipper/core/browser";
import { inLayerOrder } from "./slide-elements.tsx";

interface CommentOverlayProps {
  readonly slide: Slide;
  readonly scale: number;
  readonly commentMode: boolean;
  readonly comments: readonly SlideCommentThread[];
  readonly activeCommentId: string | null;
  readonly onSelectComment: (id: string) => void;
  readonly onPinComment: (anchor: CommentAnchor) => void;
}

interface RegionDraft {
  readonly startX: number;
  readonly startY: number;
  readonly curX: number;
  readonly curY: number;
}

function normalizedBox(draft: RegionDraft): CommentRegion {
  const x = Math.max(0, Math.min(SLIDE_WIDTH, Math.round(Math.min(draft.startX, draft.curX))));
  const y = Math.max(0, Math.min(SLIDE_HEIGHT, Math.round(Math.min(draft.startY, draft.curY))));
  const x2 = Math.max(0, Math.min(SLIDE_WIDTH, Math.round(Math.max(draft.startX, draft.curX))));
  const y2 = Math.max(0, Math.min(SLIDE_HEIGHT, Math.round(Math.max(draft.startY, draft.curY))));
  return { x, y, w: Math.max(8, x2 - x), h: Math.max(8, y2 - y) };
}

function pointOnCanvas(
  layer: HTMLElement,
  event: { readonly clientX: number; readonly clientY: number },
  scale: number,
): { x: number; y: number } {
  const rect = layer.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) / Math.max(0.05, scale),
    y: (event.clientY - rect.top) / Math.max(0.05, scale),
  };
}

function hitElementAt(slide: Slide, x: number, y: number): string | undefined {
  return inLayerOrder(slide.elements).findLast(
    (el) => x >= el.at.x && x <= el.at.x + el.at.w && y >= el.at.y && y <= el.at.y + el.at.h,
  )?.id;
}

function PinBadge({
  index,
  active,
  aimedAtDipper,
  left,
  top,
  onClick,
}: {
  readonly index: number;
  readonly active: boolean;
  readonly aimedAtDipper: boolean;
  readonly left: number;
  readonly top: number;
  readonly onClick: () => void;
}): ReactNode {
  const tone = active
    ? "bg-primary text-primary-foreground ring-2 ring-ring"
    : aimedAtDipper
      ? "bg-primary text-primary-foreground"
      : "bg-card text-foreground border border-border";
  return (
    <button
      type="button"
      aria-label={`Open comment ${String(index + 1)}`}
      onMouseDown={(event) => {
        event.stopPropagation();
      }}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      style={{
        position: "absolute",
        left: `${String(left)}px`,
        top: `${String(top)}px`,
        zIndex: 960,
      }}
      className={`flex size-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full text-label font-bold shadow-pop ${tone}`}
    >
      {String(index + 1)}
    </button>
  );
}

function RegionPin({
  thread,
  index,
  active,
  onSelect,
}: {
  readonly thread: SlideCommentThread;
  readonly index: number;
  readonly active: boolean;
  readonly onSelect: () => void;
}): ReactNode {
  if (thread.anchor.kind !== "region") {
    return null;
  }
  const { x, y, w, h } = thread.anchor.box;
  return (
    <div>
      <div
        onClick={(event) => {
          event.stopPropagation();
          onSelect();
        }}
        style={{
          position: "absolute",
          left: `${String(x)}px`,
          top: `${String(y)}px`,
          width: `${String(w)}px`,
          height: `${String(h)}px`,
          zIndex: 950,
        }}
        className={`cursor-pointer rounded-md border-2 border-dashed ${active ? "border-ring bg-muted/30" : "border-primary/60 bg-muted/15"}`}
      />
      <PinBadge
        index={index}
        active={active}
        aimedAtDipper={thread.aimedAtDipper === true}
        left={x}
        top={y}
        onClick={onSelect}
      />
    </div>
  );
}

function ThreadPins({
  slide,
  comments,
  activeCommentId,
  onSelectComment,
}: {
  readonly slide: Slide;
  readonly comments: readonly SlideCommentThread[];
  readonly activeCommentId: string | null;
  readonly onSelectComment: (id: string) => void;
}): ReactNode {
  const open = comments.filter((t) => t.status === "open" && t.anchor.slideId === slide.id);
  return open.map((thread, index) => {
    const active = thread.id === activeCommentId;
    const anchor = thread.anchor;
    if (anchor.kind === "region") {
      return (
        <RegionPin
          key={thread.id}
          thread={thread}
          index={index}
          active={active}
          onSelect={() => {
            onSelectComment(thread.id);
          }}
        />
      );
    }
    const target = slide.elements.find((el) => el.id === anchor.elementId);
    if (target === undefined) {
      return null;
    }
    return (
      <PinBadge
        key={thread.id}
        index={index}
        active={active}
        aimedAtDipper={thread.aimedAtDipper === true}
        left={target.at.x + target.at.w}
        top={target.at.y}
        onClick={() => {
          onSelectComment(thread.id);
        }}
      />
    );
  });
}

function resolvePinAnchor(slide: Slide, current: RegionDraft): CommentAnchor {
  if (
    Math.abs(current.curX - current.startX) < 14 &&
    Math.abs(current.curY - current.startY) < 14
  ) {
    const hit = hitElementAt(slide, current.startX, current.startY);
    if (hit !== undefined) {
      return { kind: "element", slideId: slide.id, elementId: hit };
    }
  }
  const box = normalizedBox(current);
  return {
    kind: "region",
    slideId: slide.id,
    box,
    elementIds: intersectingElementIds(box, slide.elements),
  };
}

function CommentPinLayer({
  slide,
  scale,
  onPinComment,
}: {
  readonly slide: Slide;
  readonly scale: number;
  readonly onPinComment: (anchor: CommentAnchor) => void;
}): ReactNode {
  const layer = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<RegionDraft | null>(null);
  // On the window, since a box is often let go past the slide's edge.
  useEffect(() => {
    const canvas = layer.current;
    if (draft === null || canvas === null) {
      return undefined;
    }
    const onMove = (event: MouseEvent): void => {
      const pt = pointOnCanvas(canvas, event, scale);
      setDraft({ ...draft, curX: pt.x, curY: pt.y });
    };
    const onUp = (): void => {
      onPinComment(resolvePinAnchor(slide, draft));
      setDraft(null);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [draft, onPinComment, scale, slide]);
  const preview = draft === null ? null : normalizedBox(draft);
  return (
    <div
      ref={layer}
      aria-label="Pin comment on slide"
      className="absolute inset-0 cursor-crosshair"
      style={{ zIndex: 940 }}
      onMouseDown={(event) => {
        event.stopPropagation();
        const pt = pointOnCanvas(event.currentTarget, event, scale);
        setDraft({ startX: pt.x, startY: pt.y, curX: pt.x, curY: pt.y });
      }}
    >
      {preview !== null ? (
        <div
          className="pointer-events-none absolute rounded-md border-2 border-dashed border-ring bg-muted/25"
          style={{
            left: `${String(preview.x)}px`,
            top: `${String(preview.y)}px`,
            width: `${String(preview.w)}px`,
            height: `${String(preview.h)}px`,
          }}
        />
      ) : null}
    </div>
  );
}

export function CommentOverlay(props: CommentOverlayProps): ReactNode {
  return (
    <>
      <ThreadPins
        slide={props.slide}
        comments={props.comments}
        activeCommentId={props.activeCommentId}
        onSelectComment={props.onSelectComment}
      />
      {props.commentMode ? (
        <CommentPinLayer
          slide={props.slide}
          scale={props.scale}
          onPinComment={props.onPinComment}
        />
      ) : null}
    </>
  );
}
