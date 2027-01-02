// True full-screen presentation mode with host-owned keyboard navigation (concept/slides.md#navigation-and-presenting).
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeftIcon, ChevronRightIcon, Grid2x2Icon, XIcon } from "lucide-react";
import type { Slide } from "@dipper/core/browser";
import { isModified } from "../navigation/keys.ts";
import { useHeldIndex } from "./held-index.ts";
import { SlideCanvas } from "./slide-canvas.tsx";
import { SlideThumb } from "./slide-filmstrip.tsx";
import type { SlideRenderContext } from "./slide-elements.tsx";

interface PresentModeProps {
  readonly slides: readonly Slide[];
  readonly initialIndex: number;
  readonly context: SlideRenderContext;
  readonly onExit: (currentIndex: number) => void;
}

const NEXT_KEYS = new Set(["ArrowRight", "ArrowDown", " ", "PageDown"]);
const PREV_KEYS = new Set(["ArrowLeft", "ArrowUp", "PageUp"]);

/** Fills the screen, and exits when the browser leaves full screen, as its own Esc does. */
function useFullscreenContainer(
  ref: React.RefObject<HTMLDivElement | null>,
  onExit: () => void,
): void {
  useEffect(() => {
    const onChange = (): void => {
      if (document.fullscreenElement === null) {
        onExit();
      }
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
    };
  }, [onExit]);
  useEffect(() => {
    const node = ref.current;
    if (node === null || typeof node.requestFullscreen !== "function") {
      return undefined;
    }
    node.requestFullscreen().catch(() => undefined);
    return () => {
      if (document.fullscreenElement !== null && typeof document.exitFullscreen === "function") {
        document.exitFullscreen().catch(() => undefined);
      }
    };
  }, [ref]);
}

function handleDigitKey(
  key: string,
  digits: React.RefObject<string>,
  count: number,
  jumpTo: (target: number) => void,
): void {
  if (/^\d$/.test(key)) {
    digits.current = (digits.current + key).slice(-3);
  } else if (key === "Enter" && digits.current !== "") {
    const target = Number.parseInt(digits.current, 10) - 1;
    digits.current = "";
    if (target >= 0 && target < count) {
      jumpTo(target);
    }
  }
}

function usePresentKeys(
  count: number,
  step: (delta: number) => void,
  jumpTo: (target: number) => void,
  toggleOverview: () => void,
  onExit: () => void,
): void {
  const digits = useRef("");
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (isModified(event)) {
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onExit();
      } else if (event.key === "g" || event.key === "G") {
        event.preventDefault();
        toggleOverview();
      } else if (NEXT_KEYS.has(event.key)) {
        event.preventDefault();
        step(1);
      } else if (PREV_KEYS.has(event.key)) {
        event.preventDefault();
        step(-1);
      } else if (event.key === "Home") {
        event.preventDefault();
        jumpTo(0);
      } else if (event.key === "End") {
        event.preventDefault();
        jumpTo(Math.max(0, count - 1));
      } else {
        handleDigitKey(event.key, digits, count, jumpTo);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
    };
  }, [count, jumpTo, onExit, step, toggleOverview]);
}

function PresentControls({
  index,
  count,
  visible,
  onStep,
  onToggleOverview,
  onExit,
}: {
  readonly index: number;
  readonly count: number;
  readonly visible: boolean;
  readonly onStep: (delta: number) => void;
  readonly onToggleOverview: () => void;
  readonly onExit: () => void;
}): ReactNode {
  const cls = "rounded-full p-1.5 hover:bg-muted disabled:opacity-40";
  return (
    <div
      className={`fixed bottom-5 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full border border-border/40 bg-card/95 px-2.5 py-1.5 text-foreground shadow-pop ${
        visible ? "opacity-100" : "pointer-events-none opacity-0"
      }`}
    >
      <button
        type="button"
        aria-label="Previous slide"
        disabled={index === 0}
        onClick={() => {
          onStep(-1);
        }}
        className={cls}
      >
        <ChevronLeftIcon className="size-4" />
      </button>
      <span className="px-2 text-caption font-medium tabular-nums">
        {String(index + 1)} / {String(count)}
      </span>
      <button
        type="button"
        aria-label="Next slide"
        disabled={index >= count - 1}
        onClick={() => {
          onStep(1);
        }}
        className={cls}
      >
        <ChevronRightIcon className="size-4" />
      </button>
      <div className="mx-1 h-4 w-px bg-border" />
      <button type="button" aria-label="Slide overview" onClick={onToggleOverview} className={cls}>
        <Grid2x2Icon className="size-4" />
      </button>
      <button type="button" aria-label="Exit full screen" onClick={onExit} className={cls}>
        <XIcon className="size-4" />
      </button>
    </div>
  );
}

function PresentOverview({
  slides,
  activeIndex,
  context,
  onPick,
}: {
  readonly slides: readonly Slide[];
  readonly activeIndex: number;
  readonly context: SlideRenderContext;
  readonly onPick: (index: number) => void;
}): ReactNode {
  return (
    <div className="grid max-h-full w-full max-w-6xl grid-cols-2 gap-4 overflow-y-auto p-6 md:grid-cols-3">
      {slides.map((slide, i) => (
        <div
          key={slide.id}
          className={`relative flex flex-col gap-1.5 rounded-card border p-2 ${
            i === activeIndex ? "border-ring bg-card/10" : "border-border/30 bg-card/5"
          }`}
        >
          <SlideThumb slide={slide} index={i} count={slides.length} context={context} />
          <button
            type="button"
            onClick={() => {
              onPick(i);
            }}
            className="truncate text-left text-caption text-primary-foreground/80 after:absolute after:inset-0"
          >
            {String(i + 1)}. {slide.title ?? slide.id}
          </button>
        </div>
      ))}
    </div>
  );
}

function useAutoHideControls() {
  const [visible, setVisible] = useState(true);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const hideSoon = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      setVisible(false);
    }, 2400);
  }, []);
  const wake = useCallback(() => {
    setVisible(true);
    hideSoon();
  }, [hideSoon]);
  // From the start, for a person who presents with keys and never moves the mouse.
  useEffect(() => {
    hideSoon();
    return () => {
      clearTimeout(timer.current);
    };
  }, [hideSoon]);
  return { visible, wake };
}

function PresentStage({
  slides,
  index,
  overview,
  context,
  onPick,
}: {
  readonly slides: readonly Slide[];
  readonly index: number;
  readonly overview: boolean;
  readonly context: SlideRenderContext;
  readonly onPick: (target: number) => void;
}): ReactNode {
  if (overview) {
    return (
      <PresentOverview slides={slides} activeIndex={index} context={context} onPick={onPick} />
    );
  }
  const active = slides[index];
  if (active === undefined) {
    return null;
  }
  return (
    <div className="flex h-full w-full max-w-[178vh] items-center justify-center">
      <SlideCanvas slide={active} slideIndex={index} slideCount={slides.length} context={context} />
    </div>
  );
}

/** Which slide is on the screen, and moving between them. */
function useShownSlide(slides: readonly Slide[], initialIndex: number) {
  // By id, so a slide someone else adds or takes out doesn't change which one is on the screen.
  const [shown, setShown] = useState(() => slides[initialIndex]?.id ?? "");
  const index = useHeldIndex(slides, shown);
  const move = useCallback(
    (delta: number) => {
      setShown((id) => {
        const at = slides.findIndex((slide) => slide.id === id);
        const from = at === -1 ? index : at;
        return slides[Math.max(0, Math.min(slides.length - 1, from + delta))]?.id ?? id;
      });
    },
    [slides, index],
  );
  const show = useCallback(
    (target: number) => {
      setShown((id) => slides[target]?.id ?? id);
    },
    [slides],
  );
  return { index, move, show };
}

export function PresentMode({
  slides,
  initialIndex,
  context,
  onExit,
}: PresentModeProps): ReactNode {
  const containerRef = useRef<HTMLDivElement>(null);
  const { index, move, show } = useShownSlide(slides, initialIndex);
  const [overview, setOverview] = useState(false);
  const controls = useAutoHideControls();
  const handleExit = useCallback(() => {
    onExit(index);
  }, [index, onExit]);
  useFullscreenContainer(containerRef, handleExit);
  const step = useCallback(
    (delta: number) => {
      setOverview(false);
      move(delta);
    },
    [move],
  );
  const jumpTo = useCallback(
    (target: number) => {
      setOverview(false);
      show(target);
    },
    [show],
  );
  const toggleOverview = useCallback(() => {
    setOverview((prev) => !prev);
  }, []);
  usePresentKeys(slides.length, step, jumpTo, toggleOverview, handleExit);

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-label="Presentation mode"
      className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-primary p-4"
      onMouseMove={controls.wake}
    >
      <PresentStage
        slides={slides}
        index={index}
        overview={overview}
        context={context}
        onPick={jumpTo}
      />
      <PresentControls
        index={index}
        count={slides.length}
        visible={controls.visible}
        onStep={step}
        onToggleOverview={toggleOverview}
        onExit={handleExit}
      />
    </div>
  );
}
