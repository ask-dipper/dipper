// The frame every "New in Dipper" picture is drawn in: a close crop of a real screen with sample
// data, on Dipper's hills, with one thing ringed. `pnpm news:pictures` waits for data-news-ready.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "../src/vendor/shadcn/utils.ts";
import { Wallpaper } from "../src/client/pages/home/scene.tsx";

interface NewsStageProps {
  readonly children: ReactNode;
  /** Finds the one thing to ring, once it is drawn. */
  readonly ring?: ((root: HTMLElement) => Element | null | undefined) | undefined;
  /** Opens or picks something first, as a story's play function does. */
  readonly play?: ((root: HTMLElement) => Promise<void> | void) | undefined;
}

/** Every picture is this size, so Inbox never moves as one loads. */
export function NewsStage({ children, ring, play }: NewsStageProps): ReactNode {
  const root = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const stage = root.current;
    if (stage === null) {
      return;
    }
    const watch = new MutationObserver(look);
    function look(): void {
      const found = stage && ring?.(stage);
      if (found instanceof HTMLElement) {
        watch.disconnect();
        if (document.activeElement instanceof HTMLElement) {
          // A step that clicked leaves a focus ring of its own.
          document.activeElement.blur();
        }
        found.style.outline = "2px solid var(--theme-accent)";
        found.style.outlineOffset = "3px";
        setReady(true);
      }
    }
    const start = async (): Promise<void> => {
      try {
        await play?.(stage);
      } catch (error) {
        // Closing the story stops its steps halfway, which is no problem of the picture's.
        if (stage.isConnected) {
          throw error;
        }
        return;
      }
      if (ring === undefined) {
        setReady(true);
      } else {
        watch.observe(stage, { childList: true, subtree: true });
        look();
      }
    };
    void start();
    return () => {
      watch.disconnect();
    };
  }, [ring, play]);
  return (
    <div
      ref={root}
      data-news-picture
      data-news-ready={ready || undefined}
      className="relative h-[405px] w-[720px] overflow-clip"
    >
      <Wallpaper scene="hills" className="size-full">
        {children}
      </Wallpaper>
    </div>
  );
}

interface CropProps {
  readonly children: ReactNode;
  /** How wide the screen is drawn, and the corner of it the crop starts from. */
  readonly screen: number;
  readonly x?: number;
  readonly y?: number;
  /** Draws the screen smaller, so more of it fits. A menu it opens keeps its real size. */
  readonly zoom?: number;
  /** Where the crop sits in the picture, and its size. */
  readonly className?: string;
}

/** Part of a screen. It clips instead of hiding, so focusing something inside can't scroll it. */
export function Crop({
  children,
  screen,
  x = 0,
  y = 0,
  zoom = 1,
  className,
}: CropProps): ReactNode {
  return (
    <div
      className={cn(
        "absolute top-9 left-[50px] h-[333px] w-[620px] overflow-clip rounded-card bg-background shadow-pop",
        className,
      )}
    >
      <div className="absolute h-[900px]" style={{ width: screen, left: -x, top: -y, zoom }}>
        {children}
      </div>
    </div>
  );
}

/** The smallest element whose own words are these. */
export const wordsIn = (root: HTMLElement, words: string): HTMLElement | undefined =>
  [...root.querySelectorAll<HTMLElement>("*")].findLast(
    (element) => element.textContent.trim() === words,
  );
