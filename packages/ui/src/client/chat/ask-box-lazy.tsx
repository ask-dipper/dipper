// The ask box's editor is a third of the app's code and only the ask box draws with it, so it
// loads when an ask box first shows and not with the page: an app or the Data page opened with
// chat closed never downloads it. Once loaded, an ask box draws with it at once.
import { createElement, useEffect, useState, type ComponentProps, type ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";
import type { AskBox as LoadedAskBox } from "./ask-box.tsx";

type Box = typeof LoadedAskBox;

let box: Box | undefined;

async function load(): Promise<Box> {
  const loaded = (await import("./ask-box.tsx")).AskBox;
  box = loaded;
  return loaded;
}

/** Loads the ask box's editor ahead of the first ask box. */
export async function loadAskBox(): Promise<void> {
  await load();
}

interface PendingProps {
  readonly placeholder: string;
  readonly className: string | undefined;
  /** Whether the box has the toolbar the thinking picker sits in, which makes it a row taller. */
  readonly withToolbar: boolean;
}

/**
 * The box's outline and placeholder, the size the empty box takes, for the moment its editor takes
 * to load. It takes no typing: the editor takes the keyboard as soon as it shows.
 */
function PendingAskBox({ placeholder, className, withToolbar }: PendingProps): ReactNode {
  return (
    <div
      aria-busy="true"
      className={cn(
        "relative flex min-w-0 flex-col rounded-[22px] border bg-card p-1.5 pl-4 shadow-card",
        className,
      )}
    >
      <div className={withToolbar ? "flex min-w-0 flex-col" : "flex min-w-0 items-end gap-2"}>
        <p className="my-2 min-h-5 min-w-0 flex-1 self-center truncate text-[14px] leading-5 text-fg-3">
          {placeholder}
        </p>
        <div className={cn("size-9 shrink-0", withToolbar ? "mt-1" : "")} />
      </div>
    </div>
  );
}

/** The loaded ask box, or why it couldn't load. */
type Loading = { readonly box: Box | undefined } | { readonly failed: Error };

/**
 * The loaded ask box, once it is. React's own lazy loading is not used here: it can hold a loaded
 * component's first draw back for a moment before showing it, and the editor destroys itself when
 * it is drawn but not shown at once.
 */
function useAskBox(): Box | undefined {
  const [loading, setLoading] = useState<Loading>(() => ({ box }));
  const waiting = "box" in loading && loading.box === undefined;
  useEffect(() => {
    if (!waiting) {
      return undefined;
    }
    let shown = true;
    const keep = (next: Loading): void => {
      if (shown) {
        setLoading(next);
      }
    };
    load().then(
      (loaded) => {
        keep({ box: loaded });
      },
      (error: unknown) => {
        keep({ failed: error instanceof Error ? error : new Error(String(error)) });
      },
    );
    return () => {
      shown = false;
    };
  }, [waiting]);
  if ("failed" in loading) {
    // The page's error boundary says so, as it does for any part of the app that can't load.
    throw loading.failed;
  }
  return loading.box;
}

/** The ask box, showing its outline for the moment its editor takes to load. */
export function AskBox(props: ComponentProps<Box>): ReactNode {
  const Drawn = useAskBox();
  return Drawn === undefined ? (
    <PendingAskBox
      placeholder={props.placeholder}
      className={props.className}
      withToolbar={props.thinking !== undefined}
    />
  ) : (
    createElement(Drawn, props)
  );
}
