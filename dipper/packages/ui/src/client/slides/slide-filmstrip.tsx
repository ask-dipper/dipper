// The rail of small slides beside the canvas: picks one, and for an editor reorders, hides,
// duplicates and deletes them.
import { CopyIcon, EyeIcon, EyeOffIcon, Trash2Icon } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { DeckVisitor, Slide } from "@dipper/core/browser";
import { VisitorStack } from "./presence.tsx";
import { SlideCanvas } from "./slide-canvas.tsx";
import type { SlideRenderContext } from "./slide-elements.tsx";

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
    <div className="flex items-center gap-0.5">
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
export function SlideThumb({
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
  /** Who else is on the slide. */
  readonly visitors: readonly DeckVisitor[];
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
      {props.visitors.length === 0 ? null : (
        <div className="pointer-events-none absolute top-1 left-1">
          <VisitorStack visitors={props.visitors} size={18} />
        </div>
      )}
      {editable ? (
        <div className="absolute right-1 bottom-1 rounded-md bg-card/90 px-0.5 opacity-0 shadow-card transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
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

interface SlideFilmstripProps {
  readonly slides: readonly Slide[];
  readonly activeId: string | undefined;
  readonly editable: boolean;
  readonly context: SlideRenderContext;
  readonly visitors: readonly DeckVisitor[];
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

export function SlideFilmstrip(props: SlideFilmstripProps): ReactNode {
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
          visitors={props.visitors.filter((each) => each.slide === slide.id)}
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
