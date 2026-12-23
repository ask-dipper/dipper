// The component's side of its frame: what it was sent, and what it tells the page. The page
// (packages/ui/src/client/custom-component) checks everything that arrives here from the frame.
import type { HostProps, OfferedDownload } from "./types.ts";

type Listener = () => void;

const listeners = new Set<Listener>();
let current: HostProps | undefined;
let nextRequest = 1;
const waiting = new Map<number, { resolve: () => void; reject: (error: Error) => void }>();
let holds = 0;
/** The seq of the props last painted. */
let painted = 0;

function tell(message: Readonly<Record<string, unknown>>): void {
  window.parent.postMessage(message, "*");
}

function isMessage(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && "type" in value;
}

/** Only the page above the frame can post to it, so its props are taken as they come. */
function isProps(value: unknown): value is HostProps {
  return isMessage(value) && value["type"] === "dipper:props";
}

function answered(message: Readonly<Record<string, unknown>>): void {
  const { id, error } = message;
  const request = typeof id === "number" ? waiting.get(id) : undefined;
  if (typeof id !== "number" || request === undefined) {
    return;
  }
  waiting.delete(id);
  if (typeof error === "string") {
    request.reject(new Error(error));
  } else {
    request.resolve();
  }
}

function setTheme(message: Readonly<Record<string, unknown>>): void {
  const html = document.documentElement;
  const { dark, accent, vars } = message;
  html.classList.toggle("dark", dark === true);
  if (typeof accent === "string" && accent !== "" && accent !== "coral") {
    html.setAttribute("data-accent", accent);
  } else {
    html.removeAttribute("data-accent");
  }
  if (typeof vars === "object" && vars !== null) {
    for (const [name, value] of Object.entries(vars)) {
      if (name.startsWith("--") && typeof value === "string") {
        html.style.setProperty(name, value);
      }
    }
  }
}

function sayDrawn(): void {
  tell({ type: "dipper:drawn", seq: painted, drawn: holds === 0 });
}

/** How long to wait for a paint. A browser stops painting a frame that is off the screen. */
const PAINT_WAIT_MS = 400;

/**
 * Says the props with this seq are drawn: two animation frames after their render, so they are on
 * the screen, or after a short wait where the browser isn't painting the frame.
 */
export function markPainted(seq: number): () => void {
  let frame = 0;
  const say = (): void => {
    stop();
    painted = seq;
    sayDrawn();
  };
  const timer = setTimeout(say, PAINT_WAIT_MS);
  const stop = (): void => {
    clearTimeout(timer);
    cancelAnimationFrame(frame);
  };
  frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(say);
  });
  return stop;
}

/** Starts listening, then asks the page for the component's props. */
export function connect(): void {
  window.addEventListener("message", (event: MessageEvent<unknown>) => {
    if (event.source !== window.parent || !isMessage(event.data)) {
      return;
    }
    if (isProps(event.data)) {
      current = event.data;
      for (const listener of listeners) {
        listener();
      }
    } else if (event.data["type"] === "dipper:theme") {
      setTheme(event.data);
    } else if (event.data["type"] === "dipper:answer") {
      answered(event.data);
    }
  });
  window.addEventListener("error", ({ message }) => {
    reportError(message);
  });
  window.addEventListener("unhandledrejection", ({ reason }: PromiseRejectionEvent) => {
    reportError(reason instanceof Error ? reason.message : String(reason));
  });
  // A frame keeps its key presses, so it hands Dipper's own shortcuts to the page.
  window.addEventListener("keydown", (event) => {
    const key = event.key.toLowerCase();
    if (event.altKey || !(event.metaKey || event.ctrlKey) || (key !== "k" && key !== "j")) {
      return;
    }
    event.preventDefault();
    const { metaKey, ctrlKey, shiftKey } = event;
    tell({ type: "dipper:key", key, metaKey, ctrlKey, shiftKey });
  });
  tell({ type: "dipper:hello" });
}

export function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const latestProps = (): HostProps | undefined => current;

export function reportError(message: string): void {
  // ResizeObserver raises this when a chart resizes itself. Nothing went wrong.
  if (!message.startsWith("ResizeObserver loop")) {
    tell({ type: "dipper:error", message });
  }
}

/**
 * Changes one of the inputs the card lists in `sets`, as if the person had used the filter bar.
 * Rejects a value the input doesn't take, and any change that doesn't follow the person's click or
 * key press in the component.
 */
export async function setInput(name: string, value: unknown): Promise<void> {
  const id = nextRequest;
  nextRequest += 1;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    tell({ type: "dipper:set-input", id, name, value });
  });
}

/**
 * Offers rows the code worked out as "Export what's shown" in the card's menu. Call it again when
 * they change, and with null to take the offer back. At most 10,000 rows.
 */
export function offerDownload(offer: OfferedDownload | null): void {
  tell({ type: "dipper:offer", offer });
}

/**
 * Keeps exports waiting while the component still draws. Call the function it returns once it is
 * done. One that never is counts as failed.
 */
export function holdReady(): () => void {
  let held = true;
  holds += 1;
  sayDrawn();
  return () => {
    if (held) {
      held = false;
      holds -= 1;
      sayDrawn();
    }
  };
}
