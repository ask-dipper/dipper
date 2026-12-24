import { useLayoutEffect, useRef, type RefObject } from "react";

interface ReplyScroll {
  readonly viewport: RefObject<HTMLDivElement | null>;
  readonly contents: RefObject<HTMLDivElement | null>;
}

/** Keep the latest reply in view as charts and Markdown load, unless the reader scrolls up. */
export function useFollowReplies(conversation: string | undefined, targetId?: string): ReplyScroll {
  const viewport = useRef<HTMLDivElement>(null);
  const contents = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = viewport.current;
    const list = contents.current;
    if (box === null || list === null) {
      return;
    }
    const source =
      targetId !== undefined && targetId.length > 0 ? document.getElementById(targetId) : null;
    if (source && list.contains(source)) {
      // A routine can link straight to the message that started it. Keep that message
      // in view as earlier charts load, until the reader chooses another position.
      let position = box.scrollTop;
      const anchor = new ResizeObserver(() => {
        source.scrollIntoView({ block: "center" });
        position = box.scrollTop;
      });
      const release = () => {
        if (Math.abs(position - box.scrollTop) > 2) {
          anchor.disconnect();
        }
      };
      anchor.observe(list);
      box.addEventListener("scroll", release);
      return () => {
        anchor.disconnect();
        box.removeEventListener("scroll", release);
      };
    }
    // The last bottom we followed, or undefined while the person reads older messages.
    let bottom: { top: number; height: number } | undefined = { top: 0, height: 0 };
    const follow = (): void => {
      if (bottom !== undefined) {
        box.scrollTo({ top: box.scrollHeight });
        bottom = { top: box.scrollTop, height: box.clientHeight };
      }
    };
    const onScroll = (): void => {
      const top = box.scrollTop;
      // scrollTop can be fractional even when the other measurements are rounded.
      const atEnd = (height: number) => box.scrollHeight - height - top <= 2;
      // A late scroll event or the browser anchoring a row as Markdown loads can move
      // us down. On resize the text may reflow at the old height before the box shrinks.
      if (bottom !== undefined && (top >= bottom.top || atEnd(bottom.height))) {
        return;
      }
      const height = box.clientHeight;
      bottom = atEnd(height) ? { top, height } : undefined;
    };
    const observer = new ResizeObserver(follow);
    observer.observe(box);
    observer.observe(list);
    box.addEventListener("scroll", onScroll);
    return () => {
      observer.disconnect();
      box.removeEventListener("scroll", onScroll);
    };
  }, [conversation, targetId]);
  return { viewport, contents };
}
