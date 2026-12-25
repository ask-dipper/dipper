// The sandboxed frame a custom component's code runs in (concept/custom-components.md#safety), and
// the messages between it and the page. The frame has no network and no way to reach the page but
// these messages, each of which is checked.
import { useEffect, useEffectEvent, useRef, useState, type ReactNode, type RefObject } from "react";
import { cn } from "../../../../vendor/shadcn/utils.ts";
import { pressOnPage } from "../../../browser/sandbox-events.ts";
import { readMessage, type FrameMessage, type Offer } from "./messages.ts";
import { changedParts, type Sent } from "./sent.ts";
import { trackPresses, type Presses } from "./set-input.ts";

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
      const message = readMessage(event.data);
      if (message !== undefined) {
        onMessage(message);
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

/**
 * Repeats on the page a press or Escape inside the frame that has the keyboard, so what either
 * closes elsewhere, such as an open filter, closes here too.
 */
function dismissAround(frame: HTMLIFrameElement | null, event: Event): void {
  if (frame !== null && document.activeElement === frame) {
    frame.dispatchEvent(event);
  }
}

type HostParts = Pick<ComponentFrameProps, "sent" | "chart" | "handlers">;

/** Sends the frame its props and theme once it asks, then whenever they change. */
function useSending(
  frame: FrameRef,
  { sent, chart, handlers }: HostParts,
): {
  readonly post: (message: Readonly<Record<string, unknown>>) => void;
  readonly onHello: () => void;
  readonly onDrawn: (seq: number, drawn: boolean) => void;
} {
  const seq = useRef(0);
  const ready = useRef(false);
  /** What the frame holds, so it gets only what changed. */
  const posted = useRef<Sent>(undefined);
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
      post({ ...changedParts(posted.current, sent), type: "dipper:props", seq: seq.current });
      posted.current = sent;
    }
  };
  useThemeChange(chart, postTheme);
  const onSent = useEffectEvent(postProps);
  useEffect(() => {
    onSent();
  }, [sent]);
  return {
    post,
    onHello: () => {
      ready.current = true;
      posted.current = undefined;
      postTheme();
      postProps();
    },
    onDrawn: (of, drawn) => {
      // One about earlier props says nothing about these.
      if (of === seq.current && of > 0) {
        handlers.onDrawn(drawn);
      }
    },
  };
}

/** Speaks with the frame: sends what it draws, and does what it asks. */
function useHost(frame: FrameRef, parts: HostParts): void {
  const { handlers } = parts;
  const { post, onHello, onDrawn } = useSending(frame, parts);
  const tracked = useRef<Presses>(undefined);
  const presses = (): Presses => {
    tracked.current ??= trackPresses(() => frame.current);
    return tracked.current;
  };
  const answer = async (id: number, name: string, value: unknown): Promise<void> => {
    const pressed = await presses().recent();
    const error = pressed ? handlers.onSetInput(name, value) : NOT_PRESSED;
    post({ type: "dipper:answer", id, ...(error === undefined ? {} : { error }) });
  };
  const onPress = async (): Promise<void> => {
    if (await presses().start()) {
      const init = { bubbles: true, cancelable: true, pointerType: "mouse" };
      dismissAround(frame.current, new PointerEvent("pointerdown", init));
      // A document's menus listen for the mouse, and a popover waits for the click.
      dismissAround(frame.current, new MouseEvent("mousedown", init));
      dismissAround(frame.current, new MouseEvent("click", init));
    }
  };
  useFrameMessages(frame, (message) => {
    switch (message.type) {
      case "dipper:hello":
        onHello();
        break;
      case "dipper:drawn":
        onDrawn(message.seq, message.drawn);
        break;
      case "dipper:error":
        handlers.onError(message.message);
        break;
      case "dipper:offer":
        handlers.onOffer(message.offer);
        break;
      case "dipper:press":
        if (message.held) {
          void onPress();
        } else {
          presses().end();
        }
        break;
      case "dipper:escape": {
        const init = { key: "Escape", bubbles: true, cancelable: true };
        dismissAround(frame.current, new KeyboardEvent("keydown", init));
        break;
      }
      case "dipper:key":
        pressOnPage(message);
        break;
      case "dipper:set-input":
        void answer(message.id, message.name, message.value);
        break;
    }
  });
}

export function ComponentFrame(props: ComponentFrameProps): ReactNode {
  const { url, title, hidden, dimmed } = props;
  const frame = useRef<HTMLIFrameElement>(null);
  // The page keys the frame by its code, so a new address, such as the draft's, is for the same code.
  const [src] = useState(url);
  useHost(frame, props);
  return (
    <iframe
      ref={frame}
      src={src}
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
