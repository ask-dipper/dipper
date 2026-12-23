// The sandboxed frame a custom component's code runs in (concept/custom-components.md#safety), and
// the messages between it and the page. The frame has no network and no way to reach the page but
// these messages, each of which is checked.
import { useEffect, useEffectEvent, useRef, type ReactNode, type RefObject } from "react";
import { Value } from "typebox/value";
import { cn } from "../../vendor/shadcn/utils.ts";
import { pressOnPage } from "../custom-app/bridge.ts";
import { FrameMessage, type Offer } from "./messages.ts";
import type { Sent } from "./sent.ts";
import { createPressed } from "./set-input.ts";

/** What the page does with what the frame says. */
export interface FrameHandlers {
  /** Whether the frame has drawn the last `sent`. */
  readonly onDrawn: (drawn: boolean) => void;
  readonly onError: (message: string) => void;
  readonly onOffer: (offer: Offer | null) => void;
  /** Changes an input, or says why not. */
  readonly onSetInput: (name: string, value: unknown) => string | undefined;
}

export interface ComponentFrameProps {
  readonly url: string;
  readonly title: string;
  /** What the code draws. Undefined until its datasets load. */
  readonly sent: Sent | undefined;
  readonly chart: Readonly<Record<string, string>>;
  readonly hidden: boolean;
  /** Newer results are loading, and the frame still shows the last. */
  readonly dimmed: boolean;
  readonly handlers: FrameHandlers;
}

type FrameRef = RefObject<HTMLIFrameElement | null>;

const NOT_PRESSED = "A component can change a filter only after the person clicks or types in it.";

function themeOf(chart: ComponentFrameProps["chart"]): Readonly<Record<string, unknown>> {
  const html = document.documentElement;
  return {
    type: "dipper:theme",
    dark: html.classList.contains("dark"),
    accent: html.getAttribute("data-accent"),
    vars: chart,
  };
}

/** Hands on each message that comes from this frame and reads as one of its own. */
function useFrameMessages(frame: FrameRef, handle: (message: FrameMessage) => void): void {
  const onMessage = useEffectEvent(handle);
  useEffect(() => {
    const listen = (event: MessageEvent<unknown>): void => {
      const own = frame.current?.contentWindow;
      // A sandboxed frame without allow-same-origin always has the opaque "null" origin.
      if (own === undefined || own === null || event.source !== own || event.origin !== "null") {
        return;
      }
      if (Value.Check(FrameMessage, event.data)) {
        onMessage(event.data);
      }
    };
    window.addEventListener("message", listen);
    return () => {
      window.removeEventListener("message", listen);
    };
  }, [frame]);
}

/** Runs `post` when the page changes between light and dark, its accent, or its chart colors. */
function useThemeChange(chart: ComponentFrameProps["chart"], post: () => void): void {
  const onChange = useEffectEvent(post);
  useEffect(() => {
    onChange();
    const observer = new MutationObserver(() => {
      onChange();
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-accent"],
    });
    return () => {
      observer.disconnect();
    };
  }, [chart]);
}

/** Sends the frame its props and theme once it asks, then whenever they change. */
function useHost(
  frame: FrameRef,
  { sent, chart, handlers }: Pick<ComponentFrameProps, "sent" | "chart" | "handlers">,
): void {
  const seq = useRef(0);
  const ready = useRef(false);
  const pressed = useRef<() => Promise<boolean>>(undefined);
  const post = (message: Readonly<Record<string, unknown>>): void => {
    // The frame's origin is opaque, so there is no name to post to.
    frame.current?.contentWindow?.postMessage(message, "*");
  };
  const postTheme = (): void => {
    if (ready.current) {
      post(themeOf(chart));
    }
  };
  const postProps = (): void => {
    if (ready.current && sent !== undefined) {
      seq.current += 1;
      handlers.onDrawn(false);
      post({ type: "dipper:props", seq: seq.current, ...sent });
    }
  };
  const answer = async (id: number, name: string, value: unknown): Promise<void> => {
    pressed.current ??= createPressed(() => frame.current);
    const error = (await pressed.current()) ? handlers.onSetInput(name, value) : NOT_PRESSED;
    post({ type: "dipper:answer", id, ...(error === undefined ? {} : { error }) });
  };
  useFrameMessages(frame, (message) => {
    switch (message.type) {
      case "dipper:hello":
        ready.current = true;
        postTheme();
        postProps();
        break;
      case "dipper:drawn":
        // One about earlier props says nothing about these.
        if (message.seq === seq.current && seq.current > 0) {
          handlers.onDrawn(message.drawn);
        }
        break;
      case "dipper:error":
        handlers.onError(message.message);
        break;
      case "dipper:offer":
        handlers.onOffer(message.offer);
        break;
      case "dipper:key":
        pressOnPage(message);
        break;
      case "dipper:set-input":
        void answer(message.id, message.name, message.value);
        break;
    }
  });
  useThemeChange(chart, postTheme);
  const onSent = useEffectEvent(postProps);
  useEffect(() => {
    onSent();
  }, [sent]);
}

export function ComponentFrame(props: ComponentFrameProps): ReactNode {
  const { url, title, hidden, dimmed } = props;
  const frame = useRef<HTMLIFrameElement>(null);
  useHost(frame, props);
  return (
    <iframe
      ref={frame}
      src={url}
      title={title}
      sandbox="allow-scripts"
      className={cn(
        "absolute inset-0 size-full border-0 bg-transparent transition-opacity motion-reduce:transition-none",
        hidden && "invisible",
        dimmed && "opacity-60",
      )}
    />
  );
}
